import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';

export const STYLES = { classic: '클래식 PBT', pudding: '푸딩', jelly: '투명 젤리' };
export const SWITCHES = { blue: '청축', brown: '갈축', red: '적축' };
export const LAYOUTS = { single: '1키', row4: '일렬 4키', grid: '2x2' };
const STEM_COLOR = { blue: 0x2f6bff, brown: 0x8a5a2b, red: 0xe03030 };
const LEGEND_COLOR = { classic: '#3b3a36', pudding: '#f4f4f4', jelly: '#2a2d36' };
const LEGEND_TEXT = { ArrowUp: '↑', ArrowDown: '↓', ArrowLeft: '←', ArrowRight: '→', Escape: 'Esc', Backspace: '⌫' };

const W = 1.8, H = 1.0, TAPER = 0.72, DISH = 0.07;
const REST = 0.25, TRAVEL = 0.25, SWAP_TIME = 0.55;
const PITCH = 1.95, BASE = 1.5;
// 키 자리(x, z, 키 간격 단위)와 카메라. 여러 키일 때는 아래 몸통을 간격만큼 넓혀 한 판처럼 붙인다
const LAYOUT = {
  single: { slots: [[0, 0]], dir: [3.3, 3.0, 4.3], dist: 1, minAspect: 0.9, yaw: -0.3, widgetZoom: 0.9 },
  row4: { slots: [[-1.5, 0], [-0.5, 0], [0.5, 0], [1.5, 0]], dir: [1.5, 3.3, 5.4], dist: 1.75, minAspect: 1.15, yaw: -0.06, widgetZoom: 1.3 },
  grid: { slots: [[-0.5, -0.5], [0.5, -0.5], [-0.5, 0.5], [0.5, 0.5]], dir: [3.3, 3.4, 4.3], dist: 2.05, minAspect: 0.65, yaw: -0.3, widgetZoom: 1.25 },
};
const MAX_KEYS = 4;

function keycapGeometry() {
  const g = new RoundedBoxGeometry(W, H, W, 6, 0.16);
  const p = g.attributes.position;
  for (let i = 0; i < p.count; i++) {
    let x = p.getX(i), y = p.getY(i), z = p.getZ(i);
    const s = 1 - (1 - TAPER) * ((y + H / 2) / H);
    x *= s; z *= s;
    if (y > H / 2 - 0.001) y -= DISH * Math.max(0, 1 - (x / (W * TAPER / 2)) ** 2);
    p.setXYZ(i, x, y, z);
  }
  g.computeVertexNormals();
  return g;
}

function haloTexture() {
  const c = document.createElement('canvas');
  c.width = c.height = 128;
  const g = c.getContext('2d'), gr = g.createRadialGradient(64, 64, 0, 64, 64, 64);
  gr.addColorStop(0, 'rgba(255,255,255,1)');
  gr.addColorStop(0.4, 'rgba(255,255,255,.3)');
  gr.addColorStop(1, 'rgba(255,255,255,0)');
  g.fillStyle = gr;
  g.fillRect(0, 0, 128, 128);
  return new THREE.CanvasTexture(c);
}

const capMesh = (geo, mat) => {
  const m = new THREE.Mesh(geo, mat);
  m.position.y = H / 2;
  return m;
};

// 삼각형을 높이로 나눠 그룹 0(아래)과 1(위)에 다른 재질을 입힌다.
// 클리핑 평면을 쓰면 셰이더 미리 컴파일이 안 먹어서 처음 푸딩을 띄울 때 화면이 멈춘다
function splitByHeight(geo, cutY) {
  const attrs = Object.keys(geo.attributes), tris = geo.attributes.position.count / 3;
  const centroidY = t => (geo.attributes.position.getY(3 * t) + geo.attributes.position.getY(3 * t + 1) + geo.attributes.position.getY(3 * t + 2)) / 3;
  const order = [...Array(tris).keys()].sort((a, b) => (centroidY(a) > cutY) - (centroidY(b) > cutY));
  const out = new THREE.BufferGeometry();
  for (const name of attrs) {
    const src = geo.attributes[name], size = src.itemSize, arr = new src.array.constructor(src.array.length);
    order.forEach((t, i) => arr.set(src.array.subarray(3 * t * size, 3 * (t + 1) * size), 3 * i * size));
    out.setAttribute(name, new THREE.BufferAttribute(arr, size));
  }
  const bottom = order.filter(t => centroidY(t) <= cutY).length;
  out.addGroup(0, 3 * bottom, 0);
  out.addGroup(3 * bottom, 3 * (tris - bottom), 1);
  return out;
}

