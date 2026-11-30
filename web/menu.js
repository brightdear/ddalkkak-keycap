// 위젯 우클릭 메뉴. 상태는 main.js가 보내 주고, 고른 것은 menu.act로 돌려보낸다
const root = document.getElementById('menu');
let st = null, keysOpen = false;

const el = (tag, props = {}, ...kids) => {
  const e = Object.assign(document.createElement(tag), props);
  e.append(...kids);
  return e;
};
function item(label, { mark = '', sub = '', onClick, indent = false, disabled = false, role = 'menuitem' } = {}) {
  const b = el('button', { type: 'button', className: indent ? 'item indent' : 'item', disabled },
    el('span', { className: 'mark', textContent: mark }), el('span', { className: 'label', textContent: label }), el('span', { className: 'sub', textContent: sub }));
  b.setAttribute('role', role);
  if (role !== 'menuitem') b.setAttribute('aria-checked', String(mark !== ''));
  b.addEventListener('click', onClick);
  return b;
}
const sep = () => el('hr');
const radios = (items, key) => Object.entries(items ?? {}).map(([id, label]) =>
  item(String(label), { mark: st[key] === id ? '●' : '', role: 'menuitemradio', onClick: () => menu.act({ pick: { [key]: id } }) }));
const check = (label, on, onClick) => item(label, { mark: on ? '✓' : '', role: 'menuitemcheckbox', onClick });

function volumeRow() {
  const out = el('output');
  out.value = st.volume;
  const input = el('input', { type: 'range', min: 0, max: 100, step: 1, value: st.volume });
  input.setAttribute('aria-label', '소리 크기');
  input.addEventListener('input', () => {
    out.value = st.volume = Number(input.value);
    menu.act({ pick: { volume: st.volume } });
  });
  input.addEventListener('change', () => menu.act({ pick: { volume: st.volume, preview: true } }));
  return el('div', { className: 'volume' }, el('span', { className: 'mark' }), el('span', { textContent: '소리 크기' }), input, out);
}

function render() {
  root.replaceChildren(
    ...radios(st.styles, 'style'), sep(),
    ...radios(st.switches, 'sw'), sep(),
    ...radios(st.layouts, 'layout'), sep(),
    item('누를 키 정하기', { sub: keysOpen ? '▾' : '▸', onClick: () => { keysOpen = !keysOpen; render(); } }),
    ...(keysOpen ? [
      ...st.slots.map(([name, key], i) => item(name, { sub: key, indent: true, onClick: () => menu.act({ capture: i }) })),
      item('키 연결 모두 끊기', { indent: true, disabled: !st.anyKey, onClick: () => menu.act({ unbind: true }) }),
    ] : []),
    check('타자 칠 때마다 딸깍', st.typeAll, () => menu.act({ typeAll: !st.typeAll })),
    sep(),
    volumeRow(),
    check('소리 끄기', st.muted === true, () => menu.act({ pick: { muted: st.muted !== true } })),
    check('항상 위에 표시', st.onTop, () => menu.act({ onTop: !st.onTop })),
    sep(),
    item('종료', { onClick: () => menu.act({ quit: true }) }),
  );
  menu.size(root.offsetHeight);
}

menu.onState(s => {
  st = s;
  render();
});
addEventListener('keydown', e => { if (e.key === 'Escape') menu.act({ close: true }); });
