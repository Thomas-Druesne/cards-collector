// Mesure Whisper sur des fichiers WAV 16 kHz mono 16 bits : node test/speech.test.js dossier/
const fs = require('fs');
const path = require('path');
const speech = require('../speech');

function readWav(file) {
  const b = fs.readFileSync(file);
  let off = 12;
  while (off < b.length) {
    const id = b.toString('ascii', off, off + 4), size = b.readUInt32LE(off + 4);
    if (id === 'data') {
      const n = size / 2, out = new Float32Array(n);
      for (let i = 0; i < n; i++) out[i] = b.readInt16LE(off + 8 + i * 2) / 32768;
      return out;
    }
    off += 8 + size;
  }
  throw new Error('pas de bloc data : ' + file);
}

(async () => {
  const dir = process.argv[2];
  let t = Date.now();
  await speech.load((p) => process.stdout.write(`\r${p.file} ${p.pct}%   `));
  console.log(`\nModèle ${speech.MODEL} chargé en ${Date.now() - t} ms`);
  for (const f of fs.readdirSync(dir).filter((f) => f.endsWith('.wav'))) {
    t = Date.now();
    const alts = await speech.transcribe(readWav(path.join(dir, f)), process.argv[3]);
    console.log(f.padEnd(14), `${Date.now() - t} ms`.padEnd(9), JSON.stringify(alts));
  }
})();
