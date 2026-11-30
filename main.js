const { app, BrowserWindow, Menu, ipcMain, net, protocol, screen } = require('electron');
const fs = require('node:fs');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const { uIOhook, UiohookKey } = require('uiohook-napi');
const { resolveWebPath } = require('./webpath');

const WEB_ROOT = path.join(__dirname, 'web');
const SIZE = 240;
const SIZES = { single: [240, 240], row4: [460, 230], grid: [300, 300] }; // 키 배열별 위젯 창 크기
const KEY_NAMES = Object.fromEntries(Object.entries(UiohookKey).map(([name, code]) => [code, name]));

// 다른 프로그램에서 친 키로 소리를 내야 해서, 위젯을 한 번도 안 눌렀어도 오디오가 막히지 않게 한다
app.commandLine.appendSwitch('autoplay-policy', 'no-user-gesture-required');

// file:// 로 열면 fetch와 ES 모듈이 막혀서 web/ 폴더를 app:// 로 내보낸다
protocol.registerSchemesAsPrivileged([{ scheme: 'app', privileges: { standard: true, secure: true, supportFetchAPI: true } }]);

const statePath = () => path.join(app.getPath('userData'), 'widget.json');
function loadState() {
  try {
    const s = JSON.parse(fs.readFileSync(statePath(), 'utf8'));
    return s && typeof s === 'object' ? s : {};
  } catch {
    return {};
  }
}
// 모니터를 떼어 냈을 때 화면 밖에서 켜지지 않게
function onScreen({ x, y }) {
  if (!Number.isFinite(x) || !Number.isFinite(y)) return false;
  const cx = x + SIZE / 2, cy = y + SIZE / 2;
  return screen.getAllDisplays().some(({ workArea: a }) => cx >= a.x && cx < a.x + a.width && cy >= a.y && cy < a.y + a.height);
}

