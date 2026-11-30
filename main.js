const { app, BrowserWindow, ipcMain, net, protocol, screen } = require('electron');
const fs = require('node:fs');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const { uIOhook, UiohookKey } = require('uiohook-napi');
const { resolveWebPath } = require('./webpath');

const WEB_ROOT = path.join(__dirname, 'web');
const SIZE = 240;
const SIZES = { single: [240, 240], row4: [460, 230], grid: [300, 300] }; // 키 배열별 위젯 창 크기
// 키캡 자리 이름 (scene.js LAYOUT의 slots 순서와 같다)
const SLOTS = { single: ['이 키캡'], row4: ['1번 (왼쪽)', '2번', '3번', '4번 (오른쪽)'], grid: ['왼쪽 위', '오른쪽 위', '왼쪽 아래', '오른쪽 아래'] };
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

  // 키캡 자리마다 연결한 키. 예전 설정의 hotkey 하나는 첫 자리로 옮긴다
  const validKey = c => (Object.hasOwn(KEY_NAMES, c) ? c : null);
  let hotkeys = [0, 1, 2, 3].map(i => validKey(Array.isArray(saved.hotkeys) ? saved.hotkeys[i] : i === 0 ? saved.hotkey : null));
  let layout = 'single';
  let typeAll = saved.typeAll === true;
  const save = () => {
    const [x, y] = win.getPosition();
    try {
      fs.writeFileSync(statePath(), JSON.stringify({ x, y, size: win.getSize(), onTop: win.isAlwaysOnTop(), hotkeys, typeAll }));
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
    if (name !== layout) releaseKeys();
    layout = name;
    sendLegends(); // 위젯이 처음 뜰 때도 이 메시지로 키 이름을 받아 간다
    const [w, h] = SIZES[name], b = win.getBounds();
    if (b.width === w && b.height === h) return;
    win.setBounds({ x: b.x + Math.round((b.width - w) / 2), y: b.y + Math.round((b.height - h) / 2), width: w, height: h });
    save();
  });

  ipcMain.on('click-through', (_e, on) => win.setIgnoreMouseEvents(!!on, { forward: true }));

  // 전역 키보드 훅: 키를 막지 않고 엿보기만 한다. 키 코드는 소리 내는 데만 쓰고 어디에도 남기지 않는다
  let hooked = false, capturing = null; // capturing: 키를 정하는 중인 자리 번호
  const typed = new Set(); // 타자 모드에서 지금 눌려 있는 키. 꾹 눌러 반복되는 keydown을 걸러 낸다
  const held = new Set(); // 연결한 키로 지금 눌려 있는 자리
  const hook = () => {
    if (hooked) return;
    uIOhook.start();
    hooked = true;
  };
  const sendKey = (slot, down) => {
    if (down === held.has(slot)) return; // 꾹 누르면 keydown이 반복해서 온다
    if (down) held.add(slot);
    else held.delete(slot);
    win.webContents.send('hotkey', slot, down);
  };
  const releaseKeys = () => { for (const slot of held) sendKey(slot, false); };
  // 키캡 윗면에 연결한 키 이름을 찍는다. 타자 모드에서는 모든 키라 비운다
  const sendLegends = () => win.webContents.send('legends', typeAll ? [] : hotkeys.map(c => (c === null ? '' : KEY_NAMES[c])));
  const slotsOf = code => hotkeys.flatMap((c, i) => (c === code && i < SLOTS[layout].length ? [i] : []));
  uIOhook.on('keydown', e => {
    if (capturing !== null) {
      const slot = capturing;
      capturing = null;
      if (e.keycode !== UiohookKey.Escape && Object.hasOwn(KEY_NAMES, e.keycode)) {
        releaseKeys();
        hotkeys = hotkeys.map(c => (c === e.keycode ? null : c)); // 한 키는 한 자리에만
        hotkeys[slot] = e.keycode;
        typeAll = false; // 타자 모드가 켜져 있으면 모든 키에 반응해서 고른 키가 묻힌다
        releaseTyped();
        save();
        sendLegends();
      }
      win.webContents.send('capture', null, null);
    } else if (typeAll) {
      if (typed.has(e.keycode)) return;
      typed.add(e.keycode);
      win.webContents.send('type', e.keycode, true);
    } else for (const slot of slotsOf(e.keycode)) sendKey(slot, true);
  });
  uIOhook.on('keyup', e => {
    if (typed.delete(e.keycode)) win.webContents.send('type', e.keycode, false);
    else for (const slot of slotsOf(e.keycode)) sendKey(slot, false);
  });
  const releaseTyped = () => {
    for (const code of typed) win.webContents.send('type', code, false);
    typed.clear();
  };
  app.on('will-quit', () => { if (hooked) uIOhook.stop(); });
  if (hotkeys.some(c => c !== null) || typeAll) hook();

  // 우클릭 메뉴: 소리 크기 슬라이더를 넣으려고 Windows 기본 메뉴 대신 작은 창(web/menu.html)으로 띄운다
  let menuWin = null, menuCur = null;
  const closeMenu = () => {
    if (menuWin && !menuWin.isDestroyed()) menuWin.close();
    menuWin = null;
  };
  const menuState = () => ({
    ...menuCur,
    slots: SLOTS[layout].map((name, i) => [name, hotkeys[i] === null ? '' : KEY_NAMES[hotkeys[i]]]),
    anyKey: hotkeys.some(c => c !== null),
    typeAll,
    onTop: win.isAlwaysOnTop(),
  });
  const sendMenu = () => menuWin?.webContents.send('menu-state', menuState());
  ipcMain.on('menu', (_e, cur) => {
    if (!cur || typeof cur !== 'object') return;
    closeMenu();
    menuCur = cur;
    const at = screen.getCursorScreenPoint();
    menuWin = new BrowserWindow({
      x: at.x, y: at.y, width: 240, height: 100, show: false, frame: false, resizable: false, maximizable: false,
      fullscreenable: false, skipTaskbar: true, alwaysOnTop: true, backgroundColor: '#2b2b2f', title: '딸깍 키캡 메뉴',
      webPreferences: { preload: path.join(__dirname, 'menu-preload.js') },
    });
    menuWin.setAlwaysOnTop(true, 'pop-up-menu');
    const w = menuWin;
    w.on('blur', () => { if (menuWin === w) closeMenu(); }); // 바깥을 누르면 닫힌다
    menuWin.webContents.on('will-navigate', e => e.preventDefault());
    menuWin.webContents.once('did-finish-load', sendMenu);
    menuWin.loadURL('app://keycap/menu.html');
  });
  // 메뉴 내용 높이에 맞춰 창 크기를 정하고, 화면 밖으로 나가지 않게 커서 위치에서 띄운다
  ipcMain.on('menu-size', (e, h) => {
    if (!menuWin || e.sender !== menuWin.webContents) return;
    const height = Math.max(40, Math.min(900, Math.round(Number(h) || 0)));
    const b = menuWin.getBounds(), a = screen.getDisplayNearestPoint(b).workArea;
    const x = Math.min(b.x, a.x + a.width - b.width), y = b.y + height > a.y + a.height ? Math.max(a.y, a.y + a.height - height) : b.y;
    menuWin.setBounds({ x, y, width: b.width, height });
    if (!menuWin.isVisible()) menuWin.show();
  });
  const PICKS = { style: 'string', sw: 'string', layout: 'string', muted: 'boolean', preview: 'boolean' };
  ipcMain.on('menu-act', (e, a) => {
    if (!menuWin || e.sender !== menuWin.webContents || !a || typeof a !== 'object') return;
    if (a.pick && typeof a.pick === 'object') {
      const v = Object.fromEntries(Object.entries(a.pick).filter(([k, x]) => typeof x === PICKS[k] || (k === 'volume' && Number.isInteger(x) && x >= 0 && x <= 100)));
      win.webContents.send('pick', v);
      Object.assign(menuCur, v);
      if ('volume' in v) return; // 슬라이더는 끌어도 메뉴가 닫히지 않는다
    } else if (Number.isInteger(a.capture) && a.capture >= 0 && a.capture < SLOTS[layout].length) {
      const i = a.capture;
      hook();
      capturing = i;
      win.webContents.send('capture', `${SLOTS[layout][i]}에 연결할 키를 누르세요
Esc는 취소`, i);
    } else if (a.unbind === true) {
      releaseKeys();
      hotkeys = hotkeys.map(() => null);
      save();
      sendLegends();
    } else if (typeof a.typeAll === 'boolean') {
      typeAll = a.typeAll;
      if (typeAll) hook();
      else releaseTyped();
      save();
      sendLegends();
    } else if (typeof a.onTop === 'boolean') {
      win.setAlwaysOnTop(a.onTop);
      save();
    } else if (a.quit === true) {
      app.quit();
      return;
    }
    closeMenu();
  });
}

if (!app.requestSingleInstanceLock()) app.quit();
else app.whenReady().then(start);
app.on('window-all-closed', () => app.quit());
