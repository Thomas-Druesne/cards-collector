// Card Collector — interface
const $ = (s, el = document) => el.querySelector(s);
const $$ = (s, el = document) => [...el.querySelectorAll(s)];
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const store = {
  get(k, d) { try { const v = localStorage.getItem(k); return v === null ? d : JSON.parse(v); } catch { return d; } },
  set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch {} },
};
const api = async (url, opts = {}) => {
  const res = await fetch(url, { ...opts, headers: { 'Content-Type': 'application/json' }, body: opts.body && JSON.stringify(opts.body) });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || res.statusText);
  return data;
};

const GAME = {
  mtg: { logo: 'assets/magic-logo.png', sub: 'Collection personnelle', cardLang: 'fr', bar: { bg: '#0e1316', fg: '#eef0f1' },
    langs: { en: 'Anglais', fr: 'Français', de: 'Allemand', it: 'Italien', es: 'Espagnol', ja: 'Japonais' },
    chips: ['W', 'U', 'B', 'R', 'G', 'C'].map((k) => ({ k, img: `assets/mana-${k}.svg`, t: { W: 'Blanc', U: 'Bleu', B: 'Noir', R: 'Rouge', G: 'Vert', C: 'Incolore' }[k] })) },
  rb: { logo: 'assets/riftbound-logo.png', sub: 'League of Legends TCG', cardLang: 'en', bar: { bg: '#08131d', fg: '#d4a84b' },
    langs: { en: 'Anglais', fr: 'Français', zh: 'Chinois' },
    chips: ['Fury', 'Calm', 'Mind', 'Body', 'Chaos', 'Order'].map((k) => ({ k, img: `assets/domain-${k.toLowerCase()}.png`, t: k })) },
};
const HOME_BAR = { bg: '#0a0d10', fg: '#d9d4c7' };
const setBar = (b) => window.desktop && window.desktop.setTheme(b);

const S = { game: null, index: null, raw: null, col: [], frByOid: {}, undo: [], listening: false, syncTimer: null, chips: new Set() };

/* ================= NAVIGATION ================= */
function transition(fn) {
  if (document.startViewTransition) document.startViewTransition(fn); else fn();
}
function goHome() {
  stopListening();
  closeMic();
  setBar(HOME_BAR);
  transition(() => { document.body.dataset.view = 'home'; delete document.body.dataset.theme; });
  loadHomeArt();
}
async function openGame(game) {
  S.game = game;
  openMic().catch(() => {}); // prêt avant le premier clic
  const g = GAME[game];
  S.chips.clear();
  setBar(g.bar);
  transition(() => {
    document.body.dataset.view = 'game';
    document.body.dataset.theme = game;
    $('#brandLogo').src = g.logo;
    $('#gameSub').textContent = g.sub;
    $('#results').innerHTML = '';
    $('#grid').innerHTML = '';
    $('#hero').classList.remove('ok');
    ['#nameInput', '#setInput', '#numInput', '#filterInput'].forEach((s) => ($(s).value = ''));
    $('#optLang').innerHTML = Object.entries(g.langs).map(([k, v]) => `<option value="${k}">${v}</option>`).join('');
    $('#optLang').value = store.get('cardLang-' + game, g.cardLang);
    $('#optCond').value = store.get('cond-' + game, 'NM');
    $('#optFoil').checked = false; $('#optFoil').disabled = false;
    $('#chips').innerHTML = g.chips.map((c) => `<button class="chip" data-k="${c.k}" title="${c.t}"><img src="${c.img}" alt="${c.t}"></button>`).join('');
    $('#transcript').innerHTML = '';
  });
  S.col = [];
  S.index = null;
  await Promise.all([loadCollection(), loadIndex()]);
  setHero();
  startSync(true);
}
// illustration d'une carte en bandeau (art Scryfall pour Magic, haut de la carte pour Riftbound)
const artOf = (c) => (c && c.img ? (c.img.includes('/normal/') ? c.img.replace('/normal/', '/art_crop/') : c.img) : '');
function showArt(el, url) {
  if (!url) return;
  const im = new Image();
  im.onload = () => { el.style.backgroundImage = `url("${url}")`; el.classList.add('ok'); };
  im.src = url;
}
async function setHero() {
  const pool = S.col.filter((e) => ['rare', 'mythic', 'Rare', 'Epic', 'Showcase'].includes(e.card.r));
  const pick = (pool.length ? pool : S.col)[Math.floor(Math.random() * (pool.length || S.col.length))];
  const card = pick ? pick.card : await api(`/api/${S.game}/random`).catch(() => null);
  showArt($('#hero'), artOf(card));
}
// une légende différente à chaque lancement : on mémorise les dernières montrées pour ne jamais les répéter
const ART_KEEP = { mtg: 200, rb: 25 };
let homeArtDone = false;
function pickHomeArt(g, el) {
  let seen = [];
  try { seen = JSON.parse(localStorage.getItem('homeArt-' + g)) || []; } catch {}
  api(`/api/${g}/legend?not=${encodeURIComponent(seen.join('|'))}`).then((c) => {
    if (!c) return;
    showArt($(el), artOf(c));
    try { localStorage.setItem('homeArt-' + g, JSON.stringify([c.key, ...seen.filter((k) => k !== c.key)].slice(0, ART_KEEP[g]))); } catch {}
  }).catch(() => {});
}
async function loadHomeArt() {
  if (!homeArtDone) for (const [g, el] of [['mtg', '#artMtg'], ['rb', '#artRb']]) pickHomeArt(g, el);
  homeArtDone = true;
}
$$('.square').forEach((p) => p.addEventListener('click', () => openGame(p.dataset.go)));
$('#back').addEventListener('click', goHome);
loadHomeArt();
setBar(HOME_BAR);

// effet d'onde sur les boutons
document.addEventListener('pointerdown', (e) => {
  const b = e.target.closest('.btn');
  if (!b) return;
  const r = b.getBoundingClientRect();
  b.style.setProperty('--x', e.clientX - r.left + 'px');
  b.style.setProperty('--y', e.clientY - r.top + 'px');
  b.classList.add('ripple');
  requestAnimationFrame(() => requestAnimationFrame(() => b.classList.remove('ripple')));
});

/* ================= DONNÉES ================= */
async function loadIndex() {
  const game = S.game;
  const raw = await api(`/api/${game}/index`);
  if (game !== S.game) return;
  S.raw = raw;
  S.frByOid = Object.fromEntries(raw.names.filter((n) => n[2]).map((n) => [n[0], n[2]]));
  S.index = raw.names.length ? Matcher.buildIndex(raw.names) : null;
  $('#setInput').innerHTML = '<option value="">Choisir…</option>' + raw.pick.map(([v, l]) => `<option value="${esc(v)}">${esc(l)}</option>`).join('');
}
async function loadCollection() {
  const game = S.game;
  const col = await api(`/api/${game}/collection`);
  if (game !== S.game) return;
  S.col = col;
  renderGrid(true);
}
const imgOf = (c, size = 'normal') => (c && c.img ? (S.game === 'mtg' && size === 'small' ? c.img.replace('/normal/', '/small/') : c.img) : '');
const frName = (c) => (S.game === 'mtg' && c ? S.frByOid[c.oid] || '' : '');

