// Version navigateur : la voix passe par la reconnaissance du navigateur (Chrome, Edge, Safari)
// au lieu de Whisper en local. Chargé après app.js, dont il remplace les fonctions du micro.
(() => {
  const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
  window.openMic = () => Promise.resolve(); // pas de demande de micro avant le premier clic
  window.closeMic = () => {};
  window.warmup = () => Promise.resolve();
  if (!SR) {
    $('.mic-zone').hidden = true; $('.mic-zone').style.display = 'none';
    $('#empty span').textContent = 'Tapez le nom d’une carte pour l’ajouter.';
    window.startListening = window.stopListening = () => {};
    return;
  }
  let rec = null;
  const off = () => {
    S.listening = false;
    $('#micBtn').classList.remove('listening');
    $('#transcript').classList.remove('active');
    micState('Micro prêt');
  };
  window.stopListening = () => { if (!S.listening) return; chime(false); off(); if (rec) rec.stop(); };
  window.startListening = () => {
    if (S.listening) return;
    S.listening = true;
    chime(true);
    $('#micBtn').classList.add('listening');
    $('#transcript').classList.add('active');
    micState('J’écoute…');
    rec = new SR();
    rec.lang = $('#optLang').value === 'fr' ? 'fr-FR' : 'en-US';
    rec.interimResults = true;
    rec.maxAlternatives = 5;
    rec.continuous = $('#contChk').checked;
    const mine = rec;
    rec.onresult = (ev) => {
      const r = ev.results[ev.resultIndex], alts = [...new Set([...r].map((a) => a.transcript.trim()).filter(Boolean))];
      if (!alts.length) return;
      if (!r.isFinal) { $('#transcript').innerHTML = `<span class="interim">${esc(alts[0])}</span>`; return; }
      $('#transcript').innerHTML = `${esc(alts[0])}${alts.length > 1 ? `<span class="alts">aussi : ${alts.slice(1).map(esc).join(' · ')}</span>` : ''}`;
      handleUtterance(alts, true).catch((e) => toast('Reconnaissance : ' + e.message, { err: true }));
    };
    rec.onerror = (ev) => {
      if (ev.error === 'no-speech' || ev.error === 'aborted') return;
      toast(ev.error === 'not-allowed' ? 'Accès au micro refusé par le navigateur.' : 'Reconnaissance vocale indisponible dans ce navigateur : tapez le nom de la carte.', { err: true });
    };
    rec.onend = () => { if (rec === mine && S.listening) off(); };
    rec.start();
  };
})();
