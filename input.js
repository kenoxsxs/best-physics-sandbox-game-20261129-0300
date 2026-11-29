// RuntuhLab — masukan mouse + keyboard.
// Alat: spawn (bola/kotak/papan/roda), tarik-lempar, hapus, pin, tali,
// bom, angin, sumur gravitasi, beku. Seret = pegas lunak ke kursor;
// lepas dengan cepat = lemparan (impuls dari kecepatan seret).

import { box, circle, plank, makeShape } from './physics.js';

/** Urutan bentuk majemuk yang dijatuhkan alat Bentuk (siklus per klik). */
export const SHAPES = ['L', 'T', 'plus', 'gear'];
export const SHAPE_LABELS = { L: 'siku L', T: 'bentuk T', plus: 'tanda +', gear: 'roda gigi' };

export const TOOLS = [
  { id: 'tarik', label: 'Tarik', key: 'V', hint: 'Seret badan, lepas cepat untuk melempar' },
  { id: 'bola', label: 'Bola', key: 'B', hint: 'Klik untuk menjatuhkan bola' },
  { id: 'kotak', label: 'Kotak', key: 'K', hint: 'Klik untuk menjatuhkan kotak' },
  { id: 'papan', label: 'Papan', key: 'P', hint: 'Klik untuk menjatuhkan papan' },
  { id: 'roda', label: 'Roda', key: 'R', hint: 'Klik untuk menjatuhkan roda (menggelinding)' },
  { id: 'bentuk', label: 'Bentuk', key: 'U', hint: 'Klik untuk menjatuhkan bentuk tak beraturan (L / T / + / roda gigi, bergantian)' },
  { id: 'pin', label: 'Pin', key: 'N', hint: 'Klik dua badan untuk mengunci (pin)' },
  { id: 'tali', label: 'Tali', key: 'T', hint: 'Klik dua badan untuk mengikat tali' },
  { id: 'bom', label: 'Bom', key: 'X', hint: 'Klik untuk meledakkan' },
  { id: 'angin', label: 'Angin', key: 'A', hint: 'Seret untuk meniupkan angin' },
  { id: 'sumur', label: 'Sumur', key: 'G', hint: 'Klik untuk sumur gravitasi (klik lagi: hapus)' },
  { id: 'beku', label: 'Beku', key: 'F', hint: 'Klik badan untuk membekukan / mencairkan' },
  { id: 'hapus', label: 'Hapus', key: 'H', hint: 'Klik badan atau sendi untuk menghapus' },
];

export class Input {
  constructor(world, view) {
    this.world = world;
    this.view = view; // {tool, material, mouse:{x,y,down,inside}, dragBody, ...}
    this.pinFirst = null; // badan pertama untuk pin/tali
    this.pinFirstLocal = null;
    this.dragPrev = null;
    this.dragVel = { x: 0, y: 0 };
    this.windStart = null;
    this.shapeIndex = 0; // siklus bentuk majemuk (L -> T -> + -> gear)
    this.onMutate = null; // dipanggil sebelum aksi yang mengubah dunia (untuk undo)
    this.view.shapeKind = SHAPES[0];
  }

  setTool(id) {
    this.view.tool = id;
    this.pinFirst = null;
    this.pinFirstLocal = null;
  }

  /** Bentuk majemuk berikutnya dalam siklus (untuk pratinjau + spawn). */
  nextShape() {
    const kind = SHAPES[this.shapeIndex % SHAPES.length];
    this.shapeIndex++;
    this.view.shapeKind = SHAPES[this.shapeIndex % SHAPES.length];
    return kind;
  }

  spawnAt(tool, x, y) {
    const mat = this.view.material;
    const w = this.world;
    if (tool === 'bola') return w.add(circle(x, y, 18 + Math.random() * 12, { material: mat }));
    if (tool === 'kotak') {
      const s = 36 + Math.random() * 26;
      return w.add(box(x, y, s, s, { material: mat }));
    }
    if (tool === 'papan') return w.add(plank(x, y, 90 + Math.random() * 40, { material: mat }));
    if (tool === 'roda') return w.add(circle(x, y, 24, { material: 'karet', color: '#3a2f28' }));
    if (tool === 'bentuk') return makeShape(w, this.nextShape(), x, y, { material: mat });
    return null;
  }

  /** Beri tahu pemilik (main.js) sebelum dunia berubah — untuk undo. */
  mutate() {
    if (this.onMutate) this.onMutate();
  }

  localOf(b, x, y) {
    const c = Math.cos(-b.angle);
    const s = Math.sin(-b.angle);
    const dx = x - b.x;
    const dy = y - b.y;
    return { x: dx * c - dy * s, y: dx * s + dy * c };
  }

