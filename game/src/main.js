// RuntuhLab — pengikat utama: loop tetap 1/120 detik, kanvas, adegan,
// parameter URL (?scene=...), dan kait debug untuk pementasan screenshot.
// Tanpa jaringan: semua modul lokal, tanpa aset luar.

import { World, box, circle } from './physics.js';
import { Renderer } from './render.js';
import { Input } from './input.js';
import { UI, MATERIAL_INFO } from './ui.js';
import { SCENES, SCENE_LABELS } from './scenes.js';

const FIXED_DT = 1 / 120; // langkah fisika tetap — stabil & deterministis
const STEPS_PER_FRAME = 2; // 2 langkah per frame 60fps
// Skala render kanvas (backing store): 0,5 = separuh resolusi, di-upscale CSS.
// Software rendering (headless / GPU lemah) jauh lebih cepat; visual tetap
// utuh karena kanvas di-upscale halus oleh browser. Naikkan bila FPS longgar.
const RENDER_SCALE = 0.5;

const params = new URLSearchParams(location.search);
const startScene = SCENES[params.get('scene')] ? params.get('scene') : 'menara';

const canvas = document.getElementById('game');
const app = document.getElementById('app');
const world = new World(1280, 800);
const renderer = new Renderer(canvas);

const view = {
  tool: 'tarik',
  material: 'kayu',
  mouse: { x: 0, y: 0, down: false, inside: false },
  dragBody: null,
  pinPick: null,
  flash: 0,
  shake: 0,
};
const input = new Input(world, view);

let currentScene = startScene;
let sceneHint = '';
let sceneStart = []; // snapshot badan bertag goal saat adegan dimuat
let sceneStartSettled = false; // baseline diulang 1 detik setelah load (setelah mengendap)
let sceneLoadStep = 0;
let goalState = 'active'; // 'active' | 'done' | 'failed'
let undoStack = []; // snapshot dunia dinamis (maks 20), untuk tombol Urungkan
let sceneFixedIds = new Set(); // id badan tetap adegan (tidak masuk snapshot undo)

/** Snapshot badan non-adegan + sendi + sumur (siap dipulihkan id-nya utuh). */
function snapshotWorld() {
  const bodies = world.bodies
    .filter((b) => !sceneFixedIds.has(b.id))
    .map((b) => ({
      id: b.id, kind: b.kind, x: b.x, y: b.y, angle: b.angle,
      vx: b.vx, vy: b.vy, angVel: b.angVel,
      w: b.w, h: b.h, r: b.r, material: b.material, color: b.color,
      label: b.label, goal: b.goal || null, fixed: b.fixed,
      shape: b.shape || null,
      density: b.density, restitution: b.restitution, friction: b.friction,
      motor: b.motor, drive: b.drive || 0, sleeping: b.sleeping,
    }));
  const joints = world.joints.map((j) => ({
    kind: j.kind, aId: j.a.id, bId: j.b.id,
    ax: j.ax, ay: j.ay, bx: j.bx, by: j.by, rest: j.rest, stiff: j.stiff,
  }));
  const wells = world.wells.map((w) => ({ x: w.x, y: w.y, strength: w.strength }));
  return { bodies, joints, wells };
}

/** Pulihkan dunia dari snapshot (id badan dipertahankan supaya misi tetap terlacak). */
function restoreWorld(snap) {
  world.bodies = world.bodies.filter((b) => sceneFixedIds.has(b.id));
  world.joints.length = 0;
  world.wells.length = 0;
  world.particles.length = 0;
  const byId = new Map();
  for (const s of snap.bodies) {
    const opts = {
      material: s.material, color: s.color, label: s.label,
      angle: s.angle, density: s.density, restitution: s.restitution, friction: s.friction,
      fixed: s.fixed,
    };
    const nb = s.kind === 'circle' ? circle(s.x, s.y, s.r, opts) : box(s.x, s.y, s.w, s.h, opts);
    nb.id = s.id; // id dipertahankan — sceneStart (misi) tetap cocok
    nb.vx = s.vx;
    nb.vy = s.vy;
    nb.angVel = s.angVel;
    if (s.goal) nb.goal = s.goal;
    if (s.shape) nb.shape = s.shape;
    nb.motor = s.motor;
    nb.drive = s.drive || 0;
    nb.sleeping = s.sleeping;
    world.add(nb);
    byId.set(s.id, nb);
  }
  for (const j of snap.joints) {
    const a = byId.get(j.aId);
    const b = byId.get(j.bId);
    if (!a || !b) continue;
    const nj = world.pin(a, j.ax, j.ay, b, j.bx, j.by);
    nj.kind = j.kind;
    nj.rest = j.rest;
    nj.stiff = j.stiff;
  }
  for (const w of snap.wells) world.addWell(w.x, w.y, w.strength);
  goalState = 'active'; // misi dinilai ulang dari posisi awal adegan
}

