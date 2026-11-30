const path = require('node:path');

// app://keycap/<경로> 를 web/ 안의 파일로 바꾼다. web/ 밖을 가리키거나 주소가 깨졌으면 null
exports.resolveWebPath = (root, url) => {
  let rel;
  try {
    rel = decodeURIComponent(new URL(url).pathname);
  } catch {
    return null;
  }
  if (rel.includes('\0')) return null;
  const file = path.resolve(root, `.${rel}`);
  return file.startsWith(root + path.sep) ? file : null;
};
