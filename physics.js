// RuntuhLab — mesin fisika 2D buatan sendiri (tanpa pustaka luar).
// Lingkaran + kotak (OBB), tumpukan stabil, sendi pin/tali/las, badan tidur,
// broadphase grid hash, solver impuls sekuensial, dan penjaga NaN.
// Satuan: piksel, detik, dan piksel/detik^2 untuk gravitasi.

const TAU = Math.PI * 2;
const SLEEP_SPEED = 9; // px/detik — di bawah ini badan mulai mengantuk
const SLEEP_TIME = 0.55; // detik diam sebelum benar-benar tidur
const MAX_SPEED = 2400; // px/detik — penjepit kecepatan
const MAX_SPIN = 22; // rad/detik — penjepit putaran
const REST_BOUNCE = 1.4; // px/detik — di bawah ini pantulan dimatikan (anti getar)

let nextBodyId = 1;
let nextJointId = 1;

/** Material: pantulan (restitusi) dan gesekan. */
export const MATERIALS = {
  kayu: { restitution: 0.22, friction: 0.55, density: 1.0 },
  logam: { restitution: 0.08, friction: 0.32, density: 2.4 },
  karet: { restitution: 0.86, friction: 0.75, density: 0.9 },
  batu: { restitution: 0.04, friction: 0.85, density: 2.0 },
};

/** Warna datar per material — palet "Kertas Lab" (khas RuntuhLab, bukan klon gelap).
 *  Krem kertas + terakota + teal + raspberry + plum: beda total dari template
 *  Tumbleworks (latar navy, amber, biru). */
export const MATERIAL_COLORS = {
  kayu: '#c96f4a',
  logam: '#0f766e',
  karet: '#c2416b',
  batu: '#6b5b7a',
};

export function materialOf(name) {
  return MATERIALS[name] || MATERIALS.kayu;
}

function clamp(v, lo, hi) {
  return v < lo ? lo : v > hi ? hi : v;
}

function makeBody(kind, x, y, opts = {}) {
  const mat = materialOf(opts.material || 'kayu');
  const b = {
    id: nextBodyId++,
    kind, // 'circle' | 'box'
    x, y,
    vx: 0, vy: 0,
    angle: opts.angle || 0,
    angVel: 0,
    r: 0, w: 0, h: 0,
    restitution: opts.restitution ?? mat.restitution,
    friction: opts.friction ?? mat.friction,
    density: opts.density ?? mat.density,
    color: opts.color || MATERIAL_COLORS[opts.material || 'kayu'],
    material: opts.material || 'kayu',
    fixed: !!opts.fixed,
    label: opts.label || '',
    sleeping: false,
    sleepTimer: 0,
    motor: 0, // torsi roda (rad/detik^2) — dipakai mobil
    drive: 0, // kecepatan horizontal target (px/detik) — cruise control mobil
    dead: false,
    bornAt: 0,
  };
  if (kind === 'circle') {
    b.r = opts.r || 20;
    b.mass = Math.PI * b.r * b.r * b.density * 0.001;
    b.inertia = 0.5 * b.mass * b.r * b.r;
  } else {
    b.w = opts.w || 60;
    b.h = opts.h || 60;
    b.mass = b.w * b.h * b.density * 0.001;
    b.inertia = (b.mass * (b.w * b.w + b.h * b.h)) / 12;
  }
  if (b.fixed) {
    b.mass = 0;
    b.inertia = 0;
  }
  b.invMass = b.mass > 0 ? 1 / b.mass : 0;
  b.invInertia = b.inertia > 0 ? 1 / b.inertia : 0;
  return b;
}

export function circle(x, y, r, opts) {
  return makeBody('circle', x, y, { ...opts, r });
}

export function box(x, y, w, h, opts) {
  return makeBody('box', x, y, { ...opts, w, h });
}

export function plank(x, y, len, opts) {
  return makeBody('box', x, y, { ...opts, w: len, h: 14 });
}

/** Koordinat lokal suatu titik dunia pada badan (untuk las di titik yang sama). */
function localOf(b, wx, wy) {
  const c = Math.cos(-b.angle);
  const s = Math.sin(-b.angle);
  const dx = wx - b.x;
  const dy = wy - b.y;
  return { x: dx * c - dy * s, y: dx * s + dy * c };
}

/** Pin dua badan di satu titik dunia yang sama (tanpa sentakan awal).
 *  Versi titik-dunia dari world.pin — koordinat lokal dihitung otomatis,
 *  jadi tidak ada lagi pin yang meleset dan menarik badan saat load. */
export function pinAt(world, a, b, wx, wy) {
  const la = localOf(a, wx, wy);
  const lb = localOf(b, wx, wy);
  return world.pin(a, la.x, la.y, b, lb.x, lb.y);
}