/** Simpan keadaan sebelum aksi yang mengubah dunia (dipanggil input.onMutate). */
function pushUndo() {
  undoStack.push(snapshotWorld());
  if (undoStack.length > 20) undoStack.shift();
  ui.setUndoEnabled(true);
}

/** Kembalikan satu langkah undo; false bila tumpukan kosong. */
function undo() {
  const snap = undoStack.pop();
  if (!snap) return false;
  restoreWorld(snap);
  ui.setUndoEnabled(undoStack.length > 0);
  ui.setStats({
    bodies: world.bodies.length, fps: Math.round(fpsEma),
    hits: world.collisionCount, joints: world.joints.length, hint: sceneHint,
  });
  checkGoal();
  return true;
}

/** Fraksi badan bertag yang bergeser >45px atau miring >0,45 rad dari awal. */
function displacedRatio(tag, distThresh = 45, angThresh = 0.45) {
  const tagged = sceneStart.filter((s) => s.goal === tag);
  if (tagged.length === 0) return 0;
  let moved = 0;
  for (const s of tagged) {
    const b = world.bodies.find((x) => x.id === s.id);
    if (!b || b.dead) { moved++; continue; }
    const dx = b.x - s.x;
    const dy = b.y - s.y;
    let da = Math.abs(b.angle - s.angle) % (Math.PI * 2);
    if (da > Math.PI) da = Math.PI * 2 - da;
    if (Math.hypot(dx, dy) > distThresh || da > angThresh) moved++;
  }
  return moved / tagged.length;
}

/** Misi per adegan: teks, progres 0..1, selesai/gagal. */
const GOALS = {
  menara: {
    text: '🎯 Misi: Runtuhkan menara!',
    progress: () => displacedRatio('tower'),
    doneAt: 0.8,
    doneText: '🎉 Menara runtuh! Misi selesai — bangun lagi dengan Reset.',
  },
  jembatan: {
    text: '🎯 Misi: Goyangkan jembatan!',
    progress: () => displacedRatio('bridge'),
    doneAt: 0.5,
    doneText: '🎉 Jembatan bergoyang! Misi selesai.',
  },
  domino: {
    text: '🎯 Misi: Jatuhkan semua domino!',
    progress: () => displacedRatio('domino'),
    doneAt: 0.9,
    doneText: '🎉 Semua domino tumbang!',
  },
  bandul: {
    text: '🎯 Misi: Hantam menara dengan bandul!',
    progress: () => displacedRatio('target'),
    doneAt: 0.5,
    doneText: '🎉 Menara kena hantam!',
  },
  mobil: {
    text: '🎯 Misi: Lompat dari tanjakan!',
    progress: () => {
      const car = world.bodies.find((b) => b.goal === 'car');
      if (!car) return 0;
      const start = sceneStart.find((s) => s.goal === 'car');
      const x0 = start ? start.x : world.width * 0.16;
      return Math.max(0, Math.min(1, (car.x - x0) / (world.width * 0.5)));
    },
    doneAt: 1,
    isDone: () => {
      const car = world.bodies.find((b) => b.goal === 'car');
      // Mengudara melewati ramp: pusat 30px di atas tanah (= alas 15px di
      // atas tanah) dan sudah melewati 55% lebar dunia. Dulu gy-130 — butuh
      // naik 86px dari ujung ramp yang landai, mustahil dicapai.
      return !!car && car.x > world.width * 0.55 && car.y < world.height - 36 - 30;
    },
    doneText: '🎉 Mobil melompat! Misi selesai.',
  },
  rumah: {
    text: '🎯 Misi: Pertahankan rumah 10 detik!',
    progress: () => Math.min(1, (world.stepCount - sceneLoadStep) / 1200),
    doneAt: 1,
    isDone: () => (world.stepCount - sceneLoadStep) >= 1200 && displacedRatio('house', 80, 0.9) <= 0.4,
    // Ambang longgar (80px/0,9 rad, gagal jika >40%): pengendapan awal atap
    // (sampai 60px/1,3 rad) bukan keruntuhan — rumah tetap berdiri.
    isFailed: () => displacedRatio('house', 80, 0.9) > 0.4,
    doneText: '🎉 Rumah bertahan 10 detik! Misi selesai.',
    failText: '💥 Rumah runtuh! Tekan ↺ Reset Adegan untuk membangun lagi.',
  },
};

