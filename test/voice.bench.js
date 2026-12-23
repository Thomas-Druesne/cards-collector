// Banc d'essai vocal : node test/voice.bench.js <dossier de .wav + names.txt>
// names.txt : noms attendus séparés par « | », dans l'ordre des fichiers (01.wav, 02.wav…).
// Nécessite l'app (ou `node server.js`) sur le port 5177 pour l'index des cartes.
const fs = require('fs');
const path = require('path');
const speech = require('../speech');
const M = require('../public/match.js');

const ALIAS = { foudre: 'lightning bolt', contresort: 'counterspell' };
function readWav(file) {
  const b = fs.readFileSync(file);
  for (let off = 12; off < b.length;) {
    const id = b.toString('ascii', off, off + 4), size = b.readUInt32LE(off + 4);
    if (id === 'data') { const out = new Float32Array(size / 2); for (let i = 0; i < out.length; i++) out[i] = b.readInt16LE(off + 8 + i * 2) / 32768; return out; }
    off += 8 + size;
  }
}

(async () => {
  const dir = process.argv[2];
  const names = fs.readFileSync(path.join(dir, 'names.txt'), 'utf8').trim().split('|');
  const idx = {};
  for (const g of ['mtg', 'rb']) idx[g] = M.buildIndex((await (await fetch(`http://127.0.0.1:5177/api/${g}/index`)).json()).names);
  let t = Date.now();
  await speech.load();
  console.log(`modèle ${speech.MODEL} chargé en ${Date.now() - t} ms`);
  await speech.transcribe(readWav(path.join(dir, '01.wav'))); // préchauffe
  let ok = 0, n = 0, total = 0;
  const files = fs.readdirSync(dir).filter((f) => f.endsWith('.wav')).sort();
  for (const [i, f] of files.entries()) {
    const want = M.norm(ALIAS[M.norm(names[i])] || names[i]);
    if (/\d/.test(want)) continue; // « extension + numéro » : autre chemin
    t = Date.now();
    const game = i >= 14 && i <= 18 ? 'rb' : 'mtg';
    const alts = await speech.transcribe(readWav(path.join(dir, f)), game);
    const ms = Date.now() - t; total += ms; n++;
    const hits = M.search(idx[game], alts, 3);
    const top = hits[0] ? M.norm(hits[0].entry[1]) : '';
    const good = top === want || top.startsWith(want);
    ok += good;
    console.log(`${good ? 'OK ' : 'NON'} ${String(ms).padStart(5)} ms  ${names[i].padEnd(30)} ${JSON.stringify(alts)} → ${hits[0] ? hits[0].entry[1] : '-'}`);
  }
  console.log(`\n${ok}/${n} bons en premier · ${Math.round(total / n)} ms en moyenne`);
})();