/** Las dua badan di dua titik dunia yang sama (kaku, tanpa sentakan awal).
 *  Titik ketiga (opsional) membentuk segitiga — jauh lebih kaku menahan
 *  putaran, dipakai untuk gigi roda gigi yang menanggung beban saat menggelinding. */
export function weldAt(world, a, b, p1, p2, p3 = null) {
  const la1 = localOf(a, p1.x, p1.y);
  const lb1 = localOf(b, p1.x, p1.y);
  const la2 = localOf(a, p2.x, p2.y);
  const lb2 = localOf(b, p2.x, p2.y);
  const j1 = world.pin(a, la1.x, la1.y, b, lb1.x, lb1.y);
  const j2 = world.pin(a, la2.x, la2.y, b, lb2.x, lb2.y);
  j1.kind = 'weld';
  j2.kind = 'weld';
  const out = [j1, j2];
  if (p3) {
    const la3 = localOf(a, p3.x, p3.y);
    const lb3 = localOf(b, p3.x, p3.y);
    const j3 = world.pin(a, la3.x, la3.y, b, lb3.x, lb3.y);
    j3.kind = 'weld';
    out.push(j3);
  }
  return out;
}

/**
 * Bentuk majemuk tak beraturan — khas RuntuhLab, bukan kotak/lingkaran polos.
 * 'L' (siku), 'T', 'plus' (+), 'gear' (roda gigi). Bagian-bagiannya dilas
 * kaku jadi satu benda; pasangan yang dilas tidak saling bertabrakan.
 * Mengembalikan daftar badan bagian (sudah ditambah ke world).
 */
export function makeShape(world, kind, x, y, opts = {}) {
  const mat = opts.material || 'kayu';
  const parts = [];
  if (kind === 'L') {
    const a = box(x - 12, y + 12, 64, 20, { material: mat });
    const b = box(x + 22, y - 12, 20, 64, { material: mat });
    world.add(a);
    world.add(b);
    weldAt(world, a, b, { x: x + 16, y: y + 6 }, { x: x + 16, y: y + 16 });
    parts.push(a, b);
  } else if (kind === 'T') {
    const a = box(x, y - 18, 84, 20, { material: mat });
    const b = box(x, y + 14, 20, 64, { material: mat });
    world.add(a);
    world.add(b);
    weldAt(world, a, b, { x: x - 6, y: y - 13 }, { x: x + 6, y: y - 13 });
    parts.push(a, b);
  } else if (kind === 'plus') {
    const a = box(x, y, 84, 20, { material: mat });
    const b = box(x, y, 20, 84, { material: mat });
    world.add(a);
    world.add(b);
    weldAt(world, a, b, { x: x - 6, y: y - 6 }, { x: x + 6, y: y + 6 });
    parts.push(a, b);
  } else { // 'gear' — roda gigi: SATU lingkaran fisik; gigi hanya visual
    // (digambar di sprite, render.js). Las fisik 4 gigi rapuh saat
    // menggelinding — gigi lepas 24–27px saat benturan; satu badan tak bisa lepas.
    const c = circle(x, y, 22, { material: mat });
    c.shape = 'gear';
    world.add(c);
    parts.push(c);
  }
  return parts;
}

/** Titik-titik sudut kotak dalam ruang dunia (pakai cache per-langkah bila ada). */
function boxCorners(b) {
  if (b._corners) return b._corners;
  const c = b._cos !== undefined ? b._cos : Math.cos(b.angle);
  const s = b._sin !== undefined ? b._sin : Math.sin(b.angle);
  const hw = b.w / 2;
  const hh = b.h / 2;
  const pts = [
    [-hw, -hh], [hw, -hh], [hw, hh], [-hw, hh],
  ];
  return pts.map(([lx, ly]) => ({
    x: b.x + lx * c - ly * s,
    y: b.y + lx * s + ly * c,
  }));
}

/** Sumbu-sumbu kotak (dua arah tegak lurus, pakai cache bila ada). */
function boxAxes(b) {
  if (b._axes) return b._axes;
  const c = b._cos !== undefined ? b._cos : Math.cos(b.angle);
  const s = b._sin !== undefined ? b._sin : Math.sin(b.angle);
  return [{ x: c, y: s }, { x: -s, y: c }];
}

function projectCorners(corners, ax) {
  let lo = Infinity;
  let hi = -Infinity;
  for (const p of corners) {
    const d = p.x * ax.x + p.y * ax.y;
    if (d < lo) lo = d;
    if (d > hi) hi = d;
  }
  return { lo, hi };
}

