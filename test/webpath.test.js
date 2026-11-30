const test = require('node:test');
const assert = require('node:assert');
const path = require('node:path');
const { resolveWebPath } = require('../webpath.js');

const root = path.resolve(__dirname, '..', 'web');

test('web/ 안의 파일은 그대로 찾는다', () => {
  assert.strictEqual(resolveWebPath(root, 'app://keycap/sounds/blue/down1.wav'), path.join(root, 'sounds', 'blue', 'down1.wav'));
  assert.strictEqual(resolveWebPath(root, 'app://keycap/index.html'), path.join(root, 'index.html'));
});

test('web/ 밖으로 나가는 주소는 막는다', () => {
  for (const url of [
    'app://keycap/../main.js',
    'app://keycap/%2e%2e/main.js',
    'app://keycap/..%2fmain.js',
    'app://keycap/..%5cmain.js',
    'app://keycap/%2e%2e%5c%2e%2e%5cWindows%5cwin.ini',
    'app://keycap/',
  ]) {
    const file = resolveWebPath(root, url);
    assert.ok(file === null || file.startsWith(root + path.sep), `${url} -> ${file}`);
  }
  assert.strictEqual(resolveWebPath(root, 'app://keycap/..%2f..%2fmain.js'), null);
});

test('깨진 주소는 null', () => {
  assert.strictEqual(resolveWebPath(root, 'app://keycap/%E0%A4%A'), null);
  assert.strictEqual(resolveWebPath(root, 'app://keycap/a%00.html'), null);
});