function checkGoal() {
  const g = GOALS[currentScene];
  if (!g) return;
  // Re-baseline 1 detik setelah load: posisi "berdiri" yang sebenarnya adalah
  // setelah pengendapan awal, bukan posisi eksak saat load (pin melentur
  // sedikit). Tanpa ini, rumah yang hanya mengendap sudah dianggap runtuh.
  if (!sceneStartSettled && world.stepCount - sceneLoadStep >= 120) {
    // Kecuali 'car': mobil memang bergerak dari posisi awal (misi mengukur
    // jarak tempuh); re-baseline akan mereset progresnya jadi 0.
    sceneStart = world.bodies.filter((b) => b.goal && b.goal !== 'car').map((b) => ({
      id: b.id, goal: b.goal, x: b.x, y: b.y, angle: b.angle,
    }));
    sceneStartSettled = true;
  }
  if (goalState === 'done') {
    ui.setGoal(g.doneText, 1, 'done');
    return;
  }
  if (goalState === 'failed') {
    ui.setGoal(g.failText || g.text, g.progress(), 'failed');
    return;
  }
  const p = g.progress();
  const done = g.isDone ? g.isDone() : p >= g.doneAt;
  if (done) {
    goalState = 'done';
    ui.setGoal(g.doneText, 1, 'done');
    celebrate();
    return;
  }
  if (g.isFailed && g.isFailed()) {
    goalState = 'failed';
    ui.setGoal(g.failText, p, 'failed');
    return;
  }
  ui.setGoal(g.text, p, 'active');
}

/** Konfeti saat misi selesai (partikel visual saja, palet Kertas Lab). */
function celebrate() {
  const colors = ['#ff6b4a', '#0f766e', '#c2416b', '#e3a008', '#3f9e63'];
  for (let i = 0; i < 90; i++) {
    world.particles.push({
      x: 120 + Math.random() * (world.width - 240),
      y: 60 + Math.random() * 80,
      vx: (Math.random() - 0.5) * 260,
      vy: 40 + Math.random() * 220,
      life: 1 + Math.random() * 0.9,
      max: 1.9,
      r: 2 + Math.random() * 4,
      color: colors[i % colors.length],
    });
  }
}

function loadScene(id) {
  world.reset();
  const fn = SCENES[id] || SCENES.menara;
  const info = fn(world);
  currentScene = id;
  sceneHint = info.hint;
  sceneStart = world.bodies.filter((b) => b.goal).map((b) => ({
    id: b.id, goal: b.goal, x: b.x, y: b.y, angle: b.angle,
  }));
  sceneLoadStep = world.stepCount;
  sceneStartSettled = false; // baseline diulang 1 detik setelah load
  sceneFixedIds = new Set(world.bodies.filter((b) => b.fixed).map((b) => b.id));
  goalState = 'active';
  undoStack = []; // adegan baru = riwayat undo baru
  ui.setUndoEnabled(false);
  ui.setScene(id);
  ui.setStats({ bodies: world.bodies.length, fps: 0, hits: 0, joints: world.joints.length, hint: sceneHint });
  checkGoal();
}

function collapse() {
  pushUndo();
  // Cari bola penghancur di adegan; kalau tidak ada, buat satu di atas menara.
  let wreck = world.bodies.find((b) => b.label === 'bola penghancur');
  if (!wreck) {
    wreck = circle(world.width * 0.5, 90, 34, { material: 'batu', color: '#3a2f28', label: 'bola penghancur' });
    world.add(wreck);
    const anchor = world.bodies.find((b) => b.fixed && b.y < 80);
    if (anchor) world.rope(anchor, 0, 0, wreck, 0, 0);
  }
  world.wake(wreck);
  wreck.vx += 420;
  wreck.vy += 60;
  world.explode(wreck.x + 60, wreck.y + 120, 150, 900);
  renderer.flash = 1;
  renderer.shake = 12;
}

const ui = new UI(app, {
  onTool: (id) => {
    input.setTool(id);
    ui.setTool(id);
  },
  onScene: (id) => loadScene(id),
  onGravity: (id) => {
    const g = world.setGravityPreset(id);
    ui.setGravity(id, Math.round(Math.hypot(g.x, g.y)));
  },
  onTimeScale: (v) => {
    world.timeScale = v;
    ui.setTimeScale(v);
  },
  onMaterial: (id) => {
    view.material = id;
    ui.setMaterial(id, MATERIAL_INFO[id]);
  },
  onPause: () => {
    world.paused = !world.paused;
    ui.setPaused(world.paused);
  },
  onStep: () => {
    world.paused = true;
    ui.setPaused(true);
    stepOnce();
  },
  onClear: () => {
    pushUndo();
    world.clearDynamic();
    ui.setStats({ bodies: world.bodies.length, fps: fpsEma, hits: 0, joints: 0, hint: 'Kanvas bersih — bangun sesuatu!' });
  },
  onReset: () => loadScene(currentScene),
  onUndo: () => undo(),
  onCollapse: () => collapse(),
  onHelp: () => ui.toggleHelp(),
});