function pointInBox(px, py, b) {
  const c = b._cos !== undefined ? b._cos : Math.cos(b.angle);
  const s = b._sin !== undefined ? b._sin : Math.sin(b.angle);
  const dx = px - b.x;
  const dy = py - b.y;
  const lx = dx * c + dy * s;
  const ly = -dx * s + dy * c;
  return Math.abs(lx) <= b.w / 2 && Math.abs(ly) <= b.h / 2;
}

function closestOnBox(b, px, py) {
  const c = b._cos !== undefined ? b._cos : Math.cos(b.angle);
  const s = b._sin !== undefined ? b._sin : Math.sin(b.angle);
  const dx = px - b.x;
  const dy = py - b.y;
  const lx = clamp(dx * c + dy * s, -b.w / 2, b.w / 2);
  const ly = clamp(-dx * s + dy * c, -b.h / 2, b.h / 2);
  return { x: b.x + lx * c - ly * s, y: b.y + lx * s + ly * c };
}

export class World {
  constructor(width, height) {
    this.width = width;
    this.height = height;
    this.gravity = { x: 0, y: 980 }; // Bumi
    this.bodies = [];
    this.joints = [];
    this.particles = [];
    this.wells = [];
    this.wind = { x: 0, y: 0, ttl: 0 };
    this.timeScale = 1;
    this.paused = false;
    this.stepCount = 0;
    this.collisionCount = 0;
    this.removedCount = 0;
    this.recoveredCount = 0;
    this.ground = null;
    this.cell = 96; // ukuran sel grid hash
  }

  resize(width, height) {
    this.width = width;
    this.height = height;
    if (this.ground) {
      this.ground.x = width / 2;
      this.ground.y = height - 18;
      this.ground.w = width + 400;
    }
  }

  /** Lantai + dua dinding samping (badan tetap, cokelat tinta). */
  buildBounds() {
    this.ground = box(this.width / 2, this.height - 18, this.width + 400, 36, {
      fixed: true, material: 'batu', color: '#4a3f30', label: 'lantai',
    });
    const left = box(-22, this.height / 2, 44, this.height * 2, { fixed: true, material: 'batu', color: '#4a3f30', label: 'dinding' });
    const right = box(this.width + 22, this.height / 2, 44, this.height * 2, { fixed: true, material: 'batu', color: '#4a3f30', label: 'dinding' });
    this.bodies.push(this.ground, left, right);
  }

  add(b) {
    b.bornAt = this.stepCount;
    this.bodies.push(b);
    return b;
  }

  remove(b) {
    b.dead = true;
  }

  clearDynamic() {
    for (const b of this.bodies) {
      if (!b.fixed) b.dead = true;
    }
    this.joints.length = 0;
    this.particles.length = 0;
    this.wells.length = 0;
    this.wind.ttl = 0;
  }

  reset() {
    this.bodies.length = 0;
    this.joints.length = 0;
    this.particles.length = 0;
    this.wells.length = 0;
    this.wind.ttl = 0;
    this.buildBounds();
  }

  setGravityPreset(name) {
    const presets = {
      bulan: { x: 0, y: 160 },
      bumi: { x: 0, y: 980 },
      jupiter: { x: 0, y: 2450 },
      nol: { x: 0, y: 0 },
    };
    this.gravity = { ...(presets[name] || presets.bumi) };
    return this.gravity;
  }

  /** Sendi: pin (jarak 0), rope (jarak maks), weld (pin ganda = kaku). */
  pin(a, ax, ay, b, bx, by) {
    const j = { id: nextJointId++, kind: 'pin', a, b, ax, ay, bx, by, rest: 0, stiff: 1 };
    this.joints.push(j);
    return j;
  }

  rope(a, ax, ay, b, bx, by) {
    const pa = this.anchorWorld(a, ax, ay);
    const pb = this.anchorWorld(b, bx, by);
    const len = Math.hypot(pb.x - pa.x, pb.y - pa.y);
    const j = { id: nextJointId++, kind: 'rope', a, b, ax, ay, bx, by, rest: len, stiff: 1 };
    this.joints.push(j);
    return j;
  }

  weld(a, b) {
    // Dua pin di dua titik berbeda mengunci posisi relatif + sudut.
    // Setengah bentang dihitung dari ukuran badan (kotak: lebar, lingkaran: jari-jari).
    const halfA = a.kind === 'circle' ? a.r * 0.7 : a.w / 4;
    const halfB = b.kind === 'circle' ? b.r * 0.7 : b.w / 4;
    const j1 = this.pin(a, -halfA, 0, b, -halfB, 0);
    const j2 = this.pin(a, halfA, 0, b, halfB, 0);
    j1.kind = 'weld';
    j2.kind = 'weld';
    return [j1, j2];
  }

