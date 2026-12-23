// Test de bout en bout dans la vraie fenêtre : electron test/electron-smoke.js <fichier.wav> [mtg|rb]
// Injecte le WAV bloc par bloc dans le détecteur de voix, comme le ferait le micro (suivi de silence),
// puis mesure le délai entre la fin de la parole et l'affichage de la carte suggérée.
const { app } = require('electron');
const fs = require('fs');
const args = process.argv.slice(-2);
const game = /^(mtg|rb)$/.test(args[1]) ? args[1] : 'mtg';
const wav = /^(mtg|rb)$/.test(args[1]) ? args[0] : args[1];

app.on('browser-window-created', (e, win) => {
  win.webContents.once('did-finish-load', async () => {
    try {
      const b = fs.readFileSync(wav);
      const pcm = [];
      for (let i = 44; i + 1 < b.length; i += 2) pcm.push(b.readInt16LE(i) / 32768);
      const out = await win.webContents.executeJavaScript(`(async () => {
        await openGame(${JSON.stringify(game)});
        await warmup();
        await new Promise((r) => setTimeout(r, 1500));
        $('#autoChk').checked = false; $('#contChk').checked = false;
        await startListening();
        const pcm = new Float32Array(${JSON.stringify(pcm)});
        const quiet = () => new Float32Array(CHUNK).map(() => (Math.random() - 0.5) * 0.002);
        for (let i = 0; i < 8; i++) onAudio(quiet());
        for (let i = 0; i < pcm.length; i += CHUNK) onAudio(pcm.slice(i, i + CHUNK));
        const t0 = performance.now();
        for (let i = 0; i < 30 && S.listening; i++) onAudio(quiet()); // silence jusqu'à la fin de phrase
        const tEnd = performance.now() - t0 + ${'END_SILENCE * CHUNK / 16'};
        while (!$('#results .sugg') && performance.now() - t0 < 15000) await new Promise((r) => setTimeout(r, 20));
        return { transcript: $('#transcript').textContent, suggestion: $('.sugg-name') && $('.sugg-name').textContent,
          results: [...document.querySelectorAll('#results .res-name')].slice(0, 3).map((e) => e.textContent),
          msAfterSpeech: Math.round(performance.now() - t0 + END_SILENCE * CHUNK / 16) };
      })()`);
      console.log('SMOKE', JSON.stringify(out));
    } catch (err) { console.log('SMOKE ERROR', err.message); }
    app.quit();
  });
});
require('../main.js');
