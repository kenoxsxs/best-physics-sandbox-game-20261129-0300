// RuntuhLab — antarmuka: toolbar alat, panel adegan + gravitasi,
// slider waktu, pemilih material, statistik, dan overlay bantuan.
// Semua label Bahasa Indonesia, semua elemen dibuat dari DOM biasa.

import { SCENE_LABELS, SCENES } from './scenes.js';
import { TOOLS } from './input.js';

export class UI {
  constructor(root, callbacks) {
    this.cb = callbacks; // {onTool, onScene, onGravity, onTimeScale, onMaterial, onPause, onStep, onClear, onReset, onUndo, onCollapse, onHelp}
    this.root = root;
    this.build();
  }

  el(tag, cls, text) {
    const n = document.createElement(tag);
    if (cls) n.className = cls;
    if (text !== undefined) n.textContent = text;
    return n;
  }

  build() {
    // ---- Bilah atas: judul + alat ----
    const top = this.el('header', 'topbar');
    const brand = this.el('div', 'brand');
    brand.append(this.el('span', 'logo', '◈'));
    const titles = this.el('div', 'titles');
    titles.append(this.el('strong', '', 'RuntuhLab'));
    titles.append(this.el('span', 'subtitle', 'Lab Fisika Pasir'));
    brand.append(titles);
    top.append(brand);

    const tools = this.el('div', 'tools');
    this.toolBtns = {};
    for (const t of TOOLS) {
      const b = this.el('button', 'tool', `${t.label}`);
      b.title = `${t.hint}  [${t.key}]`;
      b.dataset.tool = t.id;
      b.addEventListener('click', () => this.cb.onTool(t.id));
      tools.append(b);
      this.toolBtns[t.id] = b;
    }
    top.append(tools);

    const topActions = this.el('div', 'top-actions');
    const undoBtn = this.el('button', 'btn-ghost', '↩ Urungkan');
    undoBtn.title = 'Kembalikan aksi terakhir (Ctrl+Z)';
    undoBtn.disabled = true;
    undoBtn.addEventListener('click', () => this.cb.onUndo());
    this.undoBtn = undoBtn;
    topActions.append(undoBtn);
    const collapseBtn = this.el('button', 'btn-danger', '💥 Runtuhkan!');
    collapseBtn.title = 'Jatuhkan bola penghancur ke menara';
    collapseBtn.addEventListener('click', () => this.cb.onCollapse());
    topActions.append(collapseBtn);
    const helpBtn = this.el('button', 'btn-ghost', '? Bantuan');
    helpBtn.addEventListener('click', () => this.cb.onHelp());
    topActions.append(helpBtn);
    top.append(topActions);
    this.root.append(top);

    // ---- Panel kiri: adegan, gravitasi, waktu, material ----
    const side = this.el('aside', 'sidebar');
    side.append(this.el('h2', '', 'Adegan'));
    const sceneGrid = this.el('div', 'scene-grid');
    this.sceneBtns = {};
    for (const [id, label] of Object.entries(SCENE_LABELS)) {
      const b = this.el('button', 'scene', label);
      b.addEventListener('click', () => this.cb.onScene(id));
      sceneGrid.append(b);
      this.sceneBtns[id] = b;
    }
    side.append(sceneGrid);

    side.append(this.el('h2', '', 'Gravitasi'));
    const grav = this.el('div', 'grav-grid');
    this.gravBtns = {};
    for (const [id, label] of Object.entries({ bulan: '🌙 Bulan', bumi: '🌍 Bumi', jupiter: '🪐 Jupiter', nol: '🛰️ Nol-G' })) {
      const b = this.el('button', 'grav', label);
      b.addEventListener('click', () => this.cb.onGravity(id));
      grav.append(b);
      this.gravBtns[id] = b;
    }
    side.append(grav);
    const gravVal = this.el('div', 'grav-val', '980 px/detik²');
    this.gravVal = gravVal;
    side.append(gravVal);

    side.append(this.el('h2', '', 'Waktu'));
    const timeRow = this.el('div', 'row');
    const pauseBtn = this.el('button', 'btn', '⏸ Jeda');
    pauseBtn.addEventListener('click', () => this.cb.onPause());
    this.pauseBtn = pauseBtn;
    const stepBtn = this.el('button', 'btn', '⏭ Langkah');
    stepBtn.addEventListener('click', () => this.cb.onStep());
    timeRow.append(pauseBtn, stepBtn);
    side.append(timeRow);
    const scaleLabel = this.el('label', 'slider-label', 'Kecepatan waktu: 1.00×');
    this.scaleLabel = scaleLabel;
    side.append(scaleLabel);
    const scale = this.el('input', 'slider');
    scale.type = 'range';
    scale.min = '0.1';
    scale.max = '2';
    scale.step = '0.05';
    scale.value = '1';
    scale.addEventListener('input', () => this.cb.onTimeScale(parseFloat(scale.value)));
    this.scaleInput = scale;
    side.append(scale);

    side.append(this.el('h2', '', 'Material'));
    const mats = this.el('div', 'mat-grid');
    this.matBtns = {};
    for (const [id, label] of Object.entries({ kayu: '🪵 Kayu', logam: '🔩 Logam', karet: '🎈 Karet', batu: '🪨 Batu' })) {
      const b = this.el('button', 'mat', label);
      b.addEventListener('click', () => this.cb.onMaterial(id));
      mats.append(b);
      this.matBtns[id] = b;
    }
    side.append(mats);
    const matInfo = this.el('div', 'mat-info', 'Kayu — pantulan sedang, gesekan sedang.');
    this.matInfo = matInfo;
    side.append(matInfo);

    const sysRow = this.el('div', 'row');
    const clearBtn = this.el('button', 'btn', '🧹 Bersihkan');
    clearBtn.addEventListener('click', () => this.cb.onClear());
    const resetBtn = this.el('button', 'btn', '↺ Reset Adegan');
    resetBtn.addEventListener('click', () => this.cb.onReset());
    sysRow.append(clearBtn, resetBtn);
    side.append(sysRow);
    this.root.append(side);

    // ---- Bilah bawah: statistik ----
    // (FPS tidak ditampilkan — angka headless/software-rendering bukan ukuran
    // performa sebenarnya; FPS tetap tersedia di window.__lab untuk debug.)
    const stats = this.el('footer', 'stats');
    this.statBodies = this.el('span', 'stat', 'Badan: 0');
    this.statHits = this.el('span', 'stat', 'Tabrakan: 0');
    this.statJoints = this.el('span', 'stat', 'Sendi: 0');
    this.hint = this.el('span', 'stat hint', '');
    stats.append(this.statBodies, this.statHits, this.statJoints, this.hint);
    this.root.append(stats);

    // ---- Banner misi (di atas kanvas) ----
    const stage = document.querySelector('.stage');
    const goal = this.el('div', 'goal-banner');
    this.goalText = this.el('span', 'goal-text', '');
    const bar = this.el('div', 'goal-bar');
    this.goalFill = this.el('div', 'goal-fill');
    bar.append(this.goalFill);
    goal.append(this.goalText, bar);
    stage.append(goal);
    this.goalBanner = goal;

    // ---- Overlay bantuan ----
    const overlay = this.el('div', 'help hidden');
    overlay.innerHTML = `
      <div class="help-card">
        <h2>Cara bermain RuntuhLab</h2>
        <p><b>RuntuhLab</b> adalah kotak pasir fisika: bangun, lempar, dan robohkan apa saja.</p>
        <ul>
          <li><b>Tarik (V):</b> seret badan dengan mouse, lepas cepat untuk melempar.</li>
          <li><b>Bola / Kotak / Papan / Roda:</b> klik di kanvas untuk menjatuhkan benda.</li>
          <li><b>Bentuk (U):</b> jatuhkan bentuk tak beraturan — siku L, T, tanda +, roda gigi (bergantian tiap klik).</li>
          <li><b>Pin (N):</b> klik dua badan untuk mengunci jadi satu.</li>
          <li><b>Tali (T):</b> klik dua badan untuk mengikatnya dengan tali.</li>
          <li><b>Bom (X):</b> klik untuk meledakkan area itu.</li>
          <li><b>Angin (A):</b> seret untuk meniupkan angin ke arah seretan.</li>
          <li><b>Sumur (G):</b> klik untuk menaruh sumur gravitasi (klik lagi: hapus).</li>
          <li><b>Beku (F):</b> klik badan untuk membekukan / mencairkan.</li>
          <li><b>Hapus (H):</b> klik badan atau sendi untuk menghapus.</li>
          <li><b>Urungkan (Ctrl+Z):</b> kembalikan aksi terakhir (spawn, bom, hapus, seret). <b>Reset Adegan</b> memuat ulang adegan dari awal.</li>
        </ul>
        <p><b>Runtuhkan!</b> menjatuhkan bola penghancur. <b>Spasi</b> = jeda, <b>.</b> = satu langkah.</p>
        <button class="btn" id="help-close">Tutup</button>
      </div>`;
    overlay.querySelector('#help-close').addEventListener('click', () => this.cb.onHelp());
    overlay.addEventListener('click', (e) => {
      if (e.target === overlay) this.cb.onHelp();
    });
    this.root.append(overlay);
    this.helpOverlay = overlay;
  }