  anchorWorld(b, lx, ly) {
    const c = b._cos !== undefined ? b._cos : Math.cos(b.angle);
    const s = b._sin !== undefined ? b._sin : Math.sin(b.angle);
    return { x: b.x + lx * c - ly * s, y: b.y + lx * s + ly * c };
  }

  wake(b) {
    if (b.sleeping) {
      b.sleeping = false;
      b.sleepTimer = 0;
    }
  }

  /** Jumlah badan yang sedang tidur (untuk statistik). */
  sleepingCount() {
    let n = 0;
    for (const b of this.bodies) if (b.sleeping) n++;
    return n;
  }

  /** Bangunkan semua badan (dipakai setelah gravitasi diubah). */
  wakeAll() {
    for (const b of this.bodies) this.wake(b);
  }

  wakeNear(x, y, radius) {
    for (const b of this.bodies) {
      if (b.sleeping && Math.hypot(b.x - x, b.y - y) < radius) this.wake(b);
    }
  }

  /** Ledakan: impuls radial + partikel visual + bangunkan badan di sekitar. */
  explode(x, y, radius = 170, power = 1500) {
    this.wakeNear(x, y, radius * 1.6);
    for (const b of this.bodies) {
      if (b.fixed || b.dead) continue;
      const dx = b.x - x;
      const dy = b.y - y;
      const d = Math.hypot(dx, dy);
      if (d > radius + Math.max(b.r, b.w / 2)) continue;
      const f = 1 - d / (radius + 60);
      const nx = d > 0.001 ? dx / d : 0;
      const ny = d > 0.001 ? dy / d : -1;
      const imp = power * f;
      b.vx += nx * imp * b.invMass * 60;
      b.vy += (ny * imp - 240 * f) * b.invMass * 60;
      b.angVel += (Math.random() - 0.5) * 9 * f;
    }
    for (let i = 0; i < 46; i++) {
      const a = Math.random() * TAU;
      const sp = 120 + Math.random() * 620;
      this.particles.push({
        x, y,
        vx: Math.cos(a) * sp,
        vy: Math.sin(a) * sp - 160,
        life: 0.5 + Math.random() * 0.7,
        max: 1.2,
        r: 2 + Math.random() * 4,
        color: ['#ff6b4a', '#e3a008', '#c2416b', '#0f766e'][i % 4],
      });
    }
  }

  addWell(x, y, strength = 2600) {
    this.wells.push({ x, y, strength });
    return this.wells[this.wells.length - 1];
  }

  gust(dx, dy, ttl = 0.6) {
    this.wind = { x: dx, y: dy, ttl };
  }

  bodyAt(px, py) {
    for (let i = this.bodies.length - 1; i >= 0; i--) {
      const b = this.bodies[i];
      if (b.dead || b.fixed) continue;
      if (b.kind === 'circle') {
        if (Math.hypot(px - b.x, py - b.y) <= b.r) return b;
      } else if (pointInBox(px, py, b)) {
        return b;
      }
    }
    return null;
  }

  jointAt(px, py) {
    let best = null;
    let bestD = 26;
    for (const j of this.joints) {
      const pa = this.anchorWorld(j.a, j.ax, j.ay);
      const d = Math.hypot(px - pa.x, py - pa.y);
      if (d < bestD) { best = j; bestD = d; }
    }
    return best;
  }

