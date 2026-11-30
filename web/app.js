import { createKeycap, STYLES, SWITCHES, LAYOUTS } from './scene.js';

const widget = window.widget ?? null; // Electron 위젯으로 띄웠을 때만 preload.js가 넣어 준다
document.body.classList.toggle('widget', !!widget);

const saved = (() => {
  try { return JSON.parse(localStorage.getItem('keycap')) ?? {}; } catch { return {}; }
})();
const state = {
  style: Object.hasOwn(STYLES, saved.style) ? saved.style : 'jelly',
  sw: Object.hasOwn(SWITCHES, saved.sw) ? saved.sw : 'blue',
  layout: Object.hasOwn(LAYOUTS, saved.layout) ? saved.layout : 'single',
  muted: saved.muted === true,
  volume: Number.isInteger(saved.volume) && saved.volume >= 0 && saved.volume <= 100 ? saved.volume : 100,
};
const save = () => {
  try { localStorage.setItem('keycap', JSON.stringify(state)); } catch { /* 저장이 막혀도 이번 방문 동안은 그대로 쓴다 */ }
};

// 소리: Freesound CC0 녹음 382057(청축), 400167(갈축), 499773(적축)에서 잘라 냈다
const ctx = new AudioContext({ latencyHint: 'interactive' });
if (navigator.audioSession) navigator.audioSession.type = 'playback'; // iOS 무음 스위치가 켜져 있어도 들리게
const master = ctx.createGain();
master.gain.value = 0.9 * state.volume / 100;
master.connect(ctx.destination);
const VARIANTS = 4, banks = {}, ready = {}, lastPlayed = {};
const loadWav = url => fetch(url)
  .then(r => { if (!r.ok) throw new Error(`${url}: ${r.status}`); return r.arrayBuffer(); })
  .then(b => ctx.decodeAudioData(b));
function bank(sw) {
  banks[sw] ??= Promise.all(['down', 'up'].map(kind =>
    Promise.all(Array.from({ length: VARIANTS }, (_, i) => loadWav(`sounds/${sw}/${kind}${i + 1}.wav`)))))
    .then(([down, up]) => { ready[sw] = { down, up }; })
    .catch(err => {
      console.warn('소리를 못 불러왔어요', err);
      setTimeout(() => delete banks[sw], 5000); // 누를 때마다 다시 받지 않게 잠깐 쉬었다가 재시도
    });
  return banks[sw];
}
for (const sw of Object.keys(SWITCHES)) bank(sw);

// 터치는 손을 뗄 때에야 소리를 허락받는다. 허락 전 소리를 쌓아 두면 나중에 한꺼번에 터지니 버린다
const mayPlay = () => ctx.state === 'running' || navigator.userActivation?.isActive;
function play(kind) {
  const set = ready[state.sw]?.[kind];
  if (!set) {
    bank(state.sw);
    return;
  }
  if (state.muted || !mayPlay()) return;
  let i = Math.floor(Math.random() * set.length);
  if (i === lastPlayed[kind]) i = (i + 1) % set.length; // 같은 타건이 연달아 나오면 기계음처럼 들린다
  lastPlayed[kind] = i;
  const src = ctx.createBufferSource(), gain = ctx.createGain();
  src.buffer = set[i];
  src.playbackRate.value = 0.96 + Math.random() * 0.08;
  gain.gain.value = 0.85 + Math.random() * 0.15;
  src.connect(gain).connect(master);
  src.start();
}
const unlockAudio = () => { if (ctx.state !== 'running') ctx.resume().catch(() => {}); };

const canvas = document.getElementById('scene');
const hint = document.getElementById('hint');
const kc = createKeycap(canvas, { widget: !!widget, ...state });

// 손가락 여러 개, 키보드가 같은 키캡을 동시에 눌러도 그 키캡을 처음 누를 때와 마지막에 뗄 때만 소리 낸다
const holders = new Map(); // 누르는 쪽 id → 키캡 번호
const isHeld = i => [...holders.values()].includes(i);
function hold(id, i) {
  if (holders.has(id) || i < 0) return;
  const first = !isHeld(i);
  holders.set(id, i);
  if (first) {
    clearTimeout(demoTimer);
    kc.press(i);
    play('down');
    if (navigator.userActivation?.isActive) navigator.vibrate?.(8);
    hint.classList.add('gone');
  } else if (id.startsWith('type:')) play('down'); // 빠르게 칠 땐 앞 키를 떼기 전에 다음 키가 눌려도 키마다 소리가 나야 한다
}
function letGo(id) {
  if (!holders.has(id)) return;
  const i = holders.get(id);
  holders.delete(id);
  if (!isHeld(i)) {
    kc.release(i);
    play('up');
  } else if (id.startsWith('type:')) play('up');
}
let turn = -1;
const nextKey = () => (turn = (turn + 1) % kc.keyCount()); // 키보드 한 키로 여러 키캡을 돌아가며 누른다
function releaseAll() {
  for (const id of [...holders.keys()]) letGo(id);
  if (dragging) {
    dragging = false;
    widget.dragEnd();
  }
}