function start() {
  protocol.handle('app', req => {
    const file = resolveWebPath(WEB_ROOT, req.url);
    const notFound = () => new Response('Not found', { status: 404 });
    return file ? net.fetch(pathToFileURL(file).toString()).catch(notFound) : notFound();
  });

  const saved = loadState();
  const [width, height] = Object.values(SIZES).find(([w, h]) => w === saved.size?.[0] && h === saved.size?.[1]) ?? SIZES.single;
  const win = new BrowserWindow({
    width,
    height,
    ...(onScreen(saved) ? { x: saved.x, y: saved.y } : {}),
    frame: false,
    transparent: true,
    backgroundColor: '#00000000',
    resizable: false,
    maximizable: false,
    fullscreenable: false,
    hasShadow: false,
    alwaysOnTop: typeof saved.onTop === 'boolean' ? saved.onTop : true,
    title: '딸깍 키캡',
    webPreferences: { preload: path.join(__dirname, 'preload.js') },
  });
  win.loadURL('app://keycap/index.html');
  win.webContents.on('will-navigate', e => e.preventDefault());
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  app.on('second-instance', () => win.focus());

  let hotkey = Object.hasOwn(KEY_NAMES, saved.hotkey) ? saved.hotkey : null;
  let typeAll = saved.typeAll === true;
  const save = () => {
    const [x, y] = win.getPosition();
    try {
      fs.writeFileSync(statePath(), JSON.stringify({ x, y, size: win.getSize(), onTop: win.isAlwaysOnTop(), hotkey, typeAll }));
    } catch (err) {
      console.warn('위치 저장 실패', err); // 저장 못 해도 위젯은 계속 쓸 수 있다
    }
  };

  // 창을 직접 따라 움직이면 끊겨서, 누르고 있는 동안 커서 위치를 읽어 창을 옮긴다
  let dragTimer = null;
  ipcMain.on('drag', (_e, on) => {
    const wasDragging = dragTimer !== null;
    clearInterval(dragTimer);
    dragTimer = null;
    if (!on) {
      if (wasDragging) save();
      return;
    }
    let from = screen.getCursorScreenPoint(), [wx, wy] = win.getPosition();
    const [w, h] = win.getSize();
    let display = screen.getDisplayNearestPoint(from).id;
    dragTimer = setInterval(() => {
      const p = screen.getCursorScreenPoint();
      const d = screen.getDisplayNearestPoint(p).id;
      if (d !== display) { // 배율이 다른 모니터로 넘어가면 좌표계가 달라져서 기준점을 다시 잡는다
        display = d;
        from = p;
        [wx, wy] = win.getPosition();
      }
      win.setBounds({ x: wx + p.x - from.x, y: wy + p.y - from.y, width: w, height: h });
    }, 16);
  });

  // 배열을 바꾸면 창 가운데를 그대로 두고 크기만 바꾼다
  ipcMain.on('layout', (_e, name) => {
    if (!Object.hasOwn(SIZES, name)) return;
    const [w, h] = SIZES[name], b = win.getBounds();
    if (b.width === w && b.height === h) return;
    win.setBounds({ x: b.x + Math.round((b.width - w) / 2), y: b.y + Math.round((b.height - h) / 2), width: w, height: h });
    save();
  });

  ipcMain.on('click-through', (_e, on) => win.setIgnoreMouseEvents(!!on, { forward: true }));

  // 전역 키보드 훅: 키를 막지 않고 엿보기만 한다. 키 코드는 소리 내는 데만 쓰고 어디에도 남기지 않는다
  let hooked = false, capturing = false, keyDown = false;
  const typed = new Set(); // 타자 모드에서 지금 눌려 있는 키. 꾹 눌러 반복되는 keydown을 걸러 낸다
  const hook = () => {
    if (hooked) return;
    uIOhook.start();
    hooked = true;
  };
  const sendKey = down => {
    if (down === keyDown) return; // 꾹 누르면 keydown이 반복해서 온다
    keyDown = down;
    win.webContents.send('hotkey', down);
  };
  uIOhook.on('keydown', e => {
    if (capturing) {
      capturing = false;
      if (e.keycode !== UiohookKey.Escape && Object.hasOwn(KEY_NAMES, e.keycode)) {
        sendKey(false);
        hotkey = e.keycode;
        save();
      }
      win.webContents.send('capture', null);
    } else if (typeAll) {
      if (typed.has(e.keycode)) return;
      typed.add(e.keycode);
      win.webContents.send('type', e.keycode, true);
    } else if (e.keycode === hotkey) sendKey(true);
  });
  uIOhook.on('keyup', e => {
    if (typed.delete(e.keycode)) win.webContents.send('type', e.keycode, false);
    else if (e.keycode === hotkey) sendKey(false);
  });
  const releaseTyped = () => {
    for (const code of typed) win.webContents.send('type', code, false);
    typed.clear();
  };
  app.on('will-quit', () => { if (hooked) uIOhook.stop(); });
  if (hotkey !== null || typeAll) hook();

  ipcMain.on('menu', (_e, cur) => {
    if (!cur || typeof cur !== 'object') return;
    const pick = value => win.webContents.send('pick', value);
    const radios = (items, key) => Object.entries(items ?? {}).map(([id, label]) => ({
      label: String(label), type: 'radio', checked: cur[key] === id, click: () => pick({ [key]: id }),
    }));
    Menu.buildFromTemplate([
      ...radios(cur.styles, 'style'),
      { type: 'separator' },
      ...radios(cur.switches, 'sw'),
      { type: 'separator' },
      ...radios(cur.layouts, 'layout'),
      { type: 'separator' },
      { label: hotkey === null ? '누를 키 정하기…' : `누를 키 바꾸기… (지금: ${KEY_NAMES[hotkey]})`, click: () => {
        hook();
        capturing = true;
        win.webContents.send('capture', '연결할 키를 누르세요\nEsc는 취소');
      } },
      ...(hotkey === null ? [] : [{ label: '키 연결 끊기', click: () => { sendKey(false); hotkey = null; save(); } }]),
      { label: '타자 칠 때마다 딸깍', type: 'checkbox', checked: typeAll, click: item => {
        typeAll = item.checked;
        if (typeAll) hook();
        else releaseTyped();
        save();
      } },
      { type: 'separator' },
      { label: '항상 위에 표시', type: 'checkbox', checked: win.isAlwaysOnTop(), click: item => { win.setAlwaysOnTop(item.checked); save(); } },
      { label: '소리 끄기', type: 'checkbox', checked: cur.muted === true, click: item => pick({ muted: item.checked }) },
      { label: '종료', click: () => app.quit() },
    ]).popup({ window: win });
  });
}

if (!app.requestSingleInstanceLock()) app.quit();
else app.whenReady().then(start);
app.on('window-all-closed', () => app.quit());