/* ================= SYNCHRO ================= */
async function startSync(auto, full) {
  const game = S.game;
  try {
    const st = await api(`/api/${game}/sync?${auto ? 'auto=1' : full ? 'full=1' : ''}`, { method: 'POST' });
    showSync(st);
    clearInterval(S.syncTimer);
    if (st.running || !auto) {
      const wasEmpty = !st.count;
      S.syncTimer = setInterval(async () => {
        const s = await api(`/api/${game}/status`).catch(() => null);
        if (!s || game !== S.game) return clearInterval(S.syncTimer);
        showSync(s);
        if (!s.running) {
          clearInterval(S.syncTimer);
          if (s.error) toast('Mise à jour impossible : ' + s.error, { err: true });
          else {
            toast(s.added && !wasEmpty ? `Base à jour — ${s.added} nouvelle(s) carte(s)` : `Base à jour — ${s.count.toLocaleString('fr')} cartes`);
            await Promise.all([loadIndex(), loadCollection()]);
          }
        }
      }, 700);
    }
  } catch (e) { toast('Serveur injoignable : ' + e.message, { err: true }); }
}
function showSync(s) {
  const btn = $('#syncBtn');
  btn.classList.toggle('running', !!s.running);
  $('.prog', btn).style.strokeDashoffset = 94.25 * (1 - (s.running ? (s.pct || 0) / 100 : 0));
  $('.sync-label', btn).textContent = s.running ? `${s.pct || 0}%` : 'Forcer la mise à jour des cartes';
  btn.title = s.running ? s.step : `Dernière mise à jour : ${s.last ? new Date(s.last).toLocaleString('fr') : 'jamais'} — ${s.count.toLocaleString('fr')} cartes en base`;
  const line = $('#syncLine');
  line.classList.toggle('on', !!s.running);
  line.style.transform = `scaleX(${s.running ? (s.pct || 0) / 100 : 1})`;
  if (s.running) $('#gameSub').textContent = s.step;
  else $('#gameSub').textContent = GAME[S.game].sub + (s.last ? ' · à jour du ' + new Date(s.last).toLocaleDateString('fr') : '');
}
// la mise à jour normale se fait seule au lancement ; le bouton force une reconstruction complète
$('#syncBtn').addEventListener('click', () => {
  if ($('#syncBtn').classList.contains('running')) return;
  startSync(false, true);
});

/* ================= RECONNAISSANCE VOCALE (locale, Whisper) ================= */
// Le micro est écouté ici ; chaque phrase détectée (fin = silence) est envoyée au
// processus de l'app qui la transcrit en local, en français ET en anglais.
$('#contChk').checked = store.get('cont', false);
$('#autoChk').checked = store.get('auto', false);
$('#contChk').addEventListener('change', (e) => store.set('cont', e.target.checked));
$('#autoChk').addEventListener('change', (e) => store.set('auto', e.target.checked));
$('#optLang').addEventListener('change', (e) => store.set('cardLang-' + S.game, e.target.value));
$('#optCond').addEventListener('change', (e) => store.set('cond-' + S.game, e.target.value));

const micState = (t) => ($('#micState').textContent = t);
const MIC = { stream: null, ctx: null, node: null, opening: null, chunks: [], pre: [], speaking: false, silence: 0, noise: 0.004, queue: Promise.resolve(), busy: 0 };
const SR_RATE = 16000, CHUNK = 1024; // 64 ms par bloc
const END_SILENCE = 9;  // ~0,58 s de silence = fin de phrase
const SILENCE_STOP = 10000; // coupe le micro après 10 s sans son
const PRE_ROLL = 6;     // ~0,38 s gardées avant le début de la voix (attaque des mots)
const GATE = 6;         // ~0,38 s après le clic : le bip d'ouverture et le clic de souris ne déclenchent pas l'écoute
const ONSET = 2;        // voix = au moins 2 blocs forts d'affilée (~0,13 s) : un claquement isolé ne compte pas
const MIN_VOICED = 3;   // une « phrase » avec moins de ~0,2 s de voix est du bruit : ignorée, l'écoute continue

let modelReady = null;
function warmup() {
  if (!window.desktop) return Promise.reject(new Error('Lancez Card Collector via son raccourci (application de bureau).'));
  if (!modelReady) {
    window.desktop.onProgress((p) => micState(`Modèle vocal ${p.pct}%`));
    modelReady = window.desktop.warmup().then(() => micState(S.listening ? 'J’écoute…' : 'Micro prêt'))
      .catch((e) => { modelReady = null; throw e; });
  }
  return modelReady;
}

// petit signal sonore à l'ouverture (deux notes montantes) et à la fermeture (descendantes) du micro
let chimeCtx;
function chime(open) {
  try {
    chimeCtx = chimeCtx || new AudioContext();
    const t0 = chimeCtx.currentTime + 0.01, rb = document.body.dataset.theme === 'rb';
    const notes = open ? [660, 990] : [880, 587];
    notes.forEach((f, i) => {
      const o = chimeCtx.createOscillator(), g = chimeCtx.createGain(), t = t0 + i * 0.09;
      o.type = rb ? 'triangle' : 'sine';
      o.frequency.value = f;
      g.gain.setValueAtTime(0, t);
      g.gain.linearRampToValueAtTime(0.16, t + 0.012);
      g.gain.exponentialRampToValueAtTime(0.0001, t + 0.28);
      o.connect(g).connect(chimeCtx.destination);
      o.start(t); o.stop(t + 0.3);
    });
  } catch {}
}
// Le micro reste ouvert tant qu'on est dans une collection (fermé au retour à l'accueil) :
// cliquer sur le bouton démarre l'écoute instantanément, sans attendre Windows, et les
// premières syllabes ne sont plus coupées grâce au tampon d'avant-parole.
function openMic() {
  if (MIC.ctx || MIC.opening) return MIC.opening || Promise.resolve();
  MIC.opening = (async () => {
    // pas de réduction de bruit du navigateur : elle abîme les consonnes, Whisper gère bien le bruit
    const stream = await navigator.mediaDevices.getUserMedia({ audio: { channelCount: 1, echoCancellation: true, noiseSuppression: false, autoGainControl: true } });
    const ctx = new AudioContext({ sampleRate: SR_RATE });
    const node = ctx.createScriptProcessor(CHUNK, 1, 1);
    node.onaudioprocess = (ev) => onAudio(new Float32Array(ev.inputBuffer.getChannelData(0)));
    // passe-haut 90 Hz : coupe ronflement, ventilateur et coups sur le bureau, sous la voix
    const hp = ctx.createBiquadFilter();
    hp.type = 'highpass'; hp.frequency.value = 90;
    ctx.createMediaStreamSource(stream).connect(hp).connect(node);
    node.connect(ctx.destination);
    Object.assign(MIC, { stream, ctx, node });
  })().finally(() => { MIC.opening = null; });
  return MIC.opening;
}
function closeMic() {
  if (MIC.node) { MIC.node.onaudioprocess = null; MIC.node.disconnect(); }
  if (MIC.ctx) MIC.ctx.close();
  if (MIC.stream) MIC.stream.getTracks().forEach((t) => t.stop());
  Object.assign(MIC, { stream: null, ctx: null, node: null, pre: [], chunks: [], speaking: false });
}