  onDown(x, y) {
    const v = this.view;
    const w = this.world;
    v.mouse.down = true;
    v.mouse.x = x;
    v.mouse.y = y;
    const tool = v.tool;

    if (tool === 'tarik') {
      const b = w.bodyAt(x, y);
      if (b) {
        this.mutate();
        v.dragBody = b;
        w.wake(b);
        this.dragPrev = { x, y, t: performance.now() };
        this.dragVel = { x: 0, y: 0 };
      }
      return;
    }
    if (tool === 'bola' || tool === 'kotak' || tool === 'papan' || tool === 'roda' || tool === 'bentuk') {
      this.mutate();
      this.spawnAt(tool, x, y);
      return;
    }
    if (tool === 'bom') {
      this.mutate();
      w.explode(x, y, 180, 1600);
      v.flash = 1;
      v.shake = 14;
      return;
    }
    if (tool === 'angin') {
      this.windStart = { x, y };
      return;
    }
    if (tool === 'sumur') {
      this.mutate();
      const idx = w.wells.findIndex((s) => Math.hypot(s.x - x, s.y - y) < 60);
      if (idx >= 0) w.wells.splice(idx, 1);
      else w.addWell(x, y);
      return;
    }
    if (tool === 'beku') {
      const b = w.bodyAt(x, y);
      if (b) {
        this.mutate();
        b.fixed = !b.fixed;
        if (b.fixed) {
          b.mass = 0;
          b.invMass = 0;
          b.invInertia = 0;
          b.vx = 0;
          b.vy = 0;
          b.angVel = 0;
        } else {
          const mat = b.kind === 'circle'
            ? Math.PI * b.r * b.r * b.density * 0.001
            : b.w * b.h * b.density * 0.001;
          b.mass = mat;
          b.invMass = 1 / mat;
          b.inertia = b.kind === 'circle'
            ? 0.5 * mat * b.r * b.r
            : (mat * (b.w * b.w + b.h * b.h)) / 12;
          b.invInertia = 1 / b.inertia;
          w.wake(b);
        }
      }
      return;
    }
    if (tool === 'hapus') {
      const j = w.jointAt(x, y);
      if (j) {
        this.mutate();
        w.joints = w.joints.filter((jj) => jj !== j);
        return;
      }
      const b = w.bodyAt(x, y);
      if (b) {
        this.mutate();
        w.remove(b);
      }
      return;
    }
    if (tool === 'pin' || tool === 'tali') {
      const b = w.bodyAt(x, y);
      if (!b) return;
      const local = this.localOf(b, x, y);
      if (!this.pinFirst) {
        this.pinFirst = b;
        this.pinFirstLocal = local;
        v.pinPick = { x, y };
        return;
      }
      const a = this.pinFirst;
      const la = this.pinFirstLocal;
      this.mutate();
      if (tool === 'pin') w.pin(a, la.x, la.y, b, local.x, local.y);
      else w.rope(a, la.x, la.y, b, local.x, local.y);
      this.pinFirst = null;
      this.pinFirstLocal = null;
      v.pinPick = null;
    }
  }

  onMove(x, y) {
    const v = this.view;
    v.mouse.x = x;
    v.mouse.y = y;
    if (v.dragBody) {
      const now = performance.now();
      const dt = Math.max(1, now - (this.dragPrev?.t ?? now));
      const nx = (x - (this.dragPrev?.x ?? x)) / (dt / 1000);
      const ny = (y - (this.dragPrev?.y ?? y)) / (dt / 1000);
      // Kecepatan seret dihaluskan (EMA) supaya lemparan stabil.
      this.dragVel.x = this.dragVel.x * 0.7 + nx * 0.3;
      this.dragVel.y = this.dragVel.y * 0.7 + ny * 0.3;
      this.dragPrev = { x, y, t: now };
    }
  }

  onUp(x, y) {
    const v = this.view;
    const w = this.world;
    v.mouse.down = false;
    if (v.tool === 'angin' && this.windStart) {
      const dx = (x - this.windStart.x) * 6;
      const dy = (y - this.windStart.y) * 6;
      if (Math.hypot(dx, dy) > 30) this.mutate();
      w.gust(dx, dy, 0.7);
      this.windStart = null;
      return;
    }
    if (v.dragBody) {
      // Lempar: badan mewarisi kecepatan seret (dibatasi).
      const b = v.dragBody;
      const sp = Math.hypot(this.dragVel.x, this.dragVel.y);
      if (sp > 60) {
        const k = Math.min(1, 1400 / sp);
        b.vx = this.dragVel.x * k;
        b.vy = this.dragVel.y * k;
        b.angVel += (Math.random() - 0.5) * 4;
      }
      v.dragBody = null;
      this.dragPrev = null;
    }
  }

  /** Pegas seret: dipanggil tiap langkah fisika saat ada badan diseret. */
  applyDrag(dt) {
    const v = this.view;
    const b = v.dragBody;
    if (!b || b.dead) return;
    const k = 0.055; // kekakuan pegas
    const damp = 0.86;
    const fx = (v.mouse.x - b.x) * k;
    const fy = (v.mouse.y - b.y) * k;
    b.vx = b.vx * damp + fx * 60 * dt * 8;
    b.vy = b.vy * damp + fy * 60 * dt * 8;
    b.angVel *= 0.9;
  }

  onKey(e) {
    if (e.key === 'Escape') {
      // Batalkan pilihan pin/tali yang belum lengkap.
      this.pinFirst = null;
      this.pinFirstLocal = null;
      this.view.pinPick = null;
      return 'cancel';
    }
    const k = e.key.toLowerCase();
    const found = TOOLS.find((t) => t.key.toLowerCase() === k);
    if (found) {
      this.setTool(found.id);
      return found.id;
    }
    return null;
  }
}