  /** Satu langkah tetap. dt detik (pemanggil memakai 1/120). */
  step(dt) {
    this.stepCount++;
    const g = this.gravity;
    const windOn = this.wind.ttl > 0;
    if (windOn) this.wind.ttl -= dt;

    // 1) Gaya: gravitasi, sumur, angin, motor roda.
    for (const b of this.bodies) {
      if (b.dead || b.fixed || b.sleeping) continue;
      b.vy += g.y * dt;
      b.vx += g.x * dt;
      for (const w of this.wells) {
        const dx = w.x - b.x;
        const dy = w.y - b.y;
        const d2 = dx * dx + dy * dy;
        if (d2 < 36) continue;
        const d = Math.sqrt(d2);
        const pull = Math.min(w.strength, (w.strength * 9000) / d2);
        b.vx += (dx / d) * pull * dt;
        b.vy += (dy / d) * pull * dt;
      }
      if (windOn) {
        b.vx += this.wind.x * dt;
        b.vy += this.wind.y * dt;
      }
      // Motor roda: `motor` = kecepatan sudut TARGET (rad/detik), roda
      // dipercepat menuju target (maks 40 rad/detik^2). Dulu motor adalah
      // akselerasi tanpa batas — roda berputar 168 rad/detik tapi mobil slip.
      if (b.motor !== 0) {
        const diff = b.motor - b.angVel;
        const maxDelta = 40 * dt;
        b.angVel += Math.max(-maxDelta, Math.min(maxDelta, diff));
      }
      // Drive linier: `drive` = kecepatan horizontal TARGET (px/detik),
      // badan dipercepat menuju target (maks 600 px/detik^2). Untuk mobil
      // satu-kotak yang tidak punya roda — cruise control supaya sanggup
      // menanjak ramp dan melompat.
      if (b.drive) {
        const diff = b.drive - b.vx;
        const maxDelta = 600 * dt;
        b.vx += Math.max(-maxDelta, Math.min(maxDelta, diff));
      }
    }

    // 2) Integrasi + penjepit + penjaga NaN.
    for (const b of this.bodies) {
      if (b.dead || b.fixed || b.sleeping) continue;
      const sp = Math.hypot(b.vx, b.vy);
      if (sp > MAX_SPEED) {
        b.vx = (b.vx / sp) * MAX_SPEED;
        b.vy = (b.vy / sp) * MAX_SPEED;
      }
      b.angVel = clamp(b.angVel, -MAX_SPIN, MAX_SPIN);
      b.x += b.vx * dt;
      b.y += b.vy * dt;
      b.angle += b.angVel * dt;
      // Penjaga NaN: posisi DAN kecepatan harus berhingga. Kalau ada yang
      // NaN (mis. dari kontak yang lolos), nol-kan kecepatannya supaya
      // tidak meracuni langkah berikut, lalu kembalikan ke tempat aman.
      if (!Number.isFinite(b.x) || !Number.isFinite(b.y) || !Number.isFinite(b.angle)
        || !Number.isFinite(b.vx) || !Number.isFinite(b.vy) || !Number.isFinite(b.angVel)) {
        b.x = this.width / 2;
        b.y = 120;
        b.vx = 0;
        b.vy = 0;
        b.angle = 0;
        b.angVel = 0;
        this.recoveredCount++;
      }
      if (b.y > this.height + 500) this.remove(b);
    }

    // 3) Tabrakan: broadphase grid hash + narrowphase.
    // Cache cos/sin + sudut/sumbu kotak sekali per langkah — narrowphase
    // memanggilnya ratusan kali dan alokasi berulang bikin GC tersedak.
    // PENTING: cache HARUS dihapus dulu tiap langkah, kalau tidak sudut
    // kotak tetap di posisi lama dan tumbukan dihitung di tempat yang salah
    // (badan tenggelam / melayang / tembus tanah).
    for (const b of this.bodies) {
      if (b.dead) continue;
      b._cos = Math.cos(b.angle);
      b._sin = Math.sin(b.angle);
      b._corners = null;
      b._axes = null;
      if (b.kind === 'box') {
        b._corners = boxCorners(b);
        b._axes = boxAxes(b);
      }
    }
    const pairs = this.findPairs();
    const manifolds = [];
    for (const [a, b] of pairs) {
      const m = this.collide(a, b);
      if (m) manifolds.push(m);
    }
    this.collisionCount = manifolds.length;

    // 4) Solver impuls sekuensial (kontak + sendi). Iterasi adaptif:
    // tumpukan besar butuh iterasi lebih sedikit supaya tetap 60fps.
    const nBodies = this.bodies.length;
    const ITER = nBodies > 80 ? 4 : nBodies > 40 ? 6 : 9;
    for (let it = 0; it < ITER; it++) {
      for (const m of manifolds) this.solveContact(m, dt, it === 0);
      for (const j of this.joints) this.solveJoint(j, dt);
    }

    // 4b) Koreksi posisi langsung: keluarkan badan dari penetrasi (slop 0,5px).
    // Tanpa ini badan perlahan tenggelam; tanpa warm-start, koreksi kecepatan
    // saja tidak cukup menahan gravitasi. Dilakukan sekali per langkah.
    for (const m of manifolds) {
      const totalInv = m.a.invMass + m.b.invMass;
      if (totalInv === 0) continue;
      const corr = Math.max(0, m.pen - 0.5) * 0.8;
      if (corr <= 0) continue;
      const cx = m.nx * corr;
      const cy = m.ny * corr;
      m.a.x -= cx * (m.a.invMass / totalInv);
      m.a.y -= cy * (m.a.invMass / totalInv);
      m.b.x += cx * (m.b.invMass / totalInv);
      m.b.y += cy * (m.b.invMass / totalInv);
    }

    // 5) Tidur / bangun.
    for (const b of this.bodies) {
      if (b.dead || b.fixed) continue;
      const sp = Math.hypot(b.vx, b.vy);
      const spin = Math.abs(b.angVel);
      if (sp < SLEEP_SPEED && spin < 0.12) {
        b.sleepTimer += dt;
        if (b.sleepTimer > SLEEP_TIME && this.stepCount - b.bornAt > 30) {
          b.sleeping = true;
          b.vx = 0;
          b.vy = 0;
          b.angVel = 0;
        }
      } else {
        b.sleepTimer = 0;
      }
    }

    // 6) Partikel visual.
    for (const p of this.particles) {
      p.life -= dt;
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      p.vy += 500 * dt;
      p.vx *= 0.985;
    }
    this.particles = this.particles.filter((p) => p.life > 0);

    // 7) Bersihkan badan mati.
    if (this.bodies.some((b) => b.dead)) {
      const before = this.bodies.length;
      this.bodies = this.bodies.filter((b) => !b.dead);
      this.removedCount += before - this.bodies.length;
      const alive = new Set(this.bodies);
      this.joints = this.joints.filter((j) => alive.has(j.a) && alive.has(j.b));
    }
  }