async function startListening() {
  if (S.listening) return;
  S.listening = true;
  // pre vidé : rien d'avant le clic n'est envoyé à la reconnaissance
  Object.assign(MIC, { chunks: [], pre: [], speaking: false, silence: 0, gate: GATE, run: 0, voiced: 0, started: performance.now(), lastSound: performance.now() });
  chime(true);
  $('#micBtn').classList.add('listening');
  $('#transcript').classList.add('active');
  micState('J’écoute…');
  warmup().catch((e) => toast('Reconnaissance vocale : ' + e.message, { err: true }));
  try { await openMic(); } catch (e) {
    stopListening();
    toast(e.name === 'NotAllowedError' ? 'Accès au micro refusé par Windows (Paramètres › Confidentialité › Microphone).' : 'Micro : ' + e.message, { err: true });
  }
}

function onAudio(buf) {
  let sum = 0;
  for (let i = 0; i < buf.length; i++) sum += buf[i] * buf[i];
  const rms = Math.sqrt(sum / buf.length);
  const loud = rms > Math.max(0.012, MIC.noise * 3.2);
  const gated = S.listening && MIC.gate > 0 && MIC.gate--; // bip du clic en cours
  if (!MIC.speaking) {
    if (!gated) MIC.noise = MIC.noise * 0.95 + rms * 0.05; // bruit de fond adaptatif, appris même hors écoute
    MIC.pre.push(buf);
    if (MIC.pre.length > PRE_ROLL) MIC.pre.shift();
  }
  if (!S.listening) return;
  // 10 s sans aucun son : le micro se coupe tout seul (aussi en écoute continue)
  if (loud) MIC.lastSound = performance.now();
  else if (!MIC.speaking && performance.now() - MIC.lastSound > SILENCE_STOP) { stopListening(); micState('Micro coupé (10 s de silence)'); return; }
  $('#micLevel').style.setProperty('--lv', 1 + Math.min(0.45, rms * 6));
  if (!MIC.speaking) {
    MIC.run = loud && !gated ? MIC.run + 1 : 0;
    if (MIC.run >= ONSET) { MIC.speaking = true; MIC.chunks = [...MIC.pre]; MIC.silence = 0; MIC.voiced = MIC.run; micState('Je vous entends…'); }
    return;
  }
  MIC.chunks.push(buf);
  if (loud) MIC.voiced++;
  MIC.silence = loud ? 0 : MIC.silence + 1;
  if (MIC.silence >= END_SILENCE || MIC.chunks.length * CHUNK / SR_RATE > 9) {
    // fausse alerte (toux, objet posé…) : on l'oublie et on continue d'écouter
    if (MIC.voiced < MIN_VOICED) { Object.assign(MIC, { chunks: [], pre: [], speaking: false, run: 0 }); micState('J’écoute…'); return; }
    flushPhrase(MIC.silence - 2); // on retire l'essentiel du silence final
    if (!$('#contChk').checked) stopListening();
  }
}
// envoie la phrase en cours à la reconnaissance
function flushPhrase(trim = 0) {
  const chunks = MIC.chunks.slice(0, MIC.chunks.length - Math.max(0, trim));
  MIC.chunks = []; MIC.speaking = false; MIC.pre = []; MIC.started = performance.now();
  if (chunks.length * CHUNK / SR_RATE > 0.35) recognise(concat(chunks));
}
const concat = (list) => {
  const out = new Float32Array(list.reduce((n, b) => n + b.length, 0));
  let o = 0;
  for (const b of list) { out.set(b, o); o += b.length; }
  return out;
};

function recognise(audio) {
  MIC.busy++;
  $('#micBtn').classList.add('busy');
  micState('Reconnaissance…');
  $('#transcript').innerHTML = '<span class="interim">Analyse de la phrase…</span>';
  MIC.queue = MIC.queue.then(async () => {
    try {
      await warmup();
      const alts = await window.desktop.transcribe(audio, S.game);
      if (!alts.length) { $('#transcript').innerHTML = '<span class="interim">Rien compris, répétez ?</span>'; return; }
      $('#transcript').innerHTML = `${esc(alts[0])}${alts.length > 1 ? `<span class="alts">aussi : ${alts.slice(1).map(esc).join(' · ')}</span>` : ''}`;
      await handleUtterance(alts, true);
    } catch (e) { toast('Reconnaissance : ' + e.message, { err: true }); }
    finally {
      if (--MIC.busy === 0) $('#micBtn').classList.remove('busy');
      micState(S.listening ? 'J’écoute…' : 'Micro prêt');
    }
  });
}

function stopListening() {
  if (S.listening) chime(false);
  // clic pendant qu'on parle : on reconnaît tout de suite ce qui a été dit, sans attendre le silence
  if (S.listening && MIC.speaking && MIC.voiced >= MIN_VOICED) flushPhrase();
  MIC.chunks = [];
  S.listening = false;
  MIC.speaking = false;
  $('#micBtn').classList.remove('listening');
  $('#transcript').classList.remove('active');
  $('#micLevel').style.setProperty('--lv', 1);
  if (!MIC.busy) micState('Micro prêt');
}
$('#micBtn').addEventListener('click', () => (S.listening ? stopListening() : startListening()));
// le modèle se charge en arrière-plan dès l'ouverture : la 1re phrase est reconnue sans attente
setTimeout(() => warmup().catch(() => {}), 1500);

/* ================= RECHERCHE ================= */
async function handleUtterance(alts, fromVoice) {
  if (!S.index) return toast('Base de cartes pas encore chargée — patientez pendant la mise à jour.', { err: true });
  const first = Matcher.norm(alts[0]);
  if (fromVoice && /^(annule|annuler|undo|retire|enleve)/.test(first)) return undoLast();
  if (fromVoice && /^(stop|arrete)/.test(first)) { $('#contChk').checked = false; return stopListening(); }

  // 1) « extension + numéro »
  for (const a of alts) {
    const p = Matcher.parseSetNumber(a);
    if (!p) continue;
    const m = Matcher.matchSet(S.raw.sets, p.setText);
    if (!m) continue;
    const list = await api(`/api/${S.game}/lookup?set=${encodeURIComponent(m.set[0])}&num=${encodeURIComponent(p.num)}`);
    if (list.length) {
      // un vrai nom de carte qui contient un nombre l'emporte s'il colle mieux
      const byName = Matcher.search(S.index, alts, 1)[0];
      if (!byName || byName.score < 0.95) return showPrintResults(list, `${m.set[1]} · n° ${p.num}`, fromVoice);
    }
  }
  // 2) nom de carte FR / EN
  const res = Matcher.search(S.index, alts, 8);
  showNameResults(res, fromVoice);
}