function drawLegend(k, style) {
  const g = k.legendCanvas.getContext('2d');
  g.clearRect(0, 0, 128, 128);
  if (k.label) {
    let size = 64;
    do g.font = `bold ${size}px system-ui, sans-serif`; while (g.measureText(k.label).width > 104 && (size -= 4) > 16);
    g.fillStyle = LEGEND_COLOR[style];
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    g.fillText(k.label, 64, 66);
  }
  k.legendTex.needsUpdate = true;
}

function buildCap(style, geo) {
  const group = new THREE.Group(), glow = [];
  if (style === 'classic') {
    group.add(capMesh(geo, new THREE.MeshStandardMaterial({ color: 0xece4d2, roughness: 0.85 })));
  } else if (style === 'pudding') {
    // 옆면은 한 장짜리라 그 위의 둥근 모서리와 윗면만 불투명하게 한다. 실제 푸딩 키캡도 위만 얇게 막혀 있다
    const skirt = new THREE.MeshPhysicalMaterial({ color: 0xf2f2f2, roughness: 0.5, transmission: 0.45, thickness: 0.6, transparent: true,
      emissive: 0xffffff, emissiveIntensity: 0 }); // 양면으로 두면 뒷면 셰이더가 미리 컴파일되지 않아 첫 교체에서 멈춘다
    const top = new THREE.MeshStandardMaterial({ color: 0x1c1c22, roughness: 0.7 });
    group.add(capMesh(splitByHeight(geo, H * 0.3), [skirt, top]));
    glow.push([skirt, 1.3]);
  } else {
    const jelly = new THREE.MeshPhysicalMaterial({ color: 0xffffff, roughness: 0.06, transmission: 0.96, thickness: 0.3, ior: 1.3,
      transparent: true, emissive: 0xffffff, emissiveIntensity: 0 });
    group.add(capMesh(geo, jelly));
    glow.push([jelly, 0.3]);
  }
  return { group, glow };
}

const easeIn = k => k * k;
const easeOutBack = k => 1 + 2.2 * (k - 1) ** 3 + 1.2 * (k - 1) ** 2;