  findPairs() {
    // Pasangan yang dihubungkan pin/las tidak bertabrakan: mereka sudah
    // terkunci jadi satu (mis. roda dengan sasis). Kalau tetap diuji,
    // mereka saling menembus tiap langkah — sumber NaN + beban solver.
    const noCollide = new Set();
    for (const j of this.joints) {
      if (j.kind === 'pin' || j.kind === 'weld') {
        noCollide.add(j.a.id < j.b.id ? j.a.id * 100000 + j.b.id : j.b.id * 100000 + j.a.id);
      }
    }
    const grid = new Map();
    // Kunci numerik (bukan string) — jauh lebih cepat di hot loop.
    const key = (cx, cy) => (cx + 32768) * 65536 + (cy + 32768);
    const live = this.bodies.filter((b) => !b.dead);
    for (const b of live) {
      const r = b.kind === 'circle' ? b.r : Math.hypot(b.w, b.h) / 2;
      const x0 = Math.floor((b.x - r) / this.cell);
      const x1 = Math.floor((b.x + r) / this.cell);
      const y0 = Math.floor((b.y - r) / this.cell);
      const y1 = Math.floor((b.y + r) / this.cell);
      for (let cx = x0; cx <= x1; cx++) {
        for (let cy = y0; cy <= y1; cy++) {
          const k = key(cx, cy);
          if (!grid.has(k)) grid.set(k, []);
          grid.get(k).push(b);
        }
      }
    }
    const seen = new Set();
    const pairs = [];
    for (const cell of grid.values()) {
      for (let i = 0; i < cell.length; i++) {
        for (let j = i + 1; j < cell.length; j++) {
          const a = cell[i];
          const b = cell[j];
          if (a.fixed && b.fixed) continue;
          if (a.sleeping && b.sleeping) continue; // keduanya diam: tak bergerak
          const id = a.id < b.id ? a.id * 100000 + b.id : b.id * 100000 + a.id;
          if (seen.has(id)) continue;
          seen.add(id);
          if (noCollide.has(id)) continue;
          pairs.push([a, b]);
        }
      }
    }
    return pairs;
  }

  collide(a, b) {
    if (a.kind === 'circle' && b.kind === 'circle') return this.circleCircle(a, b);
    if (a.kind === 'circle' && b.kind === 'box') return this.circleBox(a, b);
    if (a.kind === 'box' && b.kind === 'circle') {
      const m = this.circleBox(b, a);
      if (m) {
        m.nx = -m.nx;
        m.ny = -m.ny;
        const t = m.a;
        m.a = m.b;
        m.b = t;
      }
      return m;
    }
    return this.boxBox(a, b);
  }

  circleCircle(a, b) {
    const dx = b.x - a.x;
    const dy = b.y - a.y;
    const rr = a.r + b.r;
    const d2 = dx * dx + dy * dy;
    if (d2 >= rr * rr) return null;
    if (d2 === 0) {
      // Konsentris: dorong ke arah sembarang (bukan null) supaya tidak
      // terjebak tumpang tindih selamanya.
      return {
        a, b,
        nx: 1, ny: 0,
        pen: rr,
        contacts: [{ x: a.x + a.r, y: a.y }],
      };
    }
    const d = Math.sqrt(d2);
    return {
      a, b,
      nx: dx / d, ny: dy / d,
      pen: rr - d,
      contacts: [{ x: a.x + (dx / d) * a.r, y: a.y + (dy / d) * a.r }],
    };
  }