function showNameResults(res, fromVoice) {
  const box = $('#results');
  if (!res.length) { box.innerHTML = '<div class="no-res">Aucune carte trouvée. Réessayez, changez la langue FR/EN, ou tapez le nom.</div>'; return; }
  const top = res[0].score;
  box.innerHTML = `<div class="res-head"><span>Correspondances</span><span>Entrée = ajouter la 1re</span></div>` + res.map((r, i) => {
    const [key, en, fr, pid] = r.entry;
    const pct = Math.min(100, Math.round((r.score / Math.max(1, top)) * 100));
    return `<div class="res ${i === 0 ? 'best' : ''}" style="--i:${i}" data-key="${esc(key)}" data-id="${esc(pid)}">
      <img alt="" loading="lazy" data-pid="${esc(pid)}">
      <div class="res-main"><div class="res-name">${esc(S.game === 'mtg' && fr && $('#optLang').value === 'fr' ? fr : en)}</div>
      <div class="res-sub">${esc(S.game === 'mtg' ? (fr && $('#optLang').value === 'fr' ? en : fr) || 'Toutes éditions' : 'Choisir la version ›')}</div>
      <div class="res-score"><i style="--w:${pct}%"></i></div></div>
      <button class="res-add" title="Ajouter (dernière édition)"><span>+</span></button></div>`;
  }).join('');
  fillThumbs(box);
  // ajout automatique : premier résultat nettement devant
  const sure = res[0].score > 0.9 && (!res[1] || res[0].score - res[1].score > 0.2);
  if (fromVoice && sure && $('#autoChk').checked) return addCard(res[0].entry[3], $('.res', box));
  if (fromVoice) {
    const [key, , , pid] = res[0].entry, head = box.firstElementChild;
    // head.isConnected : la liste n'a pas été remplacée par une nouvelle recherche entre-temps
    printsOf(key).then((prints) => { const c = prints.find((p) => p.id === pid) || prints[0]; if (c && head.isConnected) suggest(c); });
  }
}
const printsOf = async (key) => {
  if (!cardCache.has(key)) cardCache.set(key, await api(`/api/${S.game}/prints/${encodeURIComponent(key)}`).catch(() => []));
  return cardCache.get(key);
};