export function createKeycap(canvas, { widget = false, style = 'jelly', sw = 'blue', layout = 'single' } = {}) {
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: true });
  renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
  renderer.setClearColor(0x000000, 0);
  renderer.toneMapping = THREE.ACESFilmicToneMapping;

  const scene = new THREE.Scene();
  const pmrem = new THREE.PMREMGenerator(renderer), room = new RoomEnvironment();
  scene.environment = pmrem.fromScene(room, 0.04).texture;
  pmrem.dispose();
  room.dispose();
  scene.add(new THREE.HemisphereLight(0xffffff, 0x334466, 0.5));
  const sun = new THREE.DirectionalLight(0xffffff, 1.6);
  sun.position.set(3, 5, 2);
  scene.add(sun);

  const camera = new THREE.PerspectiveCamera(35, 1, 0.1, 100);
  const target = new THREE.Vector3(0, widget ? 0.05 : -0.15, 0);
  let controls = null, idleUntil = 0;
  if (!widget) {
    controls = new OrbitControls(camera, canvas);
    Object.assign(controls, { enableZoom: false, enablePan: false, enableDamping: true, autoRotateSpeed: 1.2 });
    controls.addEventListener('start', () => { idleUntil = Infinity; });
    controls.addEventListener('end', () => { idleUntil = now() + 3; });
  }

  const model = new THREE.Group();
  scene.add(model);
  // 투명 하우징에 굴절까지 넣으면 젤리 굴절과 겹쳐 축이 깨져 보여서 그냥 반투명으로 둔다
  const housingDark = new THREE.MeshStandardMaterial({ roughness: 0.35, color: 0x26282e });
  const housingClear = new THREE.MeshStandardMaterial({ roughness: 0.35, color: 0xdde3ea, transparent: true, opacity: 0.45, depthWrite: false });
  const metal = new THREE.MeshStandardMaterial({ color: 0xd4d8df, metalness: 1, roughness: 0.22 });
  const ring = new THREE.Mesh(new THREE.TorusGeometry(0.42, 0.055, 16, 60), metal);
  const loop = new THREE.Mesh(new THREE.TorusGeometry(0.12, 0.035, 12, 32), metal);
  loop.rotation.y = Math.PI / 2;
  const light = new THREE.PointLight(0xffffff, 0, 4);
  light.position.set(0, 0.35, 0);
  model.add(ring, loop, light);

  const lowerGeo = new RoundedBoxGeometry(BASE, 0.45, BASE, 3, 0.06), upperGeo = new RoundedBoxGeometry(1.36, 0.35, 1.36, 3, 0.08);
  const ledGeo = new THREE.BoxGeometry(0.16, 0.05, 0.1), haloMap = haloTexture();
  const stemGeos = [new THREE.BoxGeometry(0.12, 0.4, 0.42), new THREE.BoxGeometry(0.42, 0.4, 0.12)];
  const stemMat = new THREE.MeshStandardMaterial({ roughness: 0.4, color: STEM_COLOR[sw] });
  const geo = keycapGeometry();
  // 키 이름 판은 키캡 윗면(둥근 모서리 안쪽의 평평한 면) 바로 위에 둔다
  geo.computeBoundingBox();
  const legendGeo = new THREE.PlaneGeometry(0.9, 0.9).rotateX(-Math.PI / 2).translate(0, geo.boundingBox.max.y + H / 2 + 0.004, 0);

  // 키마다 빛과 눌림이 따로라 재질도 키마다 만든다. 셰이더는 같아서 컴파일은 한 번이면 된다
  function makeKey() {
    const root = new THREE.Group();
    const lower = new THREE.Mesh(lowerGeo, housingDark);
    lower.position.y = -0.4;
    const upper = new THREE.Mesh(upperGeo, housingClear);
    const ledMat = new THREE.MeshStandardMaterial({ color: 0x111111, emissive: 0xffffff });
    const led = new THREE.Mesh(ledGeo, ledMat);
    led.position.set(0, 0.19, -0.5);
    const halo = new THREE.Sprite(new THREE.SpriteMaterial({ map: haloMap, blending: THREE.AdditiveBlending, depthWrite: false, transparent: true }));
    halo.position.set(0, -0.05, 0);
    halo.scale.setScalar(3.6);
    halo.raycast = () => {}; // 빛 번짐은 클릭 판정에서 뺀다
    const plunger = new THREE.Group(), holder = new THREE.Group();
    plunger.position.y = REST;
    for (const g of stemGeos) {
      const m = new THREE.Mesh(g, stemMat);
      m.position.y = -0.1;
      plunger.add(m);
    }
    plunger.add(holder);
    const legendCanvas = document.createElement('canvas');
    legendCanvas.width = legendCanvas.height = 128;
    const legendTex = new THREE.CanvasTexture(legendCanvas);
    legendTex.colorSpace = THREE.SRGBColorSpace;
    const legend = new THREE.Mesh(legendGeo, new THREE.MeshBasicMaterial({ map: legendTex, transparent: true, depthWrite: false }));
    legend.raycast = () => {};
    holder.add(legend);
    root.add(lower, upper, led, halo, plunger);
    const caps = Object.fromEntries(Object.keys(STYLES).map(s => [s, buildCap(s, geo)]));
    return { root, lower, upper, ledMat, halo, plunger, holder, caps, legendCanvas, legendTex, label: '', cap: null, held: false, press: 0, vel: 0, glow: 0 };
  }
  const keys = Array.from({ length: MAX_KEYS }, makeKey);

  // 모든 키캡을 처음에 다 붙여 셰이더까지 컴파일해 둔다. 바꿀 때마다 만들면 첫 교체에서 화면이 멈칫한다
  for (const k of keys) {
    model.add(k.root);
    for (const c of Object.values(k.caps)) k.holder.add(c.group);
  }
  renderer.compile(scene, camera);
  for (const k of keys) for (const c of Object.values(k.caps)) k.holder.remove(c.group);

  let current = style, pendingStyle = null, swapT = -1;
  function mountCap(s) {
    const mat = s === 'jelly' ? housingClear : housingDark;
    for (const k of keys) {
      if (k.cap) k.holder.remove(k.cap.group);
      k.cap = k.caps[s];
      k.holder.add(k.cap.group);
      k.lower.material = k.upper.material = mat;
      drawLegend(k, s);
    }
  }
  mountCap(style);

  let active = [], spec = LAYOUT.single, layoutName = null, sized = '';
  function setLayout(name) {
    if (!Object.hasOwn(LAYOUT, name) || name === layoutName) return;
    layoutName = name;
    spec = LAYOUT[name];
    const multi = spec.slots.length > 1, wide = multi ? PITCH / BASE : 1;
    active = keys.slice(0, spec.slots.length);
    keys.forEach((k, i) => {
      k.held = false;
      if (i >= active.length) {
        model.remove(k.root); // 안 보이는 키는 클릭 판정에도 걸리지 않게 아예 뗀다
        return;
      }
      model.add(k.root);
      const [x, z] = spec.slots[i];
      k.root.position.set(x * PITCH, 0, z * PITCH);
      k.lower.scale.set(wide, 1, wide);
    });
    const right = Math.max(...spec.slots.map(([x]) => x)) * PITCH + (BASE / 2) * wide;
    ring.position.set(right + 0.4, -0.4, 0);
    loop.position.set(right + 0.03, -0.4, 0);
    target.x = multi ? 0.2 : 0;
    camera.position.copy(target).add(new THREE.Vector3(...spec.dir).multiplyScalar(spec.dist));
    camera.lookAt(target);
    if (controls) {
      controls.target.copy(target);
      controls.update();
    }
    sized = ''; // 화면 비율 기준이 바뀌니 다음 프레임에 줌을 다시 잡는다
  }
  setLayout(layout);

  function setStyle(s) {
    if (!Object.hasOwn(STYLES, s) || s === (pendingStyle ?? current)) return;
    pendingStyle = s;
    current = s;
    // 내려오던 중이면 지금 크기에 해당하는 들어 올리기 시점부터 이어서 다시 뺀다 (scale = 1 - 0.8·k²)
    if (swapT < 0) swapT = 0;
    else if (swapT >= SWAP_TIME / 2) swapT = (SWAP_TIME / 2) * Math.sqrt(Math.min(1, Math.max(0, (1 - keys[0].holder.scale.y) / 0.8)));
  }

  const ray = new THREE.Raycaster(), ndc = new THREE.Vector2();
  function cast(x, y) {
    const r = canvas.getBoundingClientRect();
    ndc.set(((x - r.left) / r.width) * 2 - 1, -((y - r.top) / r.height) * 2 + 1);
    ray.setFromCamera(ndc, camera);
  }
  function hitKey(x, y) {
    cast(x, y);
    let best = -1, dist = Infinity;
    active.forEach((k, i) => {
      const h = ray.intersectObject(k.plunger, true)[0];
      if (h && h.distance < dist) {
        dist = h.distance;
        best = i;
      }
    });
    return best;
  }

  const now = () => performance.now() / 1000;
  const color = new THREE.Color();
  let last = now(), frame = 0;

  function resize() {
    const w = canvas.clientWidth, h = canvas.clientHeight, pr = Math.min(devicePixelRatio, 2), size = `${w}x${h}@${pr}`;
    if (!w || !h || size === sized) return;
    sized = size;
    renderer.setPixelRatio(pr); // 배율이 다른 모니터로 옮기면 devicePixelRatio가 바뀐다
    renderer.setSize(w, h, false);
    camera.aspect = w / h;
    // 세로로 좁거나 가로로 낮은 화면에서는 한 발 물러나 아래 버튼과 겹치지 않게 한다
    camera.zoom = widget ? spec.widgetZoom : 0.78 * Math.min(1, camera.aspect / spec.minAspect, h / 560);
    camera.updateProjectionMatrix();
  }

  renderer.setAnimationLoop(() => {
    const t = now(), dt = Math.min(t - last, 0.05);
    last = t;
    const busy = swapT >= 0 || active.some(k => k.held || k.press > 0.002 || Math.abs(k.vel) > 0.01 || k.glow > 0);
    if (widget && !busy && frame++ % 2) return; // 위젯이 가만히 있을 땐 30fps로 아낀다
    resize();

    // 누를 땐 단단하게, 뗄 땐 살짝 튕기며 돌아오는 스프링
    for (const k of active) {
      const stiff = k.held ? 2600 : 900, damp = k.held ? 90 : 26, goal = k.held ? 1 : 0;
      for (let s = 0; s < 8; s++) {
        k.vel += (stiff * (goal - k.press) - damp * k.vel) * (dt / 8);
        k.press += k.vel * (dt / 8);
      }
      k.plunger.position.y = REST - TRAVEL * Math.min(k.press, 1.05);
    }

    if (swapT >= 0) {
      const half = SWAP_TIME / 2;
      swapT += dt;
      if (pendingStyle && swapT >= half) {
        mountCap(pendingStyle);
        pendingStyle = null;
      }
      let y = 0, sc = 1;
      if (swapT >= SWAP_TIME) swapT = -1;
      else if (swapT < half) {
        const e = easeIn(swapT / half);
        y = 0.9 * e;
        sc = 1 - 0.8 * e;
      } else {
        const e = easeOutBack((swapT - half) / half);
        y = 0.9 * (1 - e);
        sc = 0.2 + 0.8 * e;
      }
      for (const k of keys) {
        k.holder.position.y = y;
        k.holder.scale.setScalar(sc);
      }
    }

    const base = 0.12 + 0.05 * Math.sin(t * 2);
    color.setHSL((t * 0.07) % 1, 0.9, 0.55);
    let brightest = 0;
    for (const k of active) {
      k.glow = k.held ? 1 : Math.max(0, k.glow - dt * 1.4);
      brightest = Math.max(brightest, k.glow);
      const level = base + k.glow * 0.88;
      k.ledMat.emissive.copy(color);
      k.ledMat.emissiveIntensity = 0.4 + level * 2;
      k.halo.material.color.copy(color);
      k.halo.material.opacity = level * 0.9;
      for (const [m, gain] of k.cap.glow) {
        m.emissive.copy(color);
        m.emissiveIntensity = level * gain;
      }
    }
    light.color.copy(color);
    light.intensity = (base + brightest * 0.88) * 6;

    if (widget) {
      model.rotation.y = spec.yaw + Math.sin(t * 0.7) * 0.06;
      model.rotation.z = Math.sin(t * 0.9) * 0.02;
    } else {
      controls.autoRotate = t > idleUntil;
      controls.update(dt); // 120Hz 화면에서 두 배로 빨리 돌지 않게
    }
    renderer.render(scene, camera);
  });

  return {
    setStyle,
    setLayout,
    setSwitch: s => stemMat.color.set(STEM_COLOR[s]),
    setLegends(names) {
      keys.forEach((k, i) => {
        k.label = LEGEND_TEXT[names[i]] ?? names[i] ?? '';
        drawLegend(k, current);
      });
    },
    keyCount: () => active.length,
    press(i) {
      const k = active[i];
      if (!k) return;
      k.held = true;
      k.glow = 1;
      light.position.set(k.root.position.x, 0.35, k.root.position.z); // 빛은 하나라 마지막에 누른 키로 옮긴다
      idleUntil = Infinity;
    },
    release(i) {
      if (active[i]) active[i].held = false;
      if (!active.some(k => k.held)) idleUntil = now() + 3;
    },
    hitKey,
    hitModel: (x, y) => {
      cast(x, y);
      return ray.intersectObject(model, true).length > 0;
    },
  };
}