  circleBox(c, bx) {
    const closest = closestOnBox(bx, c.x, c.y);
    const dx = c.x - closest.x;
    const dy = c.y - closest.y;
    const d2 = dx * dx + dy * dy;
    if (d2 >= c.r * c.r) return null;
    // Pusat lingkaran hampir tepat di permukaan/kotak (d2 ~ 0): jangan
    // bagi dengan nol — d = 0 memberi normal NaN yang meracuni kecepatan.
    if (d2 < 0.0001) {
      if (pointInBox(c.x, c.y, bx)) {
        // Pusat di dalam kotak: dorong keluar lewat sumbu penetrasi terkecil.
        const axes = boxAxes(bx);
        let best = null;
        let bestPen = Infinity;
        for (const ax of axes) {
          const p = projectCorners(boxCorners(bx), ax);
          const cProj = c.x * ax.x + c.y * ax.y;
          const pen = Math.min(p.hi - cProj, cProj - p.lo) + c.r;
          if (pen < bestPen) { bestPen = pen; best = ax; }
        }
        const sign = (c.x - bx.x) * best.x + (c.y - bx.y) * best.y >= 0 ? 1 : -1;
        return {
          a: c, b: bx,
          nx: best.x * sign, ny: best.y * sign,
          pen: bestPen,
          contacts: [{ x: c.x, y: c.y }],
        };
      }
      // Pusat hampir tepat di permukaan: arah dari pusat kotak ke lingkaran.
      let nx = c.x - bx.x;
      let ny = c.y - bx.y;
      const len = Math.hypot(nx, ny);
      if (len < 0.0001) { nx = 0; ny = -1; } else { nx /= len; ny /= len; }
      return { a: c, b: bx, nx, ny, pen: c.r, contacts: [closest] };
    }
    const d = Math.sqrt(d2);
    return {
      a: c, b: bx,
      nx: dx / d, ny: dy / d,
      pen: c.r - d,
      contacts: [closest],
    };
  }

  boxBox(a, b) {
    const ca = boxCorners(a);
    const cb = boxCorners(b);
    const axes = [...boxAxes(a), ...boxAxes(b)];
    let minOverlap = Infinity;
    let minAxis = null;
    for (const ax of axes) {
      const pa = projectCorners(ca, ax);
      const pb = projectCorners(cb, ax);
      const overlap = Math.min(pa.hi, pb.hi) - Math.max(pa.lo, pb.lo);
      if (overlap <= 0) return null;
      if (overlap < minOverlap) {
        minOverlap = overlap;
        minAxis = ax;
      }
    }
    // Normal mengarah dari a ke b.
    let nx = minAxis.x;
    let ny = minAxis.y;
    if ((b.x - a.x) * nx + (b.y - a.y) * ny < 0) {
      nx = -nx;
      ny = -ny;
    }
    // Titik kontak: sudut yang saling masuk + persilangan sisi.
    const contacts = [];
    for (const p of ca) if (pointInBox(p.x, p.y, b)) contacts.push(p);
    for (const p of cb) if (pointInBox(p.x, p.y, a)) contacts.push(p);
    if (contacts.length === 0) {
      // Benturan sisi-dengan-sisi: pakai titik terdalam tiap badan.
      let da = ca[0];
      let db = cb[0];
      let bestA = -Infinity;
      let bestB = Infinity;
      for (const p of ca) {
        const d = p.x * nx + p.y * ny;
        if (d > bestA) { bestA = d; da = p; }
      }
      for (const p of cb) {
        const d = p.x * nx + p.y * ny;
        if (d < bestB) { bestB = d; db = p; }
      }
      contacts.push({ x: (da.x + db.x) / 2, y: (da.y + db.y) / 2 });
    }
    // Maksimal 2 titik kontak (yang terjauh satu sama lain).
    let pts = contacts.slice(0, 2);
    if (contacts.length > 2) {
      let far = 0;
      let pair = [contacts[0], contacts[1]];
      for (let i = 0; i < contacts.length; i++) {
        for (let j = i + 1; j < contacts.length; j++) {
          const d = Math.hypot(contacts[i].x - contacts[j].x, contacts[i].y - contacts[j].y);
          if (d > far) { far = d; pair = [contacts[i], contacts[j]]; }
        }
      }
      pts = pair;
    }
    // Bangunkan badan yang tidur saat bersentuhan dengan yang bergerak.
    if (a.sleeping && !b.sleeping) this.wake(a);
    if (b.sleeping && !a.sleeping) this.wake(b);
    return { a, b, nx, ny, pen: minOverlap, contacts: pts };
  }

  velocityAt(b, px, py) {
    const rx = px - b.x;
    const ry = py - b.y;
    return { x: b.vx - b.angVel * ry, y: b.vy + b.angVel * rx };
  }

  applyImpulse(b, jx, jy, px, py) {
    if (b.fixed || b.invMass === 0) return;
    b.vx += jx * b.invMass;
    b.vy += jy * b.invMass;
    const rx = px - b.x;
    const ry = py - b.y;
    b.angVel += b.invInertia * (rx * jy - ry * jx);
  }