/* ===== carte suggérée après l'écoute : validation puis quantité ===== */
const QTY_BTNS = { mtg: [1, 2, 3, 4], rb: [1, 2, 3] };
function suggest(c) {
  $('.sugg', $('#results'))?.remove();
  const name = frName(c) && $('#optLang').value === 'fr' ? frName(c) : c.n;
  const foilChk = $('#optFoil');
  setFoil(c);
  const el = document.createElement('div');
  el.className = 'sugg';
  el.dataset.id = c.id;
  el.innerHTML = `<div class="sugg-left">
      <div class="sugg-card${onlyFoil(c) ? ' foil' : ''}"><img alt="" src="${esc(imgOf(c))}" onload="shape(this,${rotOf(c)})"></div>
      <button class="sugg-ok" title="C'est la bonne carte (Entrée)"><svg viewBox="0 0 24 24"><path d="M5 12.5l4.5 4.5L19 7.5"/></svg></button>
    </div>
    <div class="sugg-right">
      <div class="sugg-name">${esc(name)}</div>
      <div class="sugg-sub">${esc(c.sn)} · n° ${esc(c.cn)}${c.v ? ' · ' + esc(c.v) : ''}</div>
      <div class="sugg-step ask">
        <div class="sugg-q">C'est la bonne carte ?</div>
        <button class="sugg-no">Non, voir les autres ›</button>
      </div>
      <div class="sugg-step pick">
        <div class="sugg-q">Combien ?</div>
        <div class="qty-btns">${QTY_BTNS[S.game].map((n, i) => `<button class="qty-btn" style="--i:${i}" data-n="${n}">${n}</button>`).join('')}</div>
        <div class="qty-free"><input class="field" type="number" min="1" step="1" placeholder="Autre…" inputmode="numeric"><button class="btn primary qty-go">Valider</button></div>
      </div>
    </div>`;
  $('#results').prepend(el);
  const ok = $('.sugg-ok', el), input = $('.qty-free input', el);
  const commit = (n) => {
    n = Math.floor(Number(n));
    if (!(n >= 1)) { input.classList.remove('shake'); void input.offsetWidth; input.classList.add('shake'); return; }
    addCard(c.id, $('.sugg-card', el), n).then(() => { foilChk.checked = false; foilChk.disabled = false; }); // carte suivante : décochée
    el.classList.add('done');
    setTimeout(() => el.remove(), 450);
  };
  ok.onclick = () => el.classList.toggle('confirmed');
  $('.sugg-no', el).onclick = () => { el.classList.add('done'); setTimeout(() => el.remove(), 450); };
  $$('.qty-btn', el).forEach((b) => (b.onclick = () => commit(b.dataset.n)));
  $('.qty-go', el).onclick = () => commit(input.value);
  input.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.stopPropagation(); commit(input.value); } });
  $('#results').scrollTop = 0;
}
// raccourcis : Entrée = valider la carte, 1-4 = quantité
function suggestKey(e) {
  const el = $('#results .sugg:not(.done)');
  if (!el) return false;
  if (e.key === 'Enter' && !el.classList.contains('confirmed')) { $('.sugg-ok', el).click(); return true; }
  const b = el.classList.contains('confirmed') && $(`.qty-btn[data-n="${e.key}"]`, el);
  if (b) { b.click(); return true; }
  return false;
}
// cartes à lire couchées : image déjà en paysage (Battlefields Riftbound) ou contenu tourné dans une image
// verticale (Magic : split, plans, batailles ; c.rot) → cadre horizontal, image tournée si besoin
// impression qui n'existe qu'en foil (Riftbound : c.only via riftbound.gg ; Magic : finis Scryfall) — le serveur l'enregistre en foil
const onlyFoil = (c) => !!c && (c.only === 'foil' || (!!c.fin && !c.fin.includes('nonfoil')));
// case Foil réglée d'office pour la carte qui va être ajoutée : cochée et bloquée si elle n'existe qu'en foil,
// décochée sinon (bloquée si elle n'existe qu'en normal)
const known = new Map(); // id → carte affichée dans les résultats
function setFoil(c) {
  if (!c) return;
  const chk = $('#optFoil'), f = onlyFoil(c);
  chk.checked = f;
  chk.disabled = f || c.only === 'normal' || (!!c.fin && c.fin.join() === 'nonfoil');
}
const rotOf = (c) => (c && (c.rot || c.ty === 'Battlefield') ? 1 : 0);
function shape(img, rot) {
  const box = img.closest('.tile-card,.print,.sugg-card') || img;
  const land = img.naturalWidth > img.naturalHeight;
  box.classList.toggle('land', land || !!rot);
  box.classList.toggle('rot', !land && !!rot);
  if (box.classList.contains('tile-card')) img.classList.add('ok');
}
// vignettes : on récupère l'image de l'impression par défaut
const cardCache = new Map();
async function fillThumbs(box) {
  for (const img of $$('img[data-pid]', box)) {
    const res = img.closest('.res');
    const key = res.dataset.key;
    let prints = cardCache.get(key);
    if (!prints) { prints = await api(`/api/${S.game}/prints/${encodeURIComponent(key)}`).catch(() => []); cardCache.set(key, prints); }
    const def = prints.find((p) => p.id === img.dataset.pid) || prints[0];
    prints.forEach((p) => known.set(p.id, p));
    if (def && res === $('.res', box)) setFoil(def); // 1re correspondance = carte ajoutée par Entrée
    if (def) {
      img.onload = () => shape(img, 0); // vignette : simple cadre horizontal si l'image l'est
      img.src = imgOf(def, 'small');
      if (S.game === 'rb' || prints.length > 1) $('.res-sub', res).textContent = `${$('.res-sub', res).textContent.replace(/ ·.*$/, '')} · ${prints.length} version(s)`;
    }
  }
}
function showPrintResults(list, title, fromVoice) {
  const box = $('#results');
  box.innerHTML = `<div class="res-head"><span>${esc(title)}</span></div>` + list.map((c, i) => `
    <div class="res ${i === 0 ? 'best' : ''}" style="--i:${i}" data-id="${esc(c.id)}">
      <img alt="" src="${esc(imgOf(c, 'small'))}" onload="shape(this,0)">
      <div class="res-main"><div class="res-name">${esc(frName(c) && $('#optLang').value === 'fr' ? frName(c) : c.n)}</div>
      <div class="res-sub">${esc(c.sn)} · n° ${esc(c.cn)}${c.v ? ' · ' + esc(c.v) : ''}</div></div>
      <button class="res-add" title="Ajouter"><span>+</span></button></div>`).join('');
  $$('.res', box).forEach((el) => (el.dataset.exact = '1'));
  list.forEach((c) => known.set(c.id, c));
  setFoil(list[0]);
  if (fromVoice && list.length === 1 && $('#autoChk').checked) return addCard(list[0].id, $('.res', box));
  if (fromVoice && list.length) suggest(list[0]);
}
async function showPrintings(key, label) {
  const box = $('#results');
  let prints = cardCache.get(key) || (await api(`/api/${S.game}/prints/${encodeURIComponent(key)}`));
  cardCache.set(key, prints);
  prints.forEach((p) => known.set(p.id, p));
  box.innerHTML = `<div class="res-head"><span>${esc(label)} — ${prints.length} version(s)</span><button id="backRes">‹ retour</button></div>
    <div class="prints">${prints.map((c, i) => `<div class="print${onlyFoil(c) ? ' foil' : ''}" style="--i:${i}" data-id="${esc(c.id)}" title="${esc(c.sn)} · n° ${esc(c.cn)}${c.v ? ' · ' + esc(c.v) : ''}${onlyFoil(c) ? ' · foil uniquement' : ''}">
      <img alt="" loading="lazy" src="${esc(imgOf(c))}" onload="shape(this,${rotOf(c)})"><span>${esc(c.s.toUpperCase())} ${esc(c.cn)}${c.v ? ' ★' : ''}</span></div>`).join('')}</div>`;
  $('#backRes').addEventListener('click', () => S.lastRes && S.lastRes());
}
$('#results').addEventListener('click', (e) => {
  if (e.target.closest('.sugg')) return;
  const pr = e.target.closest('.print');
  if (pr) { setFoil(known.get(pr.dataset.id)); return addCard(pr.dataset.id, pr); }
  const r = e.target.closest('.res');
  if (!r) return;
  if (e.target.closest('.res-add') || r.dataset.exact) { setFoil(known.get(r.dataset.id)); return addCard(r.dataset.id, r); }
  const saved = $('#results').innerHTML;
  S.lastRes = () => { $('#results').innerHTML = saved; };
  showPrintings(r.dataset.key, $('.res-name', r).textContent);
});

// saisie clavier
let typeTimer;
$('#nameInput').addEventListener('input', (e) => {
  clearTimeout(typeTimer);
  const v = e.target.value.trim();
  typeTimer = setTimeout(() => { if (v.length >= 2 && S.index) showNameResults(Matcher.search(S.index, [v], 8), false); }, 160);
});
$('#nameInput').addEventListener('keydown', (e) => {
  if (e.key === 'Enter') { const b = $('#results .res'); if (b) addCard(b.dataset.id, b); }
});
async function lookupTyped() {
  const sel = $('#setInput'), set = sel.value, num = $('#numInput').value.trim();
  if (!set) return toast('Choisissez une extension', { err: true });
  if (!num) return $('#numInput').focus();
  const label = sel.selectedOptions[0].textContent.replace(/^[\s└]+/, '');
  const list = await api(`/api/${S.game}/lookup?set=${encodeURIComponent(set)}&num=${encodeURIComponent(num)}`);
  if (!list.length) return toast(`Pas de carte n° ${num} dans ${label}`, { err: true });
  showPrintResults(list, `${label} · n° ${num}`, false);
}
// numéro seul : chiffres, lettres de variante (« 214a », « R06 ») et « * » des Signatures
$('#numInput').addEventListener('input', (e) => { e.target.value = e.target.value.replace(/[^0-9a-z*]/gi, ''); });
$('#setInput').addEventListener('change', () => $('#numInput').focus());
$('#lookupBtn').addEventListener('click', lookupTyped);
$('#numInput').addEventListener('keydown', (e) => { if (e.key === 'Enter') { const b = $('#results .res[data-exact]'); b && e.ctrlKey ? addCard(b.dataset.id, b) : lookupTyped(); } });

/* ================= COLLECTION ================= */
async function addCard(id, fromEl, delta = 1, opts) {
  const o = opts || { foil: $('#optFoil').checked, lang: $('#optLang').value, cond: $('#optCond').value };
  try {
    const { entry, key } = await api(`/api/${S.game}/collection`, { method: 'POST', body: { id, delta, ...o } });
    if (delta > 0) S.undo.push({ id, delta, ...o });
    applyEntry(entry, key, fromEl, delta);
    if (delta > 0 && entry) toast(`+${delta} ${displayName(entry)}`, { undo: true });
  } catch (e) { toast('Ajout impossible : ' + e.message, { err: true }); }
}
async function undoLast() {
  const u = S.undo.pop();
  if (!u) return toast('Rien à annuler');
  const { id, delta, ...o } = u;
  const { entry, key } = await api(`/api/${S.game}/collection`, { method: 'POST', body: { id, delta: -delta, ...o } });
  applyEntry(entry, key, null, -delta);
  toast('Ajout annulé');
}
const displayName = (e) => (e.lang === 'fr' && frName(e.card)) || e.card.n;

