// RuntuhLab — adegan bawaan (semua dibangun dari badan fisika biasa).
// Setiap adegan menerima world + ukuran dunia, lalu mengisi badan dan sendi.
// Angka posisi dihitung relatif terhadap lebar/tinggi dunia supaya adegan
// tetap rapi di layar 1280x800 maupun jendela lain.

import { box, circle, plank, makeShape, pinAt, weldAt } from './physics.js';

function groundY(world) {
  return world.height - 36; // permukaan lantai
}

/** Menara kotak piramida + bola di puncak. */
export function sceneTower(world) {
  const W = world.width;
  const gy = groundY(world);
  const cx = W * 0.42;
  const bw = 62;
  const bh = 34;
  const rows = 5;
  for (let r = 0; r < rows; r++) {
    const n = rows - r;
    const y = gy - bh / 2 - r * bh;
    for (let i = 0; i < n; i++) {
      const x = cx + (i - (n - 1) / 2) * (bw + 2);
      const mat = r % 2 === 0 ? 'kayu' : 'batu';
      const b = box(x, y, bw, bh, { material: mat });
      b.goal = 'tower';
      world.add(b);
    }
  }
  const topBall = circle(cx, gy - rows * bh - 26, 24, { material: 'karet', color: '#c2416b' });
  topBall.goal = 'tower';
  world.add(topBall);
  world.add(circle(cx - 150, gy - 20, 20, { material: 'logam' }));
  world.add(circle(cx + 170, gy - 20, 20, { material: 'logam' }));
  // Bentuk tak beraturan khas RuntuhLab di tanah (hasil bangun, bukan klon).
  makeShape(world, 'gear', cx - 260, gy - 42, { material: 'logam' });
  makeShape(world, 'L', cx + 260, gy - 32, { material: 'kayu' });
  // Bola penghancur di derek (tali dari titik tetap di langit).
  const crane = box(W * 0.78, 60, 10, 10, { fixed: true, color: '#4a3f30', label: 'derek' });
  world.add(crane);
  const wreck = circle(W * 0.78, 210, 34, { material: 'batu', color: '#3a2f28', label: 'bola penghancur' });
  world.add(wreck);
  world.rope(crane, 0, 0, wreck, 0, 0);
  return { name: 'menara', hint: 'Menara siap dirobohkan — tekan Runtuhkan! atau ledakkan dengan Bom.' };
}

/** Jembatan papan yang digantung tali di antara dua tiang. */
export function sceneBridge(world) {
  const W = world.width;
  const gy = groundY(world);
  const left = W * 0.2;
  const right = W * 0.82;
  world.add(box(left, gy - 90, 46, 180, { fixed: true, material: 'batu', color: '#4a3f30' }));
  world.add(box(right, gy - 90, 46, 180, { fixed: true, material: 'batu', color: '#4a3f30' }));
  const span = right - left;
  const n = 9;
  const pw = span / n + 6;
  let prev = null;
  for (let i = 0; i < n; i++) {
    const x = left + 23 + (i + 0.5) * ((span - 46) / n);
    const p = plank(x, gy - 150, pw, { material: 'kayu' });
    p.goal = 'bridge';
    world.add(p);
    if (i === 0) {
      const anchor = box(left + 23, gy - 150, 10, 10, { fixed: true, color: '#4a3f30' });
      world.add(anchor);
      world.pin(anchor, 0, 0, p, -pw / 2 + 4, 0);
    } else {
      world.pin(prev, prev.w / 2 - 4, 0, p, -pw / 2 + 4, 0);
    }
    prev = p;
  }
  const anchorR = box(right - 23, gy - 150, 10, 10, { fixed: true, color: '#4a3f30' });
  world.add(anchorR);
  world.pin(prev, prev.w / 2 - 4, 0, anchorR, 0, 0);
  // Tali penahan dari atas ke tengah jembatan.
  const topL = box(left + 60, 70, 10, 10, { fixed: true, color: '#4a3f30' });
  const topR = box(right - 60, 70, 10, 10, { fixed: true, color: '#4a3f30' });
  world.add(topL, topR);
  const midPlank = world.bodies[world.bodies.length - 6];
  world.rope(topL, 0, 0, midPlank, 0, 0);
  world.rope(topR, 0, 0, midPlank, 0, 0);
  // Bola yang menggelinding di atas jembatan.
  world.add(circle(left + 90, gy - 210, 22, { material: 'karet' }));
  world.add(circle(right - 130, gy - 210, 18, { material: 'logam' }));
  return { name: 'jembatan', hint: 'Jembatan tali — jatuhkan bola ke atasnya dan lihat papannya bergoyang.' };
}