// Undo: input memberi tahu sebelum dunia berubah.
input.onMutate = pushUndo;

function fitCanvas() {
  const rect = canvas.parentElement.getBoundingClientRect();
  const w = Math.max(320, Math.floor(rect.width));
  const h = Math.max(240, Math.floor(rect.height));
  const dpr = Math.min(2, window.devicePixelRatio || 1) * RENDER_SCALE;
  world.resize(w, h);
  renderer.resize(w, h, dpr);
}

function stepOnce() {
  input.applyDrag(FIXED_DT);
  world.step(FIXED_DT);
}

let fpsEma = 60;
let lastT = performance.now();
let acc = 0;
let statTimer = 0;

function frame(now) {
  const dtMs = Math.min(100, now - lastT);
  lastT = now;
  const fps = 1000 / Math.max(1, dtMs);
  fpsEma = fpsEma * 0.95 + fps * 0.05;

  if (!world.paused) {
    acc += (dtMs / 1000) * world.timeScale;
    let n = 0;
    while (acc >= FIXED_DT && n < 10) {
      stepOnce();
      acc -= FIXED_DT;
      n++;
    }
    if (n === 10) acc = 0; // buang sisa saat tab berat — anti spiral kematian
  }
  renderer.draw(world, view);

  statTimer += dtMs;
  if (statTimer > 250) {
    statTimer = 0;
    ui.setStats({
      bodies: world.bodies.filter((b) => !b.dead).length,
      fps: Math.round(fpsEma),
      hits: world.collisionCount,
      joints: world.joints.length,
      hint: sceneHint,
    });
    checkGoal();
  }
  requestAnimationFrame(frame);
}

// ---- Masukan kanvas ----
function canvasPos(e) {
  const r = canvas.getBoundingClientRect();
  return { x: e.clientX - r.left, y: e.clientY - r.top };
}

canvas.addEventListener('pointerdown', (e) => {
  canvas.setPointerCapture(e.pointerId);
  const p = canvasPos(e);
  input.onDown(p.x, p.y);
});
canvas.addEventListener('pointermove', (e) => {
  const p = canvasPos(e);
  view.mouse.inside = true;
  input.onMove(p.x, p.y);
});
canvas.addEventListener('pointerup', (e) => {
  const p = canvasPos(e);
  input.onUp(p.x, p.y);
});
canvas.addEventListener('pointerleave', () => {
  view.mouse.inside = false;
  if (view.dragBody) input.onUp(view.mouse.x, view.mouse.y);
});
canvas.addEventListener('contextmenu', (e) => e.preventDefault());

window.addEventListener('keydown', (e) => {
  if (e.target && (e.target.tagName === 'INPUT' || e.target.tagName === 'TEXTAREA')) return;
  if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z') {
    e.preventDefault();
    undo();
    return;
  }
  if (e.code === 'Space') {
    e.preventDefault();
    world.paused = !world.paused;
    ui.setPaused(world.paused);
    return;
  }
  if (e.key === '.') {
    world.paused = true;
    ui.setPaused(true);
    stepOnce();
    return;
  }
  const tool = input.onKey(e);
  if (tool) ui.setTool(tool);
});

window.addEventListener('resize', fitCanvas);

// ---- Kait debug untuk pementasan screenshot (dipakai Playwright) ----
window.__lab = {
  world,
  view,
  loadScene,
  collapse,
  step: (n) => {
    for (let i = 0; i < n; i++) stepOnce();
  },
  bomb: (x, y, r, p) => {
    pushUndo();
    world.explode(x, y, r || 180, p || 1600);
    renderer.flash = 1;
  },
  spawn: (tool, x, y) => {
    pushUndo();
    return input.spawnAt(tool, x, y);
  },
  stats: () => ({
    bodies: world.bodies.filter((b) => !b.dead).length,
    joints: world.joints.length,
    fps: Math.round(fpsEma),
    collisions: world.collisionCount,
    recovered: world.recoveredCount,
    sleeping: world.sleepingCount(),
    scene: currentScene,
  }),
  setTool: (id) => {
    input.setTool(id);
    ui.setTool(id);
  },
  pause: (p) => {
    world.paused = p;
    ui.setPaused(p);
  },
  goal: () => {
    const g = GOALS[currentScene];
    return g ? { text: g.text, progress: g.progress(), state: goalState } : null;
  },
  undo: () => undo(),
  canUndo: () => undoStack.length > 0,
  shapeKind: () => view.shapeKind,
};

// ---- Mulai ----
fitCanvas();
loadScene(currentScene);
ui.setTool('tarik');
ui.setGravity('bumi', 980);
ui.setMaterial('kayu', MATERIAL_INFO.kayu);
ui.setTimeScale(1);
requestAnimationFrame(frame);