function applyEntry(entry, key, fromEl, delta) {
  const i = S.col.findIndex((x) => x.key === key);
  const tile = $(`.tile[data-key="${CSS.escape(key)}"]`);
  if (!entry) {
    if (i >= 0) S.col.splice(i, 1);
    if (tile) { tile.classList.add('leaving'); tile.addEventListener('animationend', () => { tile.remove(); updateStats(); }, { once: true }); }
  } else if (i >= 0) {
    S.col[i] = entry;
    if (tile) {
      const q = $('.qty', tile);
      q.textContent = '×' + entry.qty;
      q.classList.add('pop'); setTimeout(() => q.classList.remove('pop'), 300);
      tile.classList.remove('bump'); void tile.offsetWidth; tile.classList.add('bump');
      if (fromEl) flyTo(fromEl, tile);
    }
  } else {
    S.col.unshift(entry);
    if (passesFilter(entry)) {
      const el = flipInsert(tileEl(entry));
      if (el && fromEl) flyTo(fromEl, el);
    }
  }
  updateStats(delta);
  $('#empty').style.opacity = S.col.length ? 0 : 1;
}

// insère une tuile en tête de grille en animant le décalage des autres (FLIP)
function flipInsert(el) {
  const grid = $('#grid');
  const tiles = $$('.tile', grid);
  const first = new Map(tiles.map((t) => [t, t.getBoundingClientRect()]));
  if ($('#sortSel').value === 'added') grid.prepend(el);
  else { renderGrid(false); el = $(`.tile[data-key="${CSS.escape(el.dataset.key)}"]`, grid); }
  if (!el) return null;
  el.style.animation = '';
  el.classList.add('new');
  for (const t of tiles) {
    const a = first.get(t), b = t.getBoundingClientRect();
    const dx = a.left - b.left, dy = a.top - b.top;
    if (dx || dy) t.animate([{ transform: `translate(${dx}px,${dy}px)` }, { transform: 'none' }], { duration: 450, easing: 'cubic-bezier(.22,1,.36,1)' });
  }
  if ($('#sortSel').value === 'added') grid.scrollTo({ top: 0, behavior: 'smooth' });
  else el.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
  return el;
}
function flyTo(fromEl, tile) {
  const img = $('img', fromEl);
  const a = (img || fromEl).getBoundingClientRect();
  const b = $('.tile-card', tile).getBoundingClientRect();
  if (!a.width || !b.width) return;
  const f = document.createElement('div');
  f.className = 'flyer';
  f.innerHTML = `<img src="${esc(img ? img.src : '')}">`;
  Object.assign(f.style, { left: a.left + 'px', top: a.top + 'px', width: a.width + 'px', height: a.width * 88 / 63 + 'px' });
  document.body.appendChild(f);
  const dx = b.left - a.left, dy = b.top - a.top, s = b.width / a.width;
  f.animate([
    { transform: 'translate(0,0) scale(1) rotate(0)', opacity: 1 },
    { transform: `translate(${dx * 0.5}px,${dy * 0.5 - 120}px) scale(${(1 + s) / 1.6}) rotate(-14deg)`, opacity: 1, offset: 0.55 },
    { transform: `translate(${dx}px,${dy}px) scale(${s}) rotate(0)`, opacity: 0.2 },
  ], { duration: 700, easing: 'cubic-bezier(.45,0,.2,1)' }).onfinish = () => { f.remove(); burst(b); };
  f.style.transformOrigin = '0 0';
}
function burst(r) {
  const cx = r.left + r.width / 2, cy = r.top + r.height / 2;
  for (let i = 0; i < 14; i++) {
    const p = document.createElement('div');
    p.className = 'spark';
    p.style.left = cx + 'px'; p.style.top = cy + 'px';
    document.body.appendChild(p);
    const ang = (i / 14) * Math.PI * 2, d = 50 + Math.random() * 50;
    p.animate([{ transform: 'translate(-50%,-50%) scale(1)', opacity: 1 }, { transform: `translate(${Math.cos(ang) * d - 5}px,${Math.sin(ang) * d - 5}px) scale(0)`, opacity: 0 }],
      { duration: 600 + Math.random() * 300, easing: 'cubic-bezier(.22,1,.36,1)' }).onfinish = () => p.remove();
  }
}

