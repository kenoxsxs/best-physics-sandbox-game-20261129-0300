// RuntuhLab — entri make.fun (Node 22, hanya pustaka standar).
// Menyalin game/ dan screenshots/ dari samping file ini ke /output,
// lalu menulis /output/dossier.json lewat pustaka vendored make.fun.
// Deterministis: dua kali jalan menghasilkan byte yang sama persis.
//
// Di luar grader, MAKEFUN_OUTPUT_DIR menggantikan /output:
//   mkdir -p out && MAKEFUN_OUTPUT_DIR=out node main.ts

import { cpSync, existsSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { lstatSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildDossier, DossierError } from './vendor/makefun-game.ts';

const here = fileURLToPath(new URL('.', import.meta.url));
const outDir = process.env.MAKEFUN_OUTPUT_DIR ?? '/output';

// Batas dari gate scorer (lihat komentar starter): teks dossier dibatasi,
// sisanya hanya menolak entri yang scorer akan tolak juga.
const CAPS = {
  text_max_bytes: 163840,
  screenshots: { max: 4, max_bytes: 262144 },
  game_max_files: 993,
  game_max_bytes: 50331648,
  game_path_max_bytes: 1000,
};

function copyTree(name) {
  const src = join(here, name);
  const dst = join(outDir, name);
  rmSync(dst, { recursive: true, force: true });
  if (existsSync(src)) cpSync(src, dst, { recursive: true });
}

function listShots(dir) {
  try {
    return readdirSync(dir)
      .filter((n) => !n.startsWith('.'))
      .sort();
  } catch {
    return [];
  }
}

// Laporan penolakan dossier: memeriksa ulang pohon dan menyebut setiap
// pelanggaran beserta batasnya, supaya kegagalan bisa dibaca di lokal
// (grader menyembunyikan stdout/stderr dari peserta).
function refusalLines() {
  const lines = [];
  const gameDir = join(outDir, 'game');
  const shotDir = join(outDir, 'screenshots');
  let gameBytes = 0;
  let gameCount = 0;
  const walk = (dir, rel) => {
    let entries;
    try {
      entries = readdirSync(dir, { withFileTypes: true });
    } catch {
      lines.push(`dossier: ${rel} tidak bisa dibaca`);
      return;
    }
    for (const e of entries) {
      const p = rel === '' ? e.name : `${rel}/${e.name}`;
      gameCount++;
      const st = lstatSync(join(dir, e.name));
      if (st.isDirectory()) walk(join(dir, e.name), p);
      else if (st.isFile()) gameBytes += st.size;
      else lines.push(`dossier: game/${p} bukan file biasa`);
      if (Buffer.byteLength(p) > CAPS.game_path_max_bytes) {
        lines.push(`dossier cap: game/${p} jalurnya lebih dari ${CAPS.game_path_max_bytes} byte`);
      }
    }
  };
  if (!existsSync(gameDir)) lines.push('dossier: game/ hilang (direktori file statis, index.html di akarnya)');
  else {
    walk(gameDir, '');
    if (gameCount > CAPS.game_max_files) lines.push(`dossier cap: game/ berisi ${gameCount} entri (maks ${CAPS.game_max_files})`);
    if (gameBytes > CAPS.game_max_bytes) lines.push(`dossier cap: game/ total ${gameBytes} byte (maks ${CAPS.game_max_bytes})`);
    if (!existsSync(join(gameDir, 'index.html'))) lines.push('dossier: game/index.html hilang');
  }
  const shots = listShots(shotDir);
  if (shots.length === 0) lines.push('dossier: screenshots/ kosong (gambar pertama adalah sampul)');
  if (shots.length > CAPS.screenshots.max) lines.push(`dossier cap: screenshots/ berisi ${shots.length} file (maks ${CAPS.screenshots.max})`);
  for (const name of shots) {
    const bytes = lstatSync(join(shotDir, name)).size;
    if (bytes > CAPS.screenshots.max_bytes) {
      lines.push(`dossier cap: screenshots/${name} sebesar ${bytes} byte (maks ${CAPS.screenshots.max_bytes})`);
    }
    if (!/^[A-Za-z0-9_][A-Za-z0-9._-]{0,127}$/.test(name)) {
      lines.push(`dossier: screenshots/${name} namanya tidak valid`);
    }
  }
  return lines;
}

mkdirSync(outDir, { recursive: true });
copyTree('game');
copyTree('screenshots');

try {
  const dossier = buildDossier(outDir, CAPS);
  writeFileSync(join(outDir, 'dossier.json'), dossier);
  const shots = listShots(join(outDir, 'screenshots'));
  console.log(`main.ts: OK — game/ + ${shots.length} screenshot disalin, dossier.json ${dossier.length} byte`);
} catch (err) {
  if (!(err instanceof DossierError)) throw err;
  const found = refusalLines();
  if (found.length === 0) {
    console.error(`main.ts: dossier.json tidak ditulis: ${err.message}`);
  } else {
    console.error(`main.ts: dossier.json tidak ditulis: buildDossier menolak entri (${found.length} alasan):`);
    for (const line of found) console.error(`  ${line}`);
    console.error(`(buildDossier berhenti di yang pertama: ${err.message})`);
  }
  process.exitCode = 1;
}