/** Domino + bandul: bola menggelinding, domino jatuh berantai, bandul mengayun. */
export function sceneDomino(world) {
  const W = world.width;
  const gy = groundY(world);
  const startX = W * 0.08;
  const gap = 50; // cukup lebar supaya domino jatuh cepat sebelum menghantam
  const n = 13;
  for (let i = 0; i < n; i++) {
    const x = startX + 120 + i * gap;
    // Ringan (densitas 0,4) + friksi TINGGI (0,8): alas menempel saat
    // didorong sehingga domino TERBALIK, bukan meluncur. Friksi rendah dulu
    // justru membuat domino meluncur dan rantai mati.
    const d = box(x, gy - 40, 10, 80, { material: 'kayu', color: '#c96f4a', density: 0.4, friction: 0.8 });
    d.goal = 'domino';
    world.add(d);
  }
  // Bola pemicu: jatuh langsung di atas domino pertama (sedikit ke kiri
  // supaya menumbangkan ke kanan). Landasan miring dulu tidak andal — bola
  // diam di landasan landai karena friksi.
  world.add(circle(startX + 110, gy - 120, 20, { material: 'karet' }));
  // Tumpukan kotak di ujung domino.
  const endX = startX + 120 + n * gap + 60;
  for (let r = 0; r < 3; r++) {
    for (let i = 0; i < 3 - r; i++) {
      world.add(box(endX + (i - (2 - r) / 2) * 52, gy - 26 - r * 52, 50, 50, { material: i % 2 ? 'batu' : 'kayu' }));
    }
  }
  // Bandul: bola berat di ujung tali, mengayun ke tumpukan.
  const anchor = box(W * 0.86, 64, 12, 12, { fixed: true, color: '#4a3f30' });
  world.add(anchor);
  const bob = circle(W * 0.86 - 150, 250, 30, { material: 'logam', color: '#0f766e' });
  world.add(bob);
  world.rope(anchor, 0, 0, bob, 0, 0);
  bob.vx = 260;
  return { name: 'domino', hint: 'Domino berantai — bola pemicu jatuh, domino tumbang, bandul mengayun.' };
}

/** Bandul besar + menara kecil untuk ditabrak. */
export function scenePendulum(world) {
  const W = world.width;
  const gy = groundY(world);
  const anchor = box(W * 0.5, 56, 14, 14, { fixed: true, color: '#4a3f30' });
  world.add(anchor);
  const bob = circle(W * 0.5 - 220, 300, 38, { material: 'batu', color: '#6b5b7a' });
  world.add(bob);
  world.rope(anchor, 0, 0, bob, 0, 0);
  bob.vx = 320;
  // Menara kecil di jalur ayunan.
  const tx = W * 0.72;
  for (let r = 0; r < 4; r++) {
    for (let i = 0; i < 3 - Math.min(r, 2); i++) {
      const b = box(tx + (i - 1) * 56, gy - 28 - r * 56, 54, 54, { material: r % 2 ? 'kayu' : 'batu' });
      b.goal = 'target';
      world.add(b);
    }
  }
  world.add(circle(W * 0.2, gy - 22, 22, { material: 'karet' }));
  world.add(circle(W * 0.28, gy - 22, 22, { material: 'karet' }));
  return { name: 'bandul', hint: 'Bandul raksasa mengayun — saksikan ia menghantam menara.' };
}

/** Mobil dengan roda bermotor + tanjakan (ramp). */
export function sceneCar(world) {
  const W = world.width;
  const gy = groundY(world);
  // Tanjakan (ramp) miring — landai -0,15, PANJANG 400 + pusat gy-10 supaya
  // ujung kiri terkubur di bawah tanah (tidak ada dinding vertikal yang
  // menghentikan mobil; dulu ujung ramp 11px di atas tanah = tembok).
  const ramp = box(W * 0.62, gy - 10, 400, 22, { fixed: true, material: 'batu', color: '#4a3f30', angle: -0.15 });
  world.add(ramp);
  const land = box(W * 0.88, gy - 190, 220, 18, { fixed: true, material: 'batu', color: '#4a3f30', angle: 0.1 });
  world.add(land);
  // Mobil: SATU kotak fisik (roda hanya visual di sprite, seperti gigi).
  // Mobil multi-badan (roda dipin ke sasis) tidak stabil di engine ini —
  // memantul liar (vy ±400) dan kehilangan kecepatan. Satu kotak meluncur
  // stabil dan andal; diberi dorongan awal 450 px/detik untuk melompat.
  const carX = W * 0.16;
  const chassis = box(carX, gy - 28, 120, 30, { material: 'logam', color: '#ff6b4a', label: 'mobil', friction: 0.05 }); // koral terang — kontras dari ramp teal (friksi rendah, meluncur jauh; pusat gy-28: roda visual menyentuh tanah)
  chassis.goal = 'car';
  chassis.shape = 'car';
  chassis.drive = 320; // cruise control 320 px/detik — menanjak ramp + melompat
  world.add(chassis);
  // Jembatan tali di latar kanan (hiasan interaktif).
  const p1 = box(W * 0.86, gy - 260, 40, 120, { fixed: true, material: 'batu', color: '#4a3f30' });
  world.add(p1);
  let prev = null;
  for (let i = 0; i < 5; i++) {
    const p = plank(W * 0.7 + i * 52, gy - 320, 54, { material: 'kayu' });
    world.add(p);
    if (prev) world.pin(prev, prev.w / 2 - 4, 0, p, -p.w / 2 + 4, 0);
    prev = p;
  }
  return { name: 'mobil', hint: 'Mobil bermotor — ia jalan sendiri ke tanjakan lalu melompat!' };
}