function tileEl(e, i = 0) {
  const c = e.card || {};
  const el = document.createElement('div');
  el.className = 'tile' + (e.foil || onlyFoil(c) ? ' foil' : '');
  el.dataset.key = e.key;
  el.style.setProperty('--i', i);
  el.innerHTML = `
    <div class="tile-card"><img alt="${esc(c.n)}" loading="lazy" src="${esc(imgOf(c))}" onload="shape(this,${rotOf(c)})"></div>
    <span class="qty">×${e.qty}</span>
    <div class="tile-ctrl"><button data-d="-1" title="Retirer un exemplaire">−</button><button data-d="1" title="Ajouter un exemplaire">+</button></div>
    <div class="tile-info">${setSymbol(c)}<span class="nm">${esc(displayName(e))}</span>${priceOf(e) ? `<span class="price">${priceOf(e).toLocaleString('fr', { style: 'currency', currency: 'EUR' })}</span>` : ''}<span class="code">${esc((c.s || '').toUpperCase())} ${esc(c.cn)}</span></div>`;
  return el;
}
// symbole d'extension Scryfall coloré selon la rareté (Magic uniquement)
function setSymbol(c) {
  const set = S.game === 'mtg' && S.raw && S.raw.sets.find((s) => s[0] === c.s);
  return set && set[3] ? `<span class="setsym r-${esc(c.r)}" style="--m:url('${esc(set[3])}')" title="${esc(c.sn)} · ${esc(c.r)}"></span>` : '';
}
function passesFilter(e) {
  const c = e.card || {};
  if (S.chips.size) {
    const tags = S.game === 'mtg' ? (c.col && c.col.length ? c.col : ['C']) : c.dom || [];
    if (![...S.chips].some((k) => tags.includes(k))) return false;
  }
  const f = Matcher.norm($('#filterInput').value);
  if (!f) return true;
  return Matcher.norm([c.n, frName(c), c.s, c.sn, c.ty, c.r, e.lang, e.foil ? 'foil' : ''].join(' ')).includes(f);
}
const priceOf = (e) => Number((e.foil ? e.card.eurf || e.card.eur : e.card.eur) || 0);
function sorted() {
  const by = $('#sortSel').value;
  const list = S.col.filter(passesFilter);
  const cmp = {
    added: (a, b) => (b.added || '').localeCompare(a.added || ''),
    name: (a, b) => displayName(a).localeCompare(displayName(b), 'fr'),
    set: (a, b) => (a.card.s || '').localeCompare(b.card.s || '') || String(a.card.cn).localeCompare(String(b.card.cn), undefined, { numeric: true }),
    price: (a, b) => priceOf(b) - priceOf(a),
    qty: (a, b) => b.qty - a.qty,
  }[by];
  return list.sort(cmp);
}
function renderGrid(animate) {
  const grid = $('#grid');
  grid.replaceChildren(...sorted().map((e, i) => tileEl(e, animate ? i : 0)));
  if (!animate) $$('.tile', grid).forEach((t) => (t.style.animation = 'none'));
  $('#empty').style.opacity = S.col.length ? 0 : 1;
  updateStats();
}
function updateStats(delta) {
  const total = S.col.reduce((s, e) => s + e.qty, 0);
  const value = S.col.reduce((s, e) => s + priceOf(e) * e.qty, 0);
  const html = `<div class="stat">Cartes<b id="stTotal">${total}</b></div><div class="stat">Uniques<b>${S.col.length}</b></div>` +
    `<div class="stat" title="${S.game === 'mtg' ? 'Prix Cardmarket (Scryfall)' : 'Prix Cardmarket (riftbound.gg), sinon TCGplayer converti en euros'}">Valeur<b id="stValue">${value.toLocaleString('fr', { style: 'currency', currency: 'EUR' })}</b></div>`; // au centime : une carte à 0,10 € doit se voir
  $('#stats').innerHTML = html;
  if (delta) for (const b of [$('#stTotal'), $('#stValue')]) { b.classList.add('bump'); setTimeout(() => b.classList.remove('bump'), 350); }
}
$('#filterInput').addEventListener('input', () => renderGrid(false));
$('#chips').addEventListener('click', (e) => {
  const b = e.target.closest('.chip');
  if (!b) return;
  S.chips.has(b.dataset.k) ? S.chips.delete(b.dataset.k) : S.chips.add(b.dataset.k);
  b.classList.toggle('on', S.chips.has(b.dataset.k));
  renderGrid(true);
});
$('#sortSel').addEventListener('change', () => renderGrid(true));
$('#grid').addEventListener('click', (e) => {
  const tile = e.target.closest('.tile');
  if (!tile) return;
  const entry = S.col.find((x) => x.key === tile.dataset.key);
  if (!entry) return;
  const btn = e.target.closest('[data-d]');
  if (btn) {
    const d = Number(btn.dataset.d);
    if (d < 0 && entry.qty === 1) removeWithUndo(entry);
    else addCard(entry.id, null, d, { foil: entry.foil, lang: entry.lang, cond: entry.cond });
    return;
  }
  openDetail(entry);
});
async function removeWithUndo(entry) {
  const { id, foil, lang, cond } = entry;
  await addCard(id, null, -1, { foil, lang, cond });
  toast(`${displayName(entry)} retirée`, { action: 'Annuler', onAction: () => addCard(id, null, 1, { foil, lang, cond }) });
}

/* ================= FICHE DÉTAIL ================= */
function openDetail(entry) {
  const dlg = $('#detail');
  const c = entry.card;
  const fr = frName(c);
  const price = priceOf(entry);
  dlg.innerHTML = `<button class="modal-x" data-close>×</button><div class="det">
    <div class="det-img"><div class="flip">${c.img ? `<img src="${esc(c.img)}" alt="">` : ''}${c.back ? `<img class="b" src="${esc(c.back)}" alt="">` : ''}</div>
      ${c.back ? '<button class="btn" id="flipBtn" style="margin-top:10px">↻ Retourner</button>' : ''}</div>
    <div><h2>${esc(c.n)}</h2>${fr ? `<div class="fr">${esc(fr)}</div>` : '<div class="fr"></div>'}
      <dl><dt>Extension</dt><dd>${esc(c.sn)} (${esc((c.s || '').toUpperCase())})</dd><dt>Numéro</dt><dd>${esc(c.cn)}${c.v ? ' · ' + esc(c.v) : ''}</dd>
      <dt>Type</dt><dd>${esc(c.ty)}${c.dom && c.dom.length ? ' · ' + esc(c.dom.join(', ')) : ''}</dd><dt>Rareté</dt><dd>${esc(c.r)}</dd>
      ${price ? `<dt>Prix</dt><dd>${price.toLocaleString('fr', { style: 'currency', currency: 'EUR' })} / ex.</dd>` : ''}
      <dt>Ajoutée</dt><dd>${entry.added ? new Date(entry.added).toLocaleDateString('fr') : ''}</dd></dl>
      <div class="det-ctrl">
        <div class="qty-big"><button class="btn icon" data-q="-1">−</button><b>${entry.qty}</b><button class="btn icon" data-q="1">+</button></div>
        <select id="detLang">${Object.entries(GAME[S.game].langs).map(([k, v]) => `<option value="${k}" ${k === entry.lang ? 'selected' : ''}>${v}</option>`).join('')}</select>
        <select id="detCond">${['NM', 'LP', 'MP', 'HP', 'DMG'].map((k) => `<option ${k === entry.cond ? 'selected' : ''}>${k}</option>`).join('')}</select>
        <label class="check foil-chk"><input type="checkbox" id="detFoil" ${entry.foil ? 'checked' : ''}> <span>Foil</span></label>
      </div></div></div>`;
  dlg.showModal();
  const flip = $('#flipBtn', dlg);
  if (flip) flip.onclick = () => $('.flip', dlg).classList.toggle('back');
  $$('[data-q]', dlg).forEach((b) => (b.onclick = async () => {
    const cur = S.col.find((x) => x.key === entry.key);
    if (!cur) return;
    const d = Number(b.dataset.q);
    if (d < 0 && cur.qty === 1) { closeModal(dlg); return removeWithUndo(cur); }
    await addCard(cur.id, null, d, { foil: cur.foil, lang: cur.lang, cond: cur.cond });
    const now = S.col.find((x) => x.key === entry.key);
    $('.qty-big b', dlg).textContent = now ? now.qty : 0;
  }));
  const patch = async () => {
    S.col = await api(`/api/${S.game}/collection`, { method: 'PATCH', body: { key: entry.key, lang: $('#detLang').value, cond: $('#detCond').value, foil: $('#detFoil').checked } });
    entry = S.col.find((x) => x.id === c.id && x.lang === $('#detLang').value && x.cond === $('#detCond').value && x.foil === $('#detFoil').checked) || entry;
    renderGrid(false);
  };
  ['#detLang', '#detCond', '#detFoil'].forEach((s) => $(s, dlg).addEventListener('change', patch));
}
function closeModal(dlg) {
  dlg.classList.add('closing');
  dlg.addEventListener('animationend', () => { dlg.classList.remove('closing'); dlg.close(); }, { once: true });
}
/* ================= DÉTRUIRE LA COLLECTION (double confirmation) ================= */
// fenêtre de confirmation centrée ; résout true seulement si le bouton rouge est cliqué
function confirmBox({ title, text, ok, step }) {
  const dlg = $('#confirmDlg');
  dlg.innerHTML = `<div class="confirm-box">
      <div class="confirm-ico"><svg viewBox="0 0 24 24"><path d="M12 3l10 18H2L12 3z"/><path d="M12 10v5M12 18v.5"/></svg></div>
      <div class="confirm-step">Confirmation ${step} / 2</div>
      <h2>${esc(title)}</h2><p>${text}</p>
      <div class="confirm-actions"><button class="btn ghost" data-close>Annuler</button><button class="btn danger" id="confirmOk">${esc(ok)}</button></div>
    </div>`;
  return new Promise((resolve) => {
    let yes = false;
    $('#confirmOk', dlg).onclick = () => { yes = true; closeModal(dlg); };
    dlg.addEventListener('close', () => resolve(yes), { once: true });
    dlg.showModal();
    $('[data-close]', dlg).focus(); // Entrée par défaut = Annuler
  });
}
$('#wipeBtn').addEventListener('click', async () => {
  const total = S.col.reduce((s, e) => s + e.qty, 0);
  const game = S.game === 'mtg' ? 'Magic' : 'Riftbound';
  if (!total) return toast('La collection est déjà vide.');
  if (!(await confirmBox({ step: 1, title: 'Supprimer toute la collection ?', ok: 'Oui, supprimer',
    text: `Les <b>${total} cartes</b> (${S.col.length} uniques) de votre collection ${game} vont être retirées.` }))) return;
  if (!(await confirmBox({ step: 2, title: 'Vraiment sûr ?', ok: 'Oui, tout détruire',
    text: `Dernière chance : toute la collection ${game} sera vidée d'un coup.<br>Une copie de secours sera gardée dans <code>data/backups</code>.` }))) return;
  try {
    await api(`/api/${S.game}/collection`, { method: 'DELETE' });
  } catch (e) { return toast('Suppression impossible : ' + e.message, { err: true }); }
  // les cartes s'envolent les unes après les autres, puis la grille est vidée
  const tiles = $$('#grid .tile');
  tiles.forEach((t, i) => setTimeout(() => t.classList.add('leaving'), Math.min(i * 18, 600)));
  setTimeout(() => {
    S.col = []; S.undo = [];
    renderGrid(false);
    toast(`Collection ${game} détruite (${total} cartes).`);
  }, Math.min(tiles.length * 18, 600) + 460);
});