  setTool(id) {
    for (const [k, b] of Object.entries(this.toolBtns)) b.classList.toggle('active', k === id);
  }

  setScene(id) {
    for (const [k, b] of Object.entries(this.sceneBtns)) b.classList.toggle('active', k === id);
  }

  setGravity(id, value) {
    for (const [k, b] of Object.entries(this.gravBtns)) b.classList.toggle('active', k === id);
    this.gravVal.textContent = `${value} px/detik²`;
  }

  setMaterial(id, info) {
    for (const [k, b] of Object.entries(this.matBtns)) b.classList.toggle('active', k === id);
    this.matInfo.textContent = info;
  }

  setPaused(paused) {
    this.pauseBtn.textContent = paused ? '▶ Lanjut' : '⏸ Jeda';
  }

  setUndoEnabled(enabled) {
    this.undoBtn.disabled = !enabled;
  }

  setTimeScale(v) {
    this.scaleLabel.textContent = `Kecepatan waktu: ${v.toFixed(2)}×`;
  }

  setStats({ bodies, hits, joints, hint }) {
    this.statBodies.textContent = `Badan: ${bodies}`;
    this.statHits.textContent = `Tabrakan: ${hits}`;
    this.statJoints.textContent = `Sendi: ${joints}`;
    if (hint !== undefined) this.hint.textContent = hint;
  }

  /** Banner misi: teks + progres 0..1 + status ('active' | 'done' | 'failed'). */
  setGoal(text, progress, state) {
    this.goalText.textContent = text;
    this.goalFill.style.width = `${Math.round(Math.max(0, Math.min(1, progress)) * 100)}%`;
    this.goalBanner.classList.toggle('done', state === 'done');
    this.goalBanner.classList.toggle('failed', state === 'failed');
  }

  toggleHelp() {
    this.helpOverlay.classList.toggle('hidden');
  }
}

export const MATERIAL_INFO = {
  kayu: 'Kayu — pantulan sedang, gesekan sedang.',
  logam: 'Logam — berat, pantulan kecil, licin.',
  karet: 'Karet — sangat memantul, gesekan kuat.',
  batu: 'Batu — sangat berat, hampir tidak memantul.',
};
