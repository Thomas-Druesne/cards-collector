// Moteur de correspondance tolérant : accents, prononciation française de mots anglais,
// fautes de reconnaissance vocale. Fonctionne dans le navigateur et sous Node (tests).
(function (root) {
  const norm = (s) => String(s || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '')
    .replace(/œ/g, 'oe').replace(/æ/g, 'ae').replace(/[’'`]/g, '').replace(/[^a-z0-9]+/g, ' ').trim();

  // Clé phonétique : rapproche "laïtning bolt" de "lightning bolt", "ouizard" de "wizard"…
  function phon(s) {
    let t = ' ' + norm(s) + ' ';
    const rules = [
      [/ wr/g, ' r'], [/ kn/g, ' n'], // lettres muettes : wrath, knight
      [/igh/g, 'ai'], [/eigh/g, 'ei'], [/ough/g, 'o'], [/augh/g, 'o'], [/gh/g, 'g'],
      [/tch/g, 'ch'], [/sch/g, 'ch'], [/sh/g, 'ch'], [/ph/g, 'f'], [/th/g, 't'],
      [/ck/g, 'k'], [/qu/g, 'k'], [/q/g, 'k'], [/c(?=[eiy])/g, 's'], [/c(?!h)/g, 'k'],
      [/x/g, 'ks'], [/z/g, 's'], [/dg(?=[eiy])/g, 'j'], [/g(?=[eiy])/g, 'j'],
      [/oo/g, 'u'], [/ou/g, 'u'], [/w/g, 'u'], [/wh/g, 'u'],
      [/(ai|ay|ei|ey|ea|ee|ie|y)/g, 'i'], [/(au|eau|oa|ow)/g, 'o'], [/oi/g, 'ua'],
      [/(an|en)(?=[^aeiou])/g, 'an'], [/([a-z])\1+/g, '$1'],
      [/h/g, ''], [/(?<=[a-z])(e|es|s|t|d)(?= )/g, ''], // finales souvent muettes / avalées
    ];
    for (const [a, b] of rules) t = t.replace(a, b);
    return t.replace(/\s+/g, ' ').trim();
  }
  // Squelette consonantique : le plus stable face aux voyelles mal prononcées
  const skel = (p) => p.split(' ').map((w) => w[0] + w.slice(1).replace(/[aeiou]/g, '')).join(' ');

  function grams(s) {
    const t = '  ' + s + ' ';
    const m = new Map();
    for (let i = 0; i < t.length - 2; i++) { const g = t.substr(i, 3); m.set(g, (m.get(g) || 0) + 1); }
    m.size_ = t.length - 2;
    return m;
  }
  function dice(a, b) {
    if (!a.size_ || !b.size_) return 0;
    let inter = 0;
    for (const [g, n] of a) { const k = b.get(g); if (k) inter += Math.min(n, k); }
    return (2 * inter) / (a.size_ + b.size_);
  }
  function lev(a, b) {
    if (a === b) return 0;
    const v = Array.from({ length: b.length + 1 }, (_, i) => i);
    for (let i = 1; i <= a.length; i++) {
      let prev = v[0]; v[0] = i;
      for (let j = 1; j <= b.length; j++) {
        const tmp = v[j];
        v[j] = Math.min(v[j] + 1, v[j - 1] + 1, prev + (a[i - 1] === b[j - 1] ? 0 : 1));
        prev = tmp;
      }
    }
    return v[b.length];
  }
  const levSim = (a, b) => 1 - lev(a, b) / Math.max(1, a.length, b.length);

  function prep(text) {
    const n = norm(text), p = phon(text);
    // gc : clé phonétique sans espaces (Whisper colle ou coupe souvent les mots : « Solryn », « Kunterspöle »)
    return { n, p, s: skel(p || n || ' '), gn: grams(n), gp: grams(p), gc: grams(p.replace(/ /g, '')) };
  }

  // entries : [[clé, nomEN, nomFR, …], …]  → index réutilisable
  function buildIndex(entries) {
    const items = [];
    entries.forEach((e, i) => {
      for (const label of [e[1], e[2]]) {
        if (!label) continue;
        // les cartes doubles "A // B" sont aussi trouvables par chaque face
        const variants = label.includes('//') ? [label, ...label.split('//')] : [label];
        for (const v of variants) items.push({ i, label: v.trim(), pop: e[4] || 0, ...prep(v) });
      }
    });
    return { entries, items };
  }

  function scoreOne(q, it) {
    let sc = 0.4 * dice(q.gn, it.gn) + 0.25 * dice(q.gp, it.gp) + 0.15 * dice(q.gc, it.gc);
    if (sc < 0.12) return sc; // élagage rapide
    sc += 0.2 * levSim(q.s, it.s);
    if (q.n === it.n) sc += 0.5;
    else if (q.p === it.p) sc += 0.35;
    else if (it.n.startsWith(q.n) && q.n.length > 3) sc += 0.15;
    // popularité (5e colonne de l'index, 0 à 1) : départage les quasi-égalités au profit des cartes connues
    return sc + 0.15 * (it.pop || 0);
  }

  // queries : alternatives de la reconnaissance vocale (ou texte tapé)
  function search(index, queries, limit = 6) {
    const qs = (Array.isArray(queries) ? queries : [queries]).map((q, rank) => ({ ...prep(q), w: 1 - rank * 0.04 })).filter((q) => q.n);
    const best = new Map();
    for (const it of index.items) {
      let sc = 0;
      for (const q of qs) sc = Math.max(sc, scoreOne(q, it) * q.w);
      if (sc > 0.25 && sc > (best.get(it.i)?.score || 0)) best.set(it.i, { entry: index.entries[it.i], label: it.label, score: sc });
    }
    // un seul résultat par nom (les jetons partagent souvent le même nom)
    const out = [], names = new Set();
    for (const r of [...best.values()].sort((a, b) => b.score - a.score)) {
      const k = norm(r.entry[1]);
      if (names.has(k)) continue;
      names.add(k); out.push(r);
      if (out.length >= limit) break;
    }
    return out;
  }

  // ---- nombres dits en toutes lettres (FR/EN) ----
  const W = {
    zero: 0, un: 1, une: 1, deux: 2, trois: 3, quatre: 4, cinq: 5, six: 6, sept: 7, huit: 8, neuf: 9, dix: 10, onze: 11, douze: 12,
    treize: 13, quatorze: 14, quinze: 15, seize: 16, vingt: 20, vingts: 20, trente: 30, quarante: 40, cinquante: 50, soixante: 60,
    one: 1, two: 2, three: 3, four: 4, five: 5, seven: 7, eight: 8, nine: 9, ten: 10, eleven: 11, twelve: 12, thirteen: 13,
    fourteen: 14, fifteen: 15, sixteen: 16, seventeen: 17, eighteen: 18, nineteen: 19, twenty: 20, thirty: 30, forty: 40,
    fifty: 50, sixty: 60, seventy: 70, eighty: 80, ninety: 90,
  };
  function wordsToDigits(text) {
    const toks = norm(text).replace(/-/g, ' ').split(' ');
    const out = []; let cur = null;
    const flush = () => { if (cur !== null) out.push(String(cur)); cur = null; };
    for (let i = 0; i < toks.length; i++) {
      const w = toks[i];
      if (w === 'et' && cur !== null && W[toks[i + 1]] !== undefined) continue;
      if (w === 'cent' || w === 'cents' || w === 'hundred') { cur = (cur || 1) * 100; continue; }
      if (w === 'mille' || w === 'thousand') { cur = (cur || 1) * 1000; continue; }
      if (W[w] !== undefined) {
        let v = W[w];
        if (w === 'quatre' && toks[i + 1] === 'vingt' || w === 'quatre' && toks[i + 1] === 'vingts') { v = 80; i++; }
        if (cur !== null && cur % 100 === 60 && v >= 10 && v < 20) cur += v; // soixante-dix-sept
        else if (cur !== null && cur % 100 === 80 && v < 20) cur += v;      // quatre-vingt-douze
        else if (cur !== null && cur % 10 === 0 && cur % 100 !== 0 && v < 10) cur += v;
        else if (cur !== null && cur % 100 === 0 && v < 100) cur += v;
        else { flush(); cur = v; }
        continue;
      }
      flush();
      out.push(w);
    }
    flush();
    return out.join(' ');
  }

  // "dominaria united deux cent trois", "D M U 203", "OGN 12" → { setText, num }
  function parseSetNumber(text) {
    let t = wordsToDigits(text).replace(/\b(numero|numéro|number|num|no|carte|card|set|extension|edition)\b/g, ' ');
    // "d m u" → "dmu" (lettres épelées)
    t = t.replace(/\b([a-z])(?: ([a-z])\b)+/g, (m) => m.replace(/ /g, ''));
    const m = t.match(/^(.*?)\s*(\d+[a-z★*]?)\s*$/) || t.match(/^(\d+[a-z★*]?)\s+(.*)$/);
    if (!m) return null;
    const [setText, num] = /^\d/.test(m[1]) ? [m[2], m[1]] : [m[1], m[2]];
    if (!setText.trim()) return null;
    return { setText: setText.trim(), num };
  }

  // sets : [[code, nom, nomFR], …]
  function matchSet(sets, setText) {
    const q = prep(setText), qc = norm(setText).replace(/ /g, '');
    let best = null;
    for (const s of sets) {
      let sc = qc === s[0].toLowerCase() ? 2 : 0;
      for (const name of [s[1], s[2]]) if (name) sc = Math.max(sc, scoreOne(q, prep(name)));
      if (!best || sc > best.score) best = { set: s, score: sc };
    }
    return best && best.score > 0.45 ? best : null;
  }

  const api = { norm, phon, search, buildIndex, parseSetNumber, matchSet, wordsToDigits };
  if (typeof module !== 'undefined') module.exports = api; else root.Matcher = api;
})(this);