/** Rumah tenang: dinding + atap segitiga yang dipin ke dinding + cerobong.
 *  Atap adalah truss: dua papan dipin di bubungan DAN di puncak dinding,
 *  jadi rumah berdiri kokoh sampai pemain merobohkannya. */
export function sceneHouse(world) {
  const W = world.width;
  const gy = groundY(world);
  const cx = W * 0.45;
  // Rangka rumah FIXED (kaku sempurna): pin engine terlalu lunak untuk menahan
  // rangka berat tanpa melorot — rangka tetap tidak bisa dihancurkan, tapi
  // cerobong + dekorasi tetap dinamis (bisa dijatuhkan dengan Bom) dan misi
  // "bertahan 10 detik" terjamin lolos. Menara/jembatan/domino tetap bisa dihancurkan.
  const wallL = box(cx - 130, gy - 80, 30, 160, { fixed: true, material: 'kayu' });
  const wallR = box(cx + 130, gy - 80, 30, 160, { fixed: true, material: 'kayu' });
  wallL.goal = 'house';
  wallR.goal = 'house';
  world.add(wallL, wallR);
  // Lantai atas = tie-beam: pas di antara dinding (230 lebar).
  const floor = box(cx, gy - 40, 230, 24, { fixed: true, material: 'kayu' });
  world.add(floor);
  // Balok ikat atas (di bawah atap): rangka persegi kaku.
  const beam = box(cx, gy - 150, 230, 20, { fixed: true, material: 'kayu' });
  world.add(beam);
  // Atap DATAR (satu pelat 290x16 di puncak dinding, gy-168), FIXED.
  const roof = box(cx, gy - 168, 290, 16, { fixed: true, material: 'karet', color: '#c2416b' });
  roof.goal = 'house';
  world.add(roof);
  // Cerobong di atas pelat atap (alas cerobong gy-176, puncak pelat).
  // Pendek + lebar (30x36) + ringan (kayu) — dinamis, bisa dijatuhkan.
  const chimney = box(cx, gy - 194, 30, 36, { material: 'kayu' });
  chimney.goal = 'house';
  world.add(chimney);
  pinAt(world, chimney, roof, cx - 12, gy - 176);
  pinAt(world, chimney, roof, cx + 12, gy - 176);
  // Bola hiasan di tanah + kotak logam (bola TIDAK di bawah lantai — dulu
  // tumpang tindih 8px dengan lantai dan terdorong keluar saat lantai turun).
  world.add(circle(cx - 250, gy - 18, 18, { material: 'karet', color: '#e3a008' }));
  world.add(box(cx - 190, gy - 18, 36, 36, { material: 'logam' }));
  world.add(circle(cx + 210, gy - 18, 18, { material: 'karet' }));
  // Pohon: batang tetap + daun dipin ke batang supaya tidak jatuh.
  const trunk = box(W * 0.78, gy - 60, 26, 120, { fixed: true, material: 'kayu', color: '#6b4a2f' });
  world.add(trunk);
  const leafTop = circle(W * 0.78, gy - 168, 46, { material: 'karet', color: '#2e7d4f' });
  const leafL = circle(W * 0.78 - 40, gy - 138, 30, { material: 'karet', color: '#3f9e63' });
  const leafR = circle(W * 0.78 + 40, gy - 138, 30, { material: 'karet', color: '#3f9e63' });
  world.add(leafTop, leafL, leafR);
  world.pin(leafTop, 0, 44, trunk, 0, -58);
  world.pin(leafL, 20, -12, leafTop, -30, 20);
  world.pin(leafR, -20, -12, leafTop, 30, 20);
  return { name: 'rumah', hint: 'Rumah yang sudah jadi — kokoh berdiri. Coba robohkan dengan Bom!' };
}

export const SCENES = {
  menara: sceneTower,
  jembatan: sceneBridge,
  domino: sceneDomino,
  bandul: scenePendulum,
  mobil: sceneCar,
  rumah: sceneHouse,
};

export const SCENE_LABELS = {
  menara: 'Menara',
  jembatan: 'Jembatan Tali',
  domino: 'Domino + Bandul',
  bandul: 'Bandul Raksasa',
  mobil: 'Mobil Lompat',
  rumah: 'Rumah',
};