  solveContact(m, dt, firstPass) {
    const { a, b } = m;
    const restitution = Math.min(a.restitution, b.restitution);
    const friction = Math.sqrt(a.friction * b.friction);
    const slop = 0.5;
    // Baumgarte kecepatan DIMATIKAN (bias 0): target pisah 0,2/dt meluncurkan
    // badan yang diam (target 52 px/detik untuk pen 2,7px) karena solver ini
    // tanpa warm-start. Penetrasi diatasi koreksi posisi langsung (lihat
    // correctPositions) — badan diam tetap diam, tidak melayang/tenggelam.
    const bias = 0;
    for (const c of m.contacts) {
      const va = this.velocityAt(a, c.x, c.y);
      const vb = this.velocityAt(b, c.x, c.y);
      const rvx = vb.x - va.x;
      const rvy = vb.y - va.y;
      const vn = rvx * m.nx + rvy * m.ny;
      const rax = c.x - a.x;
      const ray = c.y - a.y;
      const rbx = c.x - b.x;
      const rby = c.y - b.y;
      const rnA = rax * m.ny - ray * m.nx;
      const rnB = rbx * m.ny - rby * m.nx;
      const kn = a.invMass + b.invMass + a.invInertia * rnA * rnA + b.invInertia * rnB * rnB;
      if (kn === 0) continue;
      // Koreksi posisi (Baumgarte) + pantulan hanya saat benturan cukup keras.
      let target = bias * Math.max(0, m.pen - slop);
      if (firstPass && vn < -REST_BOUNCE) target += -vn * restitution;
      const jn = (target - vn) / kn;
      const jx = m.nx * jn;
      const jy = m.ny * jn;
      this.applyImpulse(a, -jx, -jy, c.x, c.y);
      this.applyImpulse(b, jx, jy, c.x, c.y);
      // Gesekan Coulomb.
      const tx = -m.ny;
      const ty = m.nx;
      const va2 = this.velocityAt(a, c.x, c.y);
      const vb2 = this.velocityAt(b, c.x, c.y);
      const vt = (vb2.x - va2.x) * tx + (vb2.y - va2.y) * ty;
      const rtA = rax * ty - ray * tx;
      const rtB = rbx * ty - rby * tx;
      const kt = a.invMass + b.invMass + a.invInertia * rtA * rtA + b.invInertia * rtB * rtB;
      if (kt === 0) continue;
      let jt = -vt / kt;
      const maxFriction = friction * Math.abs(jn);
      jt = clamp(jt, -maxFriction, maxFriction);
      this.applyImpulse(a, -tx * jt, -ty * jt, c.x, c.y);
      this.applyImpulse(b, tx * jt, ty * jt, c.x, c.y);
    }
  }

  solveJoint(j, dt) {
    const { a, b } = j;
    if (a.dead || b.dead) return;
    const pa = this.anchorWorld(a, j.ax, j.ay);
    const pb = this.anchorWorld(b, j.bx, j.by);
    let dx = pb.x - pa.x;
    let dy = pb.y - pa.y;
    const d = Math.hypot(dx, dy);
    if (j.kind === 'rope' && d <= j.rest) return;
    if (d < 0.0001) return;
    const nx = dx / d;
    const ny = dy / d;
    const err = j.kind === 'pin' || j.kind === 'weld' ? d : d - j.rest;
    const va = this.velocityAt(a, pa.x, pa.y);
    const vb = this.velocityAt(b, pb.x, pb.y);
    const rvn = (vb.x - va.x) * nx + (vb.y - va.y) * ny;
    const rax = pa.x - a.x;
    const ray = pa.y - a.y;
    const rbx = pb.x - b.x;
    const rby = pb.y - b.y;
    const rnA = rax * ny - ray * nx;
    const rnB = rbx * ny - rby * nx;
    const k = a.invMass + b.invMass + a.invInertia * rnA * rnA + b.invInertia * rnB * rnB;
    if (k === 0) return;
    const beta = 0.25 / dt;
    const lambda = (beta * err + rvn) / k;
    const jx = nx * lambda;
    const jy = ny * lambda;
    this.applyImpulse(a, jx, jy, pa.x, pa.y);
    this.applyImpulse(b, -jx, -jy, pb.x, pb.y);
    // Bangunkan hanya kalau koreksinya berarti — kalau tidak, jembatan
    // berpin tidak pernah tidur dan solver kerja sia-sia tiap langkah.
    if (Math.abs(err) > 1.5 || Math.abs(rvn) > 25) {
      if (a.sleeping) this.wake(a);
      if (b.sleeping) this.wake(b);
    }
  }
}