$$('.modal').forEach((d) => {
  d.addEventListener('click', (e) => { if (e.target === d || e.target.closest('[data-close]')) closeModal(d); });
  d.addEventListener('cancel', (e) => { e.preventDefault(); closeModal(d); });
});

/* ================= EXPORT CSV ================= */
$('#exportBtn').addEventListener('click', () => {
  const fmts = CSVX.formats[S.game];
  const dlg = $('#exportDlg');
  let cur = fmts.find((f) => f.id === store.get('fmt-' + S.game)) || fmts[0];
  dlg.innerHTML = `<button class="modal-x" data-close>×</button><div class="exp">
    <h2>Exporter la collection</h2><p class="lead">${S.col.reduce((s, e) => s + e.qty, 0)} cartes · choisissez le format adapté au site d'import.</p>
    <div class="fmts">${fmts.map((f, i) => `<button class="fmt" style="--i:${i}" data-f="${f.id}"><b>${esc(f.label)}</b><small>${esc(f.desc)}</small></button>`).join('')}</div>
    <div class="exp-row"><label>Séparateur <select id="delimSel"><option value=",">Virgule ( , )</option><option value=";">Point-virgule ( ; )</option><option value="\t">Tabulation</option></select></label>
      <span class="note" id="expNote"></span><button class="btn primary" id="doExport">Télécharger</button></div>
    <div class="preview" id="preview"></div></div>`;
  const entries = () => sorted().map((e) => ({ ...e, fr: frName(e.card) }));
  const refresh = () => {
    $$('.fmt', dlg).forEach((b) => b.classList.toggle('on', b.dataset.f === cur.id));
    const sel = $('#delimSel', dlg);
    sel.disabled = !!cur.lock || !!cur.text;
    if (cur.lock || cur.text || !sel.dataset.touched) sel.value = cur.delim || ',';
    $('#expNote', dlg).textContent = cur.text ? 'Fichier texte (.txt).' : cur.lock ? 'Ce site n\'accepte que la virgule.' : '';
    $('#preview', dlg).textContent = CSVX.build(cur, entries().slice(0, 6), sel.value).replace(/^﻿/, '');
  };
  $$('.fmt', dlg).forEach((b) => (b.onclick = () => { cur = fmts.find((f) => f.id === b.dataset.f); store.set('fmt-' + S.game, cur.id); refresh(); }));
  $('#delimSel', dlg).onchange = (e) => { e.target.dataset.touched = 1; refresh(); };
  $('#doExport', dlg).onclick = () => {
    const txt = CSVX.build(cur, entries(), $('#delimSel', dlg).value);
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([txt], { type: cur.text ? 'text/plain' : 'text/csv' }));
    a.download = `${S.game === 'mtg' ? 'magic' : 'riftbound'}-${cur.id}-${new Date().toISOString().slice(0, 10)}.${cur.ext || 'csv'}`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 2000);
    toast('Export téléchargé : ' + a.download);
    closeModal(dlg);
  };
  refresh();
  dlg.showModal();
});

/* ================= TOASTS ================= */
function toast(msg, o = {}) {
  const t = document.createElement('div');
  t.className = 'toast' + (o.err ? ' err' : '');
  t.innerHTML = `<span>${esc(msg)}</span>`;
  if (o.undo || o.action) {
    const b = document.createElement('button');
    b.textContent = o.action || 'Annuler';
    b.onclick = () => { (o.onAction || undoLast)(); kill(); };
    t.appendChild(b);
  }
  const box = $('#toasts');
  box.appendChild(t);
  while (box.children.length > 3) box.firstChild.remove();
  const kill = () => { t.classList.add('out'); t.addEventListener('animationend', () => t.remove(), { once: true }); };
  setTimeout(kill, o.err ? 6000 : 3500);
}

/* ================= CLAVIER ================= */
document.addEventListener('keydown', (e) => {
  if (document.body.dataset.view !== 'game' || $('dialog[open]')) return;
  const typing = /INPUT|SELECT|TEXTAREA/.test(document.activeElement.tagName);
  if (e.code === 'Space' && !typing) { e.preventDefault(); S.listening ? stopListening() : startListening(); }
  else if (!typing && suggestKey(e)) e.preventDefault();
  else if (e.key === 'Enter' && !typing) { const b = $('#results .res'); if (b) addCard(b.dataset.id, b); }
  else if (e.key === 'Escape' && !typing) goHome();
  else if (e.key.toLowerCase() === 'z' && e.ctrlKey && !typing) undoLast();
});
