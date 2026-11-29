// RuntuhLab — renderer kanvas 2D (gaya vektor datar, tema kertas lab terang).
// Menggambar dunia: latar grid titik, badan, sendi, tali, sumur gravitasi,
// partikel ledakan, dan kursor alat. Tanpa aset luar, semua dari kode.
// Optimasi: tiap tampilan badan di-cache sebagai sprite offscreen sekali,
// lalu di-blit (drawImage) tiap frame — rasterisasi path tiap frame sangat
// mahal di software rendering.

export class Renderer {
  constructor(canvas) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d');
    this.flash = 0; // kilat ledakan (0..1)
    this.shake = 0; // guncangan layar (px)
    this._sprites = new Map(); // kunci tampilan badan -> {canvas, w, h, hw, hh}
    this._spriteDpr = 1;
  }

  resize(w, h, dpr) {
    this.canvas.width = Math.round(w * dpr);
    this.canvas.height = Math.round(h * dpr);
    this.canvas.style.width = `${w}px`;
    this.canvas.style.height = `${h}px`;
    this.ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    // Latar dipegang CSS (.stage) — kanvas transparan, tanpa blit fullscreen.
    this._bg = null;
    // Sprite ikut resolusi kanvas — bersihkan saat dpr berubah.
    this._sprites.clear();
    this._dots = null;
    this._spriteDpr = dpr;
  }

  draw(world, view) {
    const ctx = this.ctx;
    const W = world.width;
    const H = world.height;
    ctx.save();
    if (this.shake > 0.5) {
      ctx.translate((Math.random() - 0.5) * this.shake, (Math.random() - 0.5) * this.shake);
      this.shake *= 0.86;
    }

    // (Latar dari CSS .stage — kanvas transparan, tidak ada blit fullscreen.)

    // Sumur gravitasi (teal).
    for (const w of world.wells) {
      const g = ctx.createRadialGradient(w.x, w.y, 4, w.x, w.y, 90);
      g.addColorStop(0, 'rgba(15,118,110,0.45)');
      g.addColorStop(1, 'rgba(15,118,110,0)');
      ctx.fillStyle = g;
      ctx.beginPath();
      ctx.arc(w.x, w.y, 90, 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = '#0f766e';
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.arc(w.x, w.y, 14, 0, Math.PI * 2);
      ctx.stroke();
      ctx.fillStyle = '#99d5cf';
      ctx.beginPath();
      ctx.arc(w.x, w.y, 5, 0, Math.PI * 2);
      ctx.fill();
    }

    // Tali (digambar di bawah badan).
    for (const j of world.joints) {
      if (j.kind !== 'rope') continue;
      const a = world.anchorWorld(j.a, j.ax, j.ay);
      const b = world.anchorWorld(j.b, j.bx, j.by);
      const mx = (a.x + b.x) / 2;
      const my = (a.y + b.y) / 2 + 12;
      ctx.strokeStyle = '#8a6d3b';
      ctx.lineWidth = 2.5;
      ctx.beginPath();
      ctx.moveTo(a.x, a.y);
      ctx.quadraticCurveTo(mx, my, b.x, b.y);
      ctx.stroke();
    }

    // Badan (detail dalam dimatikan saat badan > 50 — hemat rasterisasi).
    const detail = world.bodies.length <= 50;
    for (const b of world.bodies) {
      if (b.dead) continue;
      this.drawBody(ctx, b, detail);
    }

    // Pin / las (titik sendi) — sprite dot di-blit, bukan arc/fill/stroke
    // tiap frame (rasterisasi path per frame mahal di software rendering).
    const dot = this.getDotSprite('weld');
    const dotPin = this.getDotSprite('pin');
    for (const j of world.joints) {
      if (j.kind === 'rope') continue;
      const p = world.anchorWorld(j.a, j.ax, j.ay);
      const s = j.kind === 'weld' ? dot : dotPin;
      ctx.drawImage(s, p.x - 6, p.y - 6, 12, 12);
    }

    // Partikel ledakan.
    for (const p of world.particles) {
      ctx.globalAlpha = Math.max(0, p.life / p.max);
      ctx.fillStyle = p.color;
      ctx.beginPath();
      ctx.arc(p.x, p.y, p.r, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.globalAlpha = 1;

    // Garis angin saat hembusan aktif.
    if (world.wind.ttl > 0) {
      const wx = world.wind.x;
      const wy = world.wind.y;
      const mag = Math.hypot(wx, wy);
      if (mag > 20) {
        ctx.strokeStyle = 'rgba(15,118,110,0.55)';
        ctx.lineWidth = 2;
        const nx = wx / mag;
        const ny = wy / mag;
        ctx.beginPath();
        for (let i = 0; i < 5; i++) {
          const sx = ((i * 260 + Date.now() * 0.35) % (W + 200)) - 100;
          const sy = 60 + i * 130;
          ctx.moveTo(sx, sy);
          ctx.lineTo(sx + nx * 70, sy + ny * 70);
        }
        ctx.stroke();
      }
    }

    // Kilat ledakan (koral).
    if (this.flash > 0.01) {
      ctx.fillStyle = `rgba(255,107,74,${this.flash * 0.35})`;
      ctx.fillRect(-20, -20, W + 40, H + 40);
      this.flash *= 0.82;
    }

    // Seret mouse: garis elastis ke kursor (tinta gelap di kertas terang).
    if (view.dragBody && view.mouse.down) {
      ctx.strokeStyle = 'rgba(46,42,38,0.75)';
      ctx.lineWidth = 2;
      ctx.setLineDash([6, 6]);
      ctx.beginPath();
      ctx.moveTo(view.dragBody.x, view.dragBody.y);
      ctx.lineTo(view.mouse.x, view.mouse.y);
      ctx.stroke();
      ctx.setLineDash([]);
    }

    // Pratinjau alat di kursor.
    if (view.tool && view.tool !== 'tarik' && view.mouse.inside) {
      this.drawToolPreview(ctx, view);
    }

    ctx.restore();
  }

  /** Sprite titik sendi (pin/las): digambar sekali, di-blit tiap frame. */
  getDotSprite(kind) {
    if (!this._dots) this._dots = {};
    if (this._dots[kind]) return this._dots[kind];
    const dpr = this._spriteDpr || 1;
    const off = document.createElement('canvas');
    off.width = Math.round(12 * dpr);
    off.height = Math.round(12 * dpr);
    const c = off.getContext('2d');
    c.setTransform(dpr, 0, 0, dpr, 0, 0);
    c.fillStyle = kind === 'weld' ? '#e3a008' : '#fafafa';
    c.strokeStyle = '#3a2f28';
    c.lineWidth = 1.5;
    c.beginPath();
    c.arc(6, 6, 5, 0, Math.PI * 2);
    c.fill();
    c.stroke();
    this._dots[kind] = off;
    return off;
  }

  /** Sprite badan: digambar sekali ke offscreen, lalu di-blit tiap frame. */
  getSprite(b, detail) {
    const dpr = this._spriteDpr || 1;
    const wreck = b.label === 'bola penghancur';
    const gear = b.shape === 'gear';
    const car = b.shape === 'car';
    const key = `${b.kind}|${b.w}|${b.h}|${b.r}|${b.color}|${b.material}|${detail ? 1 : 0}|${wreck ? 1 : 0}|${b.shape || ''}`;
    let s = this._sprites.get(key);
    if (s) return s;
    const pad = gear ? 16 : car ? 16 : 3; // gigi / roda menjulur di luar badan
    const w = (b.kind === 'circle' ? b.r * 2 : b.w) + pad * 2;
    const h = (b.kind === 'circle' ? b.r * 2 : b.h) + pad * 2;
    const cv = document.createElement('canvas');
    cv.width = Math.max(2, Math.round(w * dpr));
    cv.height = Math.max(2, Math.round(h * dpr));
    const c = cv.getContext('2d');
    c.setTransform(dpr, 0, 0, dpr, 0, 0);
    c.translate(w / 2, h / 2);
    if (b.kind === 'circle') {
      // Gigi roda gigi (visual saja) — digambar dulu, di bawah lingkaran.
      if (gear) {
        c.fillStyle = b.color;
        c.strokeStyle = 'rgba(0,0,0,0.35)';
        c.lineWidth = 2;
        for (const [dx, dy] of [[0, -24], [24, 0], [0, 24], [-24, 0]]) {
          c.beginPath();
          c.rect(dx - 11, dy - 11, 22, 22);
          c.fill();
          c.stroke();
        }
      }
      c.fillStyle = b.color;
      c.strokeStyle = 'rgba(0,0,0,0.35)';
      c.lineWidth = 2;
      c.beginPath();
      c.arc(0, 0, b.r, 0, Math.PI * 2);
      c.fill();
      c.stroke();
      if (detail) {
        // Belahan + titik poros supaya putaran terlihat.
        c.strokeStyle = 'rgba(255,255,255,0.55)';
        c.lineWidth = 2;
        c.beginPath();
        c.moveTo(0, 0);
        c.lineTo(b.r * 0.85, 0);
        c.stroke();
        c.fillStyle = 'rgba(255,255,255,0.75)';
        c.beginPath();
        c.arc(0, 0, 3, 0, Math.PI * 2);
        c.fill();
        if (wreck) {
          c.strokeStyle = 'rgba(0,0,0,0.4)';
          c.lineWidth = 3;
          c.beginPath();
          c.arc(0, 0, b.r - 7, 0, Math.PI * 2);
          c.stroke();
        }
      }
    } else {
      const hw = b.w / 2;
      const hh = b.h / 2;
      c.fillStyle = b.color;
      c.strokeStyle = 'rgba(0,0,0,0.35)';
      c.lineWidth = 2;
      c.beginPath();
      c.roundRect(-hw, -hh, b.w, b.h, Math.min(6, hh));
      c.fill();
      c.stroke();
      if (detail) {
        // Serat kayu / kilau logam.
        if (b.material === 'kayu') {
          c.strokeStyle = 'rgba(0,0,0,0.18)';
          c.lineWidth = 1.5;
          c.beginPath();
          c.moveTo(-hw + 6, 0);
          c.lineTo(hw - 6, 0);
          c.stroke();
        } else if (b.material === 'logam') {
          c.fillStyle = 'rgba(255,255,255,0.16)';
          c.fillRect(-hw + 3, -hh + 3, b.w - 6, Math.max(3, hh - 4));
        }
        // Baut di sudut papan panjang.
        if (b.w > 90 && b.h < 24) {
          c.fillStyle = 'rgba(0,0,0,0.4)';
          c.beginPath();
          c.arc(-hw + 9, 0, 2.5, 0, Math.PI * 2);
          c.arc(hw - 9, 0, 2.5, 0, Math.PI * 2);
          c.fill();
        }
        // Mobil: dua roda visual di bawah badan (fisiknya satu kotak).
        if (b.shape === 'car') {
          c.fillStyle = '#3a2f28';
          c.strokeStyle = 'rgba(0,0,0,0.4)';
          c.lineWidth = 2;
          for (const wx of [-hw + 24, hw - 24]) {
            c.beginPath();
            c.arc(wx, hh + 2, 11, 0, Math.PI * 2);
            c.fill();
            c.stroke();
            c.fillStyle = 'rgba(255,255,255,0.6)';
            c.beginPath();
            c.arc(wx, hh + 2, 3.5, 0, Math.PI * 2);
            c.fill();
            c.fillStyle = '#3a2f28';
          }
        }
      }
    }
    s = { canvas: cv, w, h, hw: w / 2, hh: h / 2 };
    this._sprites.set(key, s);
    return s;
  }

  drawBody(ctx, b, detail = true) {
    const s = this.getSprite(b, detail);
    // Fast-path: badan hampir tidak berputar (|sudut| < 0,01) digambar tanpa
    // rotasi — blit axis-aligned jauh lebih murah di software rendering.
    if (Math.abs(b.angle) < 0.01) {
      if (b.sleeping) ctx.globalAlpha = 0.82;
      ctx.drawImage(s.canvas, b.x - s.hw, b.y - s.hh, s.w, s.h);
      if (b.sleeping) ctx.globalAlpha = 1;
      return;
    }
    ctx.save();
    ctx.translate(b.x, b.y);
    ctx.rotate(b.angle);
    if (b.sleeping) ctx.globalAlpha = 0.82;
    ctx.drawImage(s.canvas, -s.hw, -s.hh, s.w, s.h);
    ctx.restore();
  }

  drawToolPreview(ctx, view) {
    const { mouse, tool } = view;
    const x = mouse.x;
    const y = mouse.y;
    ctx.save();
    ctx.globalAlpha = 0.65;
    ctx.strokeStyle = '#3a2f28';
    ctx.fillStyle = '#c2416b';
    ctx.lineWidth = 2;
    if (tool === 'bola') {
      ctx.beginPath();
      ctx.arc(x, y, 20, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
    } else if (tool === 'kotak') {
      ctx.strokeRect(x - 25, y - 25, 50, 50);
    } else if (tool === 'bentuk') {
      // Pratinjau bentuk majemuk berikutnya (L / T / + / roda gigi).
      const kind = view.shapeKind || 'L';
      ctx.save();
      ctx.translate(x, y);
      if (kind === 'L') {
        ctx.strokeRect(-32, 2, 64, 20);
        ctx.strokeRect(12, -32, 20, 64);
      } else if (kind === 'T') {
        ctx.strokeRect(-42, -28, 84, 20);
        ctx.strokeRect(-10, -18, 20, 64);
      } else if (kind === 'plus') {
        ctx.strokeRect(-42, -10, 84, 20);
        ctx.strokeRect(-10, -42, 20, 84);
      } else { // gear
        ctx.beginPath();
        ctx.arc(0, 0, 22, 0, Math.PI * 2);
        ctx.stroke();
        ctx.strokeRect(-11, -35, 22, 22);
        ctx.strokeRect(13, -11, 22, 22);
        ctx.strokeRect(-11, 13, 22, 22);
        ctx.strokeRect(-35, -11, 22, 22);
      }
      ctx.restore();
    } else if (tool === 'papan') {
      ctx.save();
      ctx.translate(x, y);
      ctx.rotate(-0.3);
      ctx.strokeRect(-45, -7, 90, 14);
      ctx.restore();
    } else if (tool === 'roda') {
      ctx.beginPath();
      ctx.arc(x, y, 24, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
      ctx.beginPath();
      ctx.arc(x, y, 8, 0, Math.PI * 2);
      ctx.stroke();
    } else if (tool === 'bom') {
      ctx.fillStyle = '#3a2f28';
      ctx.beginPath();
      ctx.arc(x, y, 16, 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = '#ff6b4a';
      ctx.beginPath();
      ctx.moveTo(x, y - 16);
      ctx.quadraticCurveTo(x + 8, y - 28, x + 2, y - 32);
      ctx.stroke();
      ctx.fillStyle = '#ff6b4a';
      ctx.beginPath();
      ctx.arc(x + 2, y - 33, 3, 0, Math.PI * 2);
      ctx.fill();
    } else if (tool === 'sumur') {
      ctx.strokeStyle = '#0f766e';
      ctx.beginPath();
      ctx.arc(x, y, 18, 0, Math.PI * 2);
      ctx.stroke();
      ctx.beginPath();
      ctx.arc(x, y, 5, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.restore();
  }
}