let dragging = false, clickThrough = false;
canvas.addEventListener('pointerdown', e => {
  unlockAudio();
  if (e.button !== 0) return;
  const key = kc.hitKey(e.clientX, e.clientY);
  if (key >= 0) {
    e.stopImmediatePropagation(); // 키캡을 누를 땐 화면이 같이 돌아가지 않게
    canvas.setPointerCapture(e.pointerId);
    hold(e.pointerId, key);
  } else if (widget) {
    if (!kc.hitModel(e.clientX, e.clientY)) { // 마우스를 움직이기 전에 투명한 곳을 눌렀을 때
      clickThrough = true;
      widget.setClickThrough(true);
      return;
    }
    canvas.setPointerCapture(e.pointerId);
    dragging = true;
    widget.dragStart();
  }
}, { capture: true });
function endPointer(e) {
  unlockAudio();
  if (dragging) {
    dragging = false;
    widget.dragEnd();
  }
  letGo(e.pointerId);
}
canvas.addEventListener('pointerup', endPointer);
canvas.addEventListener('pointercancel', endPointer);
canvas.addEventListener('lostpointercapture', endPointer);
addEventListener('touchend', unlockAudio);
addEventListener('gesturestart', e => e.preventDefault()); // iOS 핀치 확대 막기

const isKey = e => e.code === 'Space' || e.code === 'Enter';
addEventListener('keydown', e => {
  if (!isKey(e) || e.target.closest?.('button')) return;
  e.preventDefault();
  if (e.repeat) return;
  unlockAudio();
  hold(`key:${e.code}`, nextKey());
});
addEventListener('keyup', e => { if (isKey(e)) letGo(`key:${e.code}`); });
addEventListener('blur', releaseAll);

canvas.addEventListener('contextmenu', e => {
  e.preventDefault();
  if (!widget) return;
  releaseAll(); // 메뉴가 떠 있는 동안 왼쪽 버튼을 놓으면 pointerup이 오지 않는다
  widget.menu({ ...state, styles: STYLES, switches: SWITCHES, layouts: LAYOUTS });
});

if (widget) {
  // 키캡이 없는 투명한 곳은 클릭이 바탕화면으로 지나가게 한다
  canvas.addEventListener('pointermove', e => {
    if (dragging || holders.size) return;
    const over = kc.hitModel(e.clientX, e.clientY);
    if (over === clickThrough) {
      clickThrough = !over;
      widget.setClickThrough(clickThrough);
    }
  });
  widget.onPick(v => {
    for (const f of Object.keys(setters)) if (v[f]) setters[f](v[f]);
    if (Number.isInteger(v.volume) && v.volume >= 0 && v.volume <= 100) {
      state.volume = v.volume;
      master.gain.value = 0.9 * state.volume / 100;
      save();
      if (v.preview) play('down'); // 슬라이더를 놓으면 바뀐 크기로 한 번 들려준다
    }
    if (typeof v.muted === 'boolean') {
      state.muted = v.muted;
      save();
    }
  });
  widget.onHotkey((slot, down) => (down ? hold(`hotkey:${slot}`, slot) : letGo(`hotkey:${slot}`)));
  widget.onLegends(names => kc.setLegends(names));
  widget.onType((code, down) => (down ? hold(`type:${code}`, code % kc.keyCount()) : letGo(`type:${code}`)));
  let capSlot = null; // 키를 정하는 중인 자리는 눌린 채로 빛나게 해서 어느 키캡인지 보여 준다
  widget.onCapture((text, slot) => {
    hint.textContent = text ?? '';
    hint.classList.toggle('capture', text !== null);
    if (capSlot !== null && !isHeld(capSlot)) kc.release(capSlot);
    capSlot = slot;
    if (slot !== null) kc.press(slot);
  });
}

const setters = { style: setStyle, sw: setSwitch, layout: setLayout };
const buttons = [...document.querySelectorAll('[data-style], [data-sw], [data-layout]')];
const field = b => Object.keys(setters).find(f => f in b.dataset);
function syncButtons() {
  for (const b of buttons) b.setAttribute('aria-pressed', String(state[field(b)] === b.dataset[field(b)]));
}
for (const b of buttons) {
  b.addEventListener('click', () => {
    unlockAudio();
    setters[field(b)](b.dataset[field(b)]);
  });
}
function setLayout(layout) {
  if (!Object.hasOwn(LAYOUTS, layout) || layout === state.layout) return;
  releaseAll(); // 없어지는 키캡이 눌린 채로 남지 않게
  state.layout = layout;
  kc.setLayout(layout);
  widget?.setLayout(layout);
  save();
  syncButtons();
}
function setStyle(style) {
  if (!Object.hasOwn(STYLES, style) || style === state.style) return;
  state.style = style;
  kc.setStyle(style);
  save();
  syncButtons();
}

let demoTimer = 0;
function setSwitch(sw) {
  if (!Object.hasOwn(SWITCHES, sw) || sw === state.sw) return;
  state.sw = sw;
  kc.setSwitch(sw);
  save();
  syncButtons();
  if (holders.size) return;
  // 바꾼 축 소리를 한 번 들려준다. 그 사이 진짜로 누르면 그쪽이 이어받는다
  clearTimeout(demoTimer);
  kc.press(0);
  play('down');
  demoTimer = setTimeout(() => {
    if (holders.size) return;
    kc.release(0);
    play('up');
  }, 110);
}
syncButtons();
widget?.setLayout(state.layout); // 위젯 창 크기를 배열에 맞춘다
