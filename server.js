// Card Collector — serveur local (Node >= 20, aucune dépendance).
// Sert l'interface, stocke la collection en JSON dans ./data et synchronise
// les bases de cartes : Scryfall (Magic) et Riftcodex / galerie Riot (Riftbound).
const http = require('http');
const fs = require('fs');
const fsp = fs.promises;
const path = require('path');
const zlib = require('zlib');
const readline = require('readline');
const { Readable } = require('stream');

const PORT = Number(process.env.PORT) || 5177;
const ROOT = __dirname;
const DATA = path.join(ROOT, 'data');
const PUBLIC = path.join(ROOT, 'public');
const UA = { 'User-Agent': 'CardCollectorLocal/1.0', Accept: 'application/json' };
const GAMES = ['mtg', 'rb'];

fs.mkdirSync(DATA, { recursive: true });

// ---------- stockage JSON ----------
const file = (name) => path.join(DATA, name);
function readJSON(name, fallback) {
  try { return JSON.parse(fs.readFileSync(file(name), 'utf8')); } catch { return fallback; }
}
async function writeJSON(name, value) {
  // écriture atomique : on n'écrase jamais un fichier valide par un fichier à moitié écrit
  const tmp = file(name + '.tmp');
  await fsp.writeFile(tmp, JSON.stringify(value));
  await fsp.rename(tmp, file(name));
}

const meta = readJSON('meta.json', { mtg: {}, rb: {} });
const db = {
  mtg: { cards: readJSON('mtg-cards.json', []), sets: readJSON('mtg-sets.json', []), fr: readJSON('mtg-fr.json', {}), ub: new Set(readJSON('mtg-ub.json', [])) },
  rb: { cards: readJSON('rb-cards.json', []), sets: readJSON('rb-sets.json', []) },
};
const collections = { mtg: readJSON('collection-mtg.json', []), rb: readJSON('collection-rb.json', []) };
const sync = { mtg: { running: false }, rb: { running: false } };
let byId = {};
function reindex() {
  byId = {};
  for (const g of GAMES) for (const c of db[g].cards) byId[g + ':' + c.id] = c;
}
reindex();

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function getJSON(url, headers = UA) {
  for (let attempt = 0; ; attempt++) {
    const res = await fetch(url, { headers });
    if (res.status === 429 && attempt < 3) { await sleep(1000 * (attempt + 1)); continue; }
    if (!res.ok) throw new Error(`${res.status} ${url}`);
    return res.json();
  }
}
// Riftbound : « Jinx - Loose Cannon (Signature) » → nom de base + variante
const rbBase = (n) => n.replace(/(\s*\([^)]*\))+\s*$/, '');
const today = () => new Date().toISOString().slice(0, 10);

// ---------- Magic : Scryfall ----------
// à incrémenter quand slimMtg change : force la reconstruction de la base locale au prochain sync
const MTG_SCHEMA = 5;
function slimMtg(c) {
  const face = c.card_faces && c.card_faces[0];
  const img = (c.image_uris || (face && face.image_uris) || {}).normal || '';
  const back = c.card_faces && c.card_faces[1] && c.card_faces[1].image_uris ? c.card_faces[1].image_uris.normal : '';
  return {
    id: c.id, oid: c.oracle_id || (face && face.oracle_id) || c.id, n: c.name,
    s: c.set, sn: c.set_name, cn: c.collector_number, r: c.rarity,
    ty: c.type_line || (face && face.type_line) || '', col: c.color_identity || [],
    cmc: c.cmc || 0, rel: c.released_at, fin: c.finishes || ['nonfoil'],
    img, back, eur: c.prices && c.prices.eur, eurf: c.prices && c.prices.eur_foil,
    usd: c.prices && c.prices.usd, usdf: c.prices && c.prices.usd_foil,
    tcg: c.tcgplayer_id || '', mid: (c.multiverse_ids || [])[0] || '',
    er: c.edhrec_rank || 0, // popularité (rang EDHREC), départage la reconnaissance vocale
    // cartes à lire couchées (image Scryfall verticale, contenu tourné) : split (hors Aftermath), plans, batailles
    ...(c.layout === 'planar' || /^[^/]*\bBattle\b/.test(c.type_line || (face && face.type_line) || '') || (c.layout === 'split' && !(c.keywords || []).includes('Aftermath')) ? { rot: 1 } : {}),
    // impression à illustration « alternative » (borderless, full art, showcase, extended art, promo…)
    ...(c.border_color === 'borderless' || c.full_art || c.promo || c.variation || c.textless || c.oversized ||
      (c.frame_effects || []).some((x) => /showcase|extendedart|etched|inverted|fullart/.test(x)) ? { alt: 1 } : {}),
  };
}

async function syncMtg(full) {
  const st = sync.mtg;
  st.step = 'Vérification Scryfall…'; st.pct = 2;
  const bulk = await getJSON('https://api.scryfall.com/bulk-data/default-cards');
  const url = bulk.jsonl_download_uri || bulk.download_uri;
  let added = 0, bulkNew = false;

  if (full || !db.mtg.cards.length || meta.mtg.bulk !== bulk.updated_at || meta.mtg.schema !== MTG_SCHEMA) {
    st.step = 'Téléchargement des cartes Magic…'; st.pct = 5;
    const res = await fetch(url, { headers: { 'User-Agent': UA['User-Agent'] } });
    if (!res.ok) throw new Error('Téléchargement Scryfall : ' + res.status);
    const total = Number(res.headers.get('content-length')) || bulk.compressed_size || 0;
    let got = 0;
    const src = Readable.fromWeb(res.body);
    src.on('data', (b) => { got += b.length; if (total) st.pct = 5 + Math.round((got / total) * 60); });
    const stream = url.endsWith('.gz') ? src.pipe(zlib.createGunzip()) : src;
    const cards = [];
    for await (let line of readline.createInterface({ input: stream, crlfDelay: Infinity })) {
      line = line.trim().replace(/,$/, '');
      if (!line.startsWith('{')) continue;
      const c = JSON.parse(line);
      if (!c.games || !c.games.includes('paper') || c.layout === 'art_series') continue;
      cards.push(slimMtg(c));
    }
    if (cards.length < 1000) throw new Error('Fichier Scryfall incomplet, base locale conservée');
    const before = new Set(db.mtg.cards.map((c) => c.id));
    added = before.size ? cards.filter((c) => !before.has(c.id)).length : cards.length;
    db.mtg.cards = cards;
    await writeJSON('mtg-cards.json', cards);
    meta.mtg.bulk = bulk.updated_at;
    bulkNew = true;
    meta.mtg.schema = MTG_SCHEMA;
  }

  st.step = 'Extensions…'; st.pct = 68;
  const sets = await getJSON('https://api.scryfall.com/sets');
  db.mtg.sets = sets.data.filter((s) => !s.digital).map((s) => ({ code: s.code, name: s.name, rel: s.released_at, icon: s.icon_svg_uri, n: s.card_count, st: s.set_type, ...(s.parent_set_code ? { p: s.parent_set_code } : {}) }));
  await writeJSON('mtg-sets.json', db.mtg.sets);

  // créatures légendaires Universes Beyond (licences externes), exclues des illustrations d'accueil
  st.step = 'Universes Beyond…'; st.pct = 69;
  const ub = new Set();
  if (bulkNew || !db.mtg.ub.size) for (let next = 'https://api.scryfall.com/cards/search?unique=cards&q=' + encodeURIComponent('is:ub t:legendary t:creature'); next;) {
    const res = await getJSON(next);
    for (const c of res.data) ub.add(c.oracle_id || (c.card_faces && c.card_faces[0].oracle_id));
    next = res.has_more ? res.next_page : null;
    await sleep(110);
  }
  if (ub.size) { db.mtg.ub = ub; await writeJSON('mtg-ub.json', [...ub]); }

  // Noms français : tout au premier passage, ensuite seulement les nouveautés
  const since = !full && meta.mtg.frDate ? meta.mtg.frDate : null;
  let next = 'https://api.scryfall.com/cards/search?unique=cards&include_multilingual=true&q=' +
    encodeURIComponent('lang:fr' + (since ? ` date>=${since}` : ''));
  let page = 0;
  while (next) {
    let res;
    try { res = await getJSON(next); } catch (e) { if (String(e.message).startsWith('404')) break; throw e; }
    page++;
    st.step = `Noms français (page ${page}/${Math.ceil(res.total_cards / 175)})…`;
    st.pct = 70 + Math.min(28, Math.round((page / Math.max(1, res.total_cards / 175)) * 28));
    for (const c of res.data) {
      const fr = c.printed_name || (c.card_faces || []).map((f) => f.printed_name).filter(Boolean).join(' // ');
      const oid = c.oracle_id || (c.card_faces && c.card_faces[0].oracle_id);
      if (fr && oid) db.mtg.fr[oid] = fr;
    }
    next = res.has_more ? res.next_page : null;
    await sleep(110); // Scryfall demande 50–100 ms entre requêtes
  }
  await writeJSON('mtg-fr.json', db.mtg.fr);
  meta.mtg.frDate = today();
  return added;
}

// ---------- Riftbound : Riftcodex (+ galerie officielle Riot) ----------
async function riotGallery(locale) {
  const res = await fetch(`https://playriftbound.com/${locale}/card-gallery/`, { headers: { 'User-Agent': 'Mozilla/5.0' } });
  if (!res.ok) throw new Error('Galerie Riot ' + res.status);
  const html = await res.text();
  const m = html.match(/<script id="__NEXT_DATA__"[^>]*>([\s\S]*?)<\/script>/);
  if (!m) throw new Error('Galerie Riot : format inconnu');
  let items = null;
  (function walk(o) {
    if (items || !o || typeof o !== 'object') return;
    if (o.cards && Array.isArray(o.cards.items)) { items = o.cards.items; return; }
    for (const k in o) walk(o[k]);
  })(JSON.parse(m[1]));
  if (!items) throw new Error('Galerie Riot : aucune carte');
  return items;
}

// Riftcodex est très incomplet (extensions récentes absentes, variantes manquantes, doublons, liens TCGplayer
// absents) : on complète avec le catalogue TCGplayer (tcgcsv), qui liste chaque impression vendue.
// Promos Riftbound (OPP, PR, JDG) : rattachées à leur extension d'origine par le total de l'identifiant
// (« opp-094-167 » : 167 cartes = Radiance), pour être rangées juste sous cette extension.
const RB_PROMO = /^(OPP|PR|JDG)$/;
const rbParent = (() => {
  let src = null, map = null;
  return (c) => {
    if (c.ps || c.dg) return c.ps || ''; // extension donnée par l'identifiant riftbound.gg
    if (src !== db.rb.cards) {
      src = db.rb.cards; const n = {};
      for (const x of src) { const m = !RB_PROMO.test(x.s) && /-(\d+)$/.exec(x.id); if (m) (n[m[1]] = n[m[1]] || {})[x.s] = (n[m[1]][x.s] || 0) + 1; }
      map = Object.fromEntries(Object.entries(n).map(([t, o]) => [t, Object.entries(o).sort((a, b) => b[1] - a[1])[0][0]]));
    }
    const m = RB_PROMO.test(c.s) && /-(\d+)(?:-p\d+)?$/.exec(c.id); // « opp-247-298-p669250 » : doublon TCGplayer
    return (m && map[m[1]]) || '';
  };
})();
// liste du sélecteur d'extension : [valeur, libellé], de la plus récente à la plus ancienne
function setPicker(game) {
  if (game === 'mtg') {
    // extensions dérivées (promos, jetons, Commander…) juste sous leur extension mère (Scryfall parent_set_code)
    const newest = (a, b) => (b.rel || '').localeCompare(a.rel || '');
    const codes = new Set(db.mtg.sets.map((s) => s.code)), kids = {};
    for (const s of db.mtg.sets) if (s.p && codes.has(s.p)) (kids[s.p] = kids[s.p] || []).push(s);
    const out = [], add = (s, d) => {
      out.push([s.code, `${d ? '   '.repeat(d) + '└ ' : ''}${s.name} (${s.code.toUpperCase()})`]);
      for (const k of (kids[s.code] || []).sort(newest)) add(k, d + 1);
    };
    for (const s of db.mtg.sets.filter((x) => !(x.p && codes.has(x.p))).sort(newest)) add(s, 0);
    return out;
  }
  const rel = {}, name = {}, left = {}, promos = {};
  for (const s of db.rb.sets) name[s.code] = s.fr || s.name;
  for (const c of db.rb.cards) {
    rel[c.s] = rel[c.s] || c.rel || '';
    if (!RB_PROMO.test(c.s)) continue;
    const p = rbParent(c);
    if (p) promos[p] = 1; else left[c.s] = 1;
  }
  const rows = [];
  for (const s of db.rb.sets) {
    if (RB_PROMO.test(s.code) && !left[s.code]) continue; // promos toutes rattachées à une extension
    // [date, promo générique en dernier, extension de rattachement, version de base avant promos, valeur, libellé]
    const generic = RB_PROMO.test(s.code) ? 1 : 0, r = rel[s.code] || '';
    rows.push([r, generic, s.code, 0, s.code, name[s.code]]);
    if (promos[s.code]) rows.push([r, 0, s.code, 1, 'promo:' + s.code, name[s.code] + ' — Promos']);
  }
  return rows.sort((a, b) => b[0].localeCompare(a[0]) || a[1] - b[1] || a[2].localeCompare(b[2]) || a[3] - b[3]).map((r) => [r[4], r[5]]);
}

const RB_TYPES =['Legend', 'Battlefield', 'Rune', 'Unit', 'Gear', 'Spell'];
function mergeTcg(cards, groups, products) {
  const byId = new Map();
  for (const c of cards) {
    c.n = c.n.replace(/^([^,(]+?) - /, '$1, '); // Riftcodex mélange « Vi - X » et « Vi, X » ; TCGplayer : virgule
    const o = byId.get(c.id);
    if (!o || (!o.tcg && c.tcg)) byId.set(c.id, c); // doublons Riftcodex : on garde celui lié à TCGplayer
  }
  const all = [...byId.values()];
  const key = (id) => id.replace(/-\d+$/, ''); // « ven-085-166 » et « ven-r06 » : extension + numéro
  const byKey = new Map(all.filter((c) => !c.tcg).map((c) => [key(c.id), c]));
  const linked = new Set(all.map((c) => String(c.tcg)));
  groups.forEach((g, gi) => {
    for (const p of products[gi].results) {
      const ex = Object.fromEntries((p.extendedData || []).map((e) => [e.name, e.value]));
      if (!ex.Number || linked.has(String(p.productId))) continue; // produits scellés ou déjà connus
      const ab = g.abbreviation.toLowerCase().replace(/[^a-z0-9]/g, '');
      const num = ex.Number.toLowerCase().replace(/\s+/g, '').replace(/\/+/g, '-');
      const same = byKey.get(ab + '-' + num.replace(/-\d+$/, ''));
      if (same) { same.tcg = String(p.productId); byKey.delete(key(same.id)); continue; }
      let id = ab + '-' + num;
      if (byId.has(id)) id += '-p' + p.productId;
      const cn = ex.Number.split('/')[0].trim();
      const c = {
        id, n: p.name, s: g.abbreviation, sn: g.name, cn, num: parseInt(cn, 10) || cn, r: ex.Rarity || '',
        ty: RB_TYPES.find((t) => (ex['Card Type'] || '').includes(t)) || ex['Card Type'] || '',
        dom: ex.Domain ? ex.Domain.split(';') : [],
        img: p.imageCount ? (p.imageUrl || '').replace('_200w', '_in_1000x1000') : '', tcg: String(p.productId),
        v: (p.name.match(/\(([^)]*)\)/) || [])[1] || '',
      };
      byId.set(id, c); all.push(c);
    }
  });
  return all;
}

const RB_REFRESH_DAYS = 7; // liste complète des cartes retéléchargée au plus une fois par semaine si rien n'a changé
async function syncRb(full) {
  const st = sync.rb;
  st.step = 'Recherche de nouveautés…'; st.pct = 5;
  const codex = (q) => getJSON(`https://api.riftcodex.com/cards?${q}`, { 'User-Agent': UA['User-Agent'] });
  let cards = [], reused = false;
  // Riftcodex est très lent (4 à 12 s par requête). Signal de nouveautés quasi instantané : les fichiers de prix
  // TCGplayer (tcgcsv, CDN), téléchargés de toute façon. Mêmes extensions et même nombre de produits : on garde
  // la liste locale et on ne met à jour que les prix (moins d'une seconde au lieu de plusieurs minutes).
  let groups = null, lists = null, products = null;
  try {
    groups = (await getJSON('https://tcgcsv.com/tcgplayer/89/groups')).results;
    [lists, products] = await Promise.all([
      Promise.all(groups.map((g) => getJSON(`https://tcgcsv.com/tcgplayer/89/${g.groupId}/prices`))),
      Promise.all(groups.map((g) => getJSON(`https://tcgcsv.com/tcgplayer/89/${g.groupId}/products`))),
    ]);
  } catch (e) { console.warn('tcgcsv :', e.message); groups = lists = products = null; }
  const sig = lists && groups.map((g, i) => g.groupId + ':' + new Set(lists[i].results.map((p) => p.productId)).size).sort().join('|');
  const fresh = meta.rb.cardsAt && Date.now() - Date.parse(meta.rb.cardsAt) < RB_REFRESH_DAYS * 864e5;
  if (!full && db.rb.cards.length && fresh && sig === meta.rb.groupsSig) {
    cards = db.rb.cards.map((c) => ({ ...c })); reused = true;
  } else try {
    st.step = 'Riftcodex (nouvelles cartes)…'; st.pct = 10;
    const first = await codex('size=100&page=1');
    const pages = first.pages;
    const results = new Array(pages);
    // pages demandées 5 par 5 en parallèle
    results[0] = first.items;
    let done = 1;
    for (let i = 1; i < pages; i += 5) {
      await Promise.all(Array.from({ length: Math.min(5, pages - i) }, (_, k) => codex(`size=100&page=${i + k + 1}`).then((r) => {
        results[i + k] = r.items; done++;
        st.step = `Riftcodex (${done}/${pages} pages)…`; st.pct = 10 + Math.round((done / pages) * 65);
      })));
    }
    for (const c of results.flat()) {
        const md = c.metadata || {};
        cards.push({
          id: c.riftbound_id || c.id, n: c.name, s: (c.set && c.set.set_id) || '', sn: (c.set && c.set.label) || '',
          cn: String(c.collector_number ?? ''), num: c.collector_number, r: (c.classification && c.classification.rarity) || '',
          ty: (c.classification && c.classification.type) || '', dom: (c.classification && c.classification.domain) || [],
          img: (c.media && c.media.image_url) || '', tcg: c.tcgplayer_id || '',
          v: (c.name.match(/\(([^)]*)\)\s*$/) || [])[1] || (md.signature ? 'Signature' : md.alternate_art ? 'Alt Art' : md.overnumbered ? 'Overnumbered' : ''),
        });
    }
    meta.rb.groupsSig = sig; meta.rb.cardsAt = new Date().toISOString();
  } catch (e) {
    console.warn('Riftcodex indisponible, repli sur la galerie Riot :', e.message);
    cards = [];
  }

  // noms français des extensions : repris de la base locale, la galerie Riot n'est relue qu'avec de nouvelles cartes
  const setFr = Object.fromEntries(db.rb.sets.map((x) => [x.code, x.fr]));
  const riotImg = {};
  if (!reused) try {
    st.step = 'Galerie officielle Riot…'; st.pct = 80;
    const items = await riotGallery('fr-fr');
    for (const it of items) {
      const sv = it.set && it.set.value;
      if (sv) setFr[sv.id] = sv.label;
      if (it.cardImage && it.cardImage.url) riotImg[it.id] = it.cardImage.url;
    }
    if (!cards.length) {
      for (const it of items) {
        const sv = (it.set && it.set.value) || {};
        cards.push({
          id: it.id, n: it.name, s: sv.id || '', sn: sv.label || '', cn: String(it.collectorNumber ?? ''), num: it.collectorNumber,
          r: (it.rarity && it.rarity.value && it.rarity.value.id) || '',
          ty: ((it.cardType && it.cardType.type) || []).map((t) => t.id).join(' '),
          dom: ((it.domain && it.domain.values) || []).map((d) => d.label),
          img: (it.cardImage && it.cardImage.url) || '', tcg: '', v: '',
        });
      }
    }
  } catch (e) {
    if (!cards.length) throw e;
    console.warn('Galerie Riot ignorée :', e.message);
  }
  if (!cards.length) throw new Error('Aucune source Riftbound disponible');
  cards = cards.filter((c) => !c.dg); // promos riftbound.gg : recréées plus bas à chaque synchro
  if (products) cards = mergeTcg(cards, groups, products);
  // images des cartes venues de TCGplayer (souvent absentes) : officielle Riot, sinon dot.gg (lié par id TCGplayer),
  // sinon image TCGplayer, sinon celle d'une autre version de la même carte
  const weak = (c) => !c.img || /tcgplayer-cdn/.test(c.img);
  // promos : Riftcodex/Riot donnent souvent l'image de la carte normale (sans tampon PROMO) → image partagée
  const seenImg = {};
  for (const c of cards) if (c.img) seenImg[c.img] = (seenImg[c.img] || 0) + 1;
  const shared = (c) => /^(OPP|PR|JDG)$/.test(c.s) && c.img && seenImg[c.img] > 1;
  // dot.gg (riftbound.gg) : images de secours et prix Cardmarket
  let dg = [];
  try { dg = await getJSON('https://api.dotgg.gg/cgfw/getcards?game=riftbound'); } catch (e) { console.warn('dot.gg :', e.message); }
  if (cards.some((c) => weak(c) || shared(c))) {
    const byTcg = new Map();
    for (const x of dg) for (const m of String(x.marketIds || '').split(/\D+/)) if (m && x.image) byTcg.set(m, x.image);
    const byName = new Map(cards.filter((c) => !weak(c)).map((c) => [rbBase(c.n), c.img]));
    // jetons recto-verso : dot.gg écrit parfois les faces dans l'autre ordre (« Buff // Reflection »)
    const nk = (n) => rbBase(n).replace(/ - /, ', ').toLowerCase().split(' // ').sort().join(' // ');
    const dgName = new Map(dg.filter((x) => x.image).map((x) => [nk(x.name), x.image]));
    const dup = cards.filter(shared);
    for (const c of cards.filter(weak)) c.img = riotImg[c.id] || byTcg.get(String(c.tcg)) || c.img || byName.get(rbBase(c.n)) || dgName.get(nk(c.n)) || '';
    for (const c of dup) c.img = byTcg.get(String(c.tcg)) || c.img; // dot.gg : image propre à cette impression
  }

  // Prix : export quotidien TCGplayer (tcgcsv.com, catégorie 89 = Riftbound), en USD,
  // converti en euros au taux du jour de la BCE pour être comparable aux prix Magic (Cardmarket).
  st.step = 'Prix TCGplayer…'; st.pct = 88;
  try {
    const xml = await (await fetch('https://www.ecb.europa.eu/stats/eurofxref/eurofxref-daily.xml', { headers: { 'User-Agent': UA['User-Agent'] } })).text();
    const usdPerEur = Number((/currency='USD' rate='([\d.]+)'/.exec(xml) || [])[1]) || meta.rb.usdPerEur || 1.08;
    meta.rb.usdPerEur = usdPerEur;
    const price = {}, rel = {};
    if (!lists) throw new Error('prix TCGplayer indisponibles');
    groups.forEach((g, gi) => {
      rel[g.abbreviation] = (g.publishedOn || '').slice(0, 10); // date de sortie de l'extension (ordre chronologique)
      for (const p of lists[gi].results) {
        const v = p.marketPrice ?? p.midPrice;
        if (v == null) continue;
        const o = (price[p.productId] = price[p.productId] || {});
        o[p.subTypeName === 'Foil' ? 'f' : 'n'] = +(v / usdPerEur).toFixed(2);
      }
    });
    for (const c of cards) {
      c.rel = rel[c.s] || '';
      const p = c.tcg && price[c.tcg];
      if (p) { c.eur = p.n ?? p.f ?? null; c.eurf = p.f ?? null; }
    }
  } catch (e) { console.warn('Prix Riftbound ignorés :', e.message); }
  // Identifiant riftbound.gg de chaque impression (c.gg) : CardId de l'export CSV et source du prix Cardmarket.
  // Promos : notre « opp-094-167 » n'existe pas chez eux (« RAD-094-P ») ; exporter un id inconnu fait compter
  // la carte de base. Lien par id TCGplayer, seulement s'il est unique chez dot.gg et que le nom concorde.
  const ggId = (id) => { const m = /^([a-z0-9]+)-([^-*]+)(\*)?(?:-\d+)?$/i.exec(id || ''); return m ? m[1].toUpperCase() + '-' + m[2] + (m[3] ? '-STAR' : '') : id; };
  const cmOf = (x) => { const n = +x.cmPrice > 0 ? +x.cmPrice : null, f = +x.cmFoilPrice > 0 ? +x.cmFoilPrice : null; return n || f ? { n, f } : null; };
  const same = (n) => rbBase(n).replace(/ - /g, ', ').toLowerCase().split(' // ').sort().join(' // ');
  const dgById = new Map(dg.map((x) => [x.id.toLowerCase(), x])), dgByTcg = {};
  for (const x of dg) for (const m of new Set(String(x.marketIds || '').split(/\D+/))) if (m) (dgByTcg[m] = dgByTcg[m] || []).push(x);
  let cm = 0, linked = 0;
  const lost = [];
  const named = (c, x) => (same(x.name) + ',').startsWith(same(c.n) + ',');
  for (const c of cards) {
    // nom concordant ; dot.gg ajoute parfois un suffixe (« Annie - Dark Child - Starter »)
    const hits = ((c.tcg && dgByTcg[c.tcg]) || []).filter((x) => named(c, x));
    let promoHits = RB_PROMO.test(c.s) ? hits.filter((x) => x.promo === '1') : [];
    // jetons « Bird // Brush » : même produit TCGplayer chez Secret Garden (SGN-T01-P) et Unleashed (UNL-T02-P) → numéro
    if (promoHits.length > 1) promoHits = promoHits.filter((x) => (/^[^-]+-([^-]+)/.exec(x.id) || [])[1].toLowerCase() === String(c.cn).toLowerCase());
    const x = (!RB_PROMO.test(c.s) && dgById.get(ggId(c.id).toLowerCase())) ||
      (hits.length === 1 ? hits[0] : promoHits.length === 1 ? promoHits[0] : null) ||
      // promo rangée dans l'extension par TCGplayer (runes « RAD-R01b » = « RAD-R01b-P » Nexus Night chez dot.gg)
      ((p) => p && (same(p.name) + ',').startsWith(same(c.n) + ',') ? p : null)(dgById.get(ggId(c.id).toLowerCase() + '-p'));
    if (x) { c.gg = x.id; linked++; } else { delete c.gg; if (RB_PROMO.test(c.s)) lost.push(c.id); }
    // impression qui n'existe qu'en foil (ou qu'en normal) : riftbound.gg refuse l'autre fini
    const only = x && (+x.hasFoil && !+x.hasNormal ? 'foil' : +x.hasNormal && !+x.hasFoil ? 'normal' : '');
    if (only) c.only = only; else delete c.only;
    const p = x && cmOf(x);
    if (p) { c.eur = p.n ?? p.f; c.eurf = p.f; c.pcm = 1; cm++; } else delete c.pcm;
  }
  // même produit TCGplayer listé deux fois par Riftcodex (« pr-246a » et « pr-246b ») : une seule promo
  const twin = new Set();
  cards = cards.filter((c) => {
    const k = RB_PROMO.test(c.s) && c.gg && c.gg + '|' + c.tcg;
    if (!k) return true;
    if (twin.has(k)) return false;
    twin.add(k); return true;
  });
  // promos connues de riftbound.gg mais absentes de TCGplayer/Riftcodex (Metal, éditions chinoises, Top 8…) : ajoutées,
  // rangées sous l'extension que donne le préfixe riftbound.gg (« RAD-038-P2 » : Radiance)
  const used = new Set(cards.filter((c) => c.gg).map((c) => c.gg.toLowerCase()));
  const relOf = {}, codes = new Set();
  for (const c of cards) { relOf[c.s] = relOf[c.s] || c.rel || ''; if (!RB_PROMO.test(c.s)) codes.add(c.s); }
  const psOf = (gg) => (codes.has((gg || '').split('-')[0]) ? gg.split('-')[0] : '');
  for (const c of cards) if (RB_PROMO.test(c.s)) { const ps = psOf(c.gg); if (ps) c.ps = ps; else delete c.ps; }
  const opp = cards.find((c) => c.s === 'OPP') || {};
  let addedGg = 0;
  for (const x of dg) {
    if (x.promo !== '1' || used.has(x.id.toLowerCase())) continue;
    const cn = (/^[^-]+-([^-]+)/.exec(x.id) || [])[1] || '', ps = psOf(x.id);
    const c = {
      id: 'opp-' + x.id.toLowerCase(), n: (x.name_normal || rbBase(x.name)).replace(/^([^,(]+?) - /, '$1, '),
      s: 'OPP', sn: opp.sn || 'Promos', cn, num: parseInt(cn, 10) || cn, r: 'Promo', ty: (x.type || [])[0] || '',
      dom: x.color || [], img: x.image || '', tcg: String(x.marketIds || '').split(/\D+/)[0] || '',
      v: (x.name.match(/\(([^)]*)\)\s*$/) || [])[1] || '', rel: relOf[ps] || '', gg: x.id, dg: 1, ...(ps ? { ps } : {}),
    };
    const only = +x.hasFoil && !+x.hasNormal ? 'foil' : +x.hasNormal && !+x.hasFoil ? 'normal' : '';
    if (only) c.only = only;
    const p = cmOf(x);
    if (p) { c.eur = p.n ?? p.f; c.eurf = p.f; c.pcm = 1; }
    cards.push(c); addedGg++;
  }
  // Promos : vrai scan TCGplayer (tampon PROMO visible) ; dot.gg reprend souvent l'image de la carte de base.
  // Seulement si le produit TCGplayer n'est pas partagé (Top 8 / Champion sous un même produit : tampons différents).
  const tcgImg = {}, tcgN = {};
  if (products) for (const r of products) for (const p of r.results) if (p.imageCount && p.imageUrl) tcgImg[p.productId] = p.imageUrl.replace('_200w', '_in_1000x1000');
  for (const c of cards) if (c.tcg) tcgN[c.tcg] = (tcgN[c.tcg] || 0) + 1;
  let stamped = 0;
  for (const c of cards) {
    delete c.nostamp;
    const promo = RB_PROMO.test(c.s) || (c.gg && (dgById.get(c.gg.toLowerCase()) || {}).promo === '1');
    if (promo && tcgN[c.tcg] === 1 && tcgImg[c.tcg]) { c.img = tcgImg[c.tcg]; stamped++; }
  }
  delete meta.rb.fp; // ancien cache d'empreintes d'images (logo PROMO dessiné, abandonné)
  console.log(`Riftbound : ${linked}/${cards.length} liées à riftbound.gg, ${cm} prix Cardmarket, ${addedGg} promos ajoutées depuis riftbound.gg, ${stamped} scans promo TCGplayer, promos non liées : ${lost.join(' ') || 'aucune'}`);

  const before = new Set(db.rb.cards.map((c) => c.id));
  const added = before.size ? cards.filter((c) => !before.has(c.id)).length : cards.length;
  const sets = {};
  for (const c of cards) {
    sets[c.s] = sets[c.s] || { code: c.s, name: c.sn, fr: setFr[c.s] || '', n: 0 };
    sets[c.s].n++;
  }
  db.rb.cards = cards;
  db.rb.sets = Object.values(sets);
  await writeJSON('rb-cards.json', cards);
  await writeJSON('rb-sets.json', db.rb.sets);
  return added;
}

async function runSync(game, full) {
  const st = sync[game];
  if (st.running) return;
  Object.assign(st, { running: true, error: null, step: 'Démarrage…', pct: 0 });
  try {
    const added = game === 'mtg' ? await syncMtg(full) : await syncRb(full);
    meta[game].last = new Date().toISOString();
    meta[game].added = added;
    await writeJSON('meta.json', meta);
    reindex();
    Object.assign(st, { step: 'Terminé', pct: 100 });
  } catch (e) {
    console.error('Synchro', game, e);
    st.error = e.message;
  } finally {
    st.running = false;
  }
}
// Mise à jour automatique des deux jeux à chaque lancement de l'app (une seule fois par lancement)
const autoDone = {};
function autoSync(game) {
  if (autoDone[game]) return;
  autoDone[game] = true;
  runSync(game, false);
}

// ---------- HTTP ----------
const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.svg': 'image/svg+xml', '.png': 'image/png', '.ico': 'image/x-icon', '.json': 'application/json', '.woff2': 'font/woff2', '.woff': 'font/woff' };
function send(res, code, body) {
  res.writeHead(code, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
  res.end(JSON.stringify(body));
}
function readBody(req) {
  return new Promise((resolve, reject) => {
    let s = '';
    req.on('data', (d) => { s += d; if (s.length > 5e6) req.destroy(); });
    req.on('end', () => { try { resolve(s ? JSON.parse(s) : {}); } catch (e) { reject(e); } });
    req.on('error', reject);
  });
}
function status(game) {
  return { ...sync[game], last: meta[game].last || null, added: meta[game].added || 0, count: db[game].cards.length };
}
const indexCache = {};
function gameIndex(game) {
  // liste légère pour la reconnaissance côté navigateur
  const key = game + (meta[game].last || '');
  if (indexCache.key === key) return indexCache.value;
  let value;
  if (game === 'mtg') {
    // édition par défaut : la plus récente d'une extension "normale" (pas The List, promo, Secret Lair…)
    const MAIN = new Set(['core', 'expansion', 'masters', 'draft_innovation', 'commander', 'starter', 'funny']);
    const setType = Object.fromEntries(db.mtg.sets.map((s) => [s.code, s.st]));
    const rank = (c) => (MAIN.has(setType[c.s]) && /^\d+$/.test(c.cn) ? '1' : '0') + (c.rel || '');
    const seen = new Map();
    for (const c of db.mtg.cards) {
      const prev = seen.get(c.oid);
      if (!prev || rank(c) > rank(prev)) seen.set(c.oid, c);
    }
    value = {
      // 5e colonne : popularité 0..1 d'après le rang EDHREC (1 = très jouée)
      names: [...seen.values()].map((c) => [c.oid, c.n, db.mtg.fr[c.oid] || '', c.id, c.er ? +Math.max(0, 1 - Math.log(c.er) / Math.log(30000)).toFixed(2) : 0]),
      sets: db.mtg.sets.map((s) => [s.code, s.name, '', s.icon]),
    };
  } else {
    const seen = new Map();
    // version par défaut : sans variante, hors promos
    const rank = (c) => (c.v ? 0 : 2) + (/^(PR|OPP|JDG)$/.test(c.s) ? 0 : 1);
    for (const c of db.rb.cards) { const b = rbBase(c.n); if (!seen.has(b) || rank(c) > rank(seen.get(b))) seen.set(b, c); }
    value = { names: [...seen.entries()].map(([b, c]) => [b, b, '', c.id]), sets: db.rb.sets.map((s) => [s.code, s.name, s.fr, '']) };
  }
  value.pick = setPicker(game);
  indexCache.key = key; indexCache.value = value;
  return value;
}
function withCard(game, e) { return { ...e, card: byId[game + ':' + e.id] || e.card || null }; }

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, 'http://localhost');
  const parts = url.pathname.split('/').filter(Boolean);
  try {
    if (parts[0] === 'api') {
      const game = parts[1];
      if (!GAMES.includes(game)) return send(res, 404, { error: 'jeu inconnu' });
      const action = parts[2];

      if (action === 'status') return send(res, 200, status(game));
      if (action === 'sync' && req.method === 'POST') {
        if (url.searchParams.get('auto')) autoSync(game); else runSync(game, url.searchParams.get('full') === '1');
        return send(res, 200, status(game));
      }
      if (action === 'index') return send(res, 200, gameIndex(game));
      if (action === 'random') {
        // carte rare/mythique au hasard, pour les illustrations d'ambiance
        const cards = db[game].cards;
        for (let i = 0; i < 60 && cards.length; i++) {
          const c = cards[Math.floor(Math.random() * cards.length)];
          if (c.img && /^(mythic|rare|Epic|Showcase)$/.test(c.r) && !/token|emblem|card/i.test(c.ty)) return send(res, 200, c);
        }
        return send(res, 200, cards[0] || null);
      }
      if (action === 'legend') {
        // illustration d'accueil : créature légendaire (Magic) ou légende (Riftbound), hors cartes déjà montrées récemment
        const key = (c) => (game === 'mtg' ? c.oid : rbBase(c.n));
        const not = new Set((url.searchParams.get('not') || '').split('|').filter(Boolean));
        const isLegend = game === 'mtg' ? (c) => !db.mtg.ub.has(c.oid) && /^Legendary\b.*\bCreature\b/.test(c.ty) && !/token/i.test(c.ty) : (c) => c.ty === 'Legend';
        // Magic : illustration de base uniquement (extension normale, cadre classique, pas de variante)
        const MAIN = new Set(['core', 'expansion', 'masters', 'draft_innovation', 'commander', 'starter']);
        const setType = game === 'mtg' && Object.fromEntries(db.mtg.sets.map((x) => [x.code, x.st]));
        const base = game === 'mtg' ? (c) => !c.alt && MAIN.has(setType[c.s]) : () => true;
        const pool = db[game].cards.filter((c) => c.img && isLegend(c) && base(c));
        const fresh = pool.filter((c) => !not.has(key(c)));
        const list = fresh.length ? fresh : pool;
        const c = list[Math.floor(Math.random() * list.length)] || null;
        return send(res, 200, c && { ...c, key: key(c) });
      }
      if (action === 'prints') {
        // toutes les impressions d'une carte (Magic : par oracle id, Riftbound : par nom)
        const key = decodeURIComponent(parts[3] || '');
        const list = db[game].cards.filter((c) => (game === 'mtg' ? c.oid === key : rbBase(c.n) === key));
        // ordre chronologique de sortie (la plus récente d'abord), sans date en dernier
        const promo = (c) => +/^(PR|OPP|JDG)$/.test(c.s); // à date égale, promos Riftbound après la version de base
        list.sort((a, b) => (b.rel || '0000').localeCompare(a.rel || '0000') || promo(a) - promo(b) || String(a.cn).localeCompare(String(b.cn), undefined, { numeric: true }));
        return send(res, 200, list);
      }
      if (action === 'lookup') {
        // extension + numéro
        const set = (url.searchParams.get('set') || '').toLowerCase();
        const num = (url.searchParams.get('num') || '').toLowerCase().replace(/^0+(?=\d)/, '');
        const parent = set.startsWith('promo:') && set.slice(6); // promos d'une extension (Riftbound)
        const inSet = parent ? (c) => rbParent(c).toLowerCase() === parent : (c) => c.s.toLowerCase() === set;
        const list = db[game].cards.filter((c) => inSet(c) &&
          (String(c.cn).toLowerCase().replace(/^0+(?=\d)/, '') === num || String(c.cn).toLowerCase().replace(/^0+/, '').replace(/[^0-9]+$/, '') === num));
        list.sort((a, b) => (a.v ? 1 : 0) - (b.v ? 1 : 0) || String(a.cn).length - String(b.cn).length);
        return send(res, 200, list);
      }
      if (action === 'collection') {
        const col = collections[game];
        if (req.method === 'GET') return send(res, 200, col.map((e) => withCard(game, e)));
        if (req.method === 'POST') {
          // { id, delta, foil, lang, cond } — ajoute / retire des exemplaires
          const b = await readBody(req);
          const card = byId[game + ':' + b.id];
          if (!card) return send(res, 400, { error: 'carte inconnue' });
          // fini imposé quand la carte n'existe qu'en foil ou qu'en normal (Riftbound : c.only ; Magic : c.fin Scryfall)
          const only = card.only || (card.fin ? (!card.fin.includes('nonfoil') ? 'foil' : card.fin.length === 1 ? 'normal' : '') : '');
          const foil = only ? only === 'foil' : !!b.foil, lang = b.lang || (game === 'mtg' ? 'fr' : 'en'), cond = b.cond || 'NM';
          const key = [b.id, foil ? 1 : 0, lang, cond].join('|');
          let e = col.find((x) => x.key === key);
          if (!e) { e = { key, id: b.id, qty: 0, foil, lang, cond, added: new Date().toISOString(), card }; col.unshift(e); }
          e.card = card; // copie conservée : la carte reste lisible même si elle disparaît de la base
          e.qty = Math.max(0, e.qty + (Number(b.delta) || 0));
          if (b.set === true) e.qty = Math.max(0, Number(b.qty) || 0);
          if (e.qty === 0) col.splice(col.indexOf(e), 1);
          await writeJSON(`collection-${game}.json`, col);
          return send(res, 200, { entry: e.qty ? withCard(game, e) : null, key });
        }
        if (req.method === 'DELETE') {
          // « Détruire ma collection » : copie de secours horodatée dans data/backups, puis collection vidée
          if (col.length) {
            await fs.promises.mkdir(path.join(DATA, 'backups'), { recursive: true });
            const stamp = new Date().toISOString().replace(/[:.]/g, '-');
            await fs.promises.writeFile(path.join(DATA, 'backups', `collection-${game}-${stamp}.json`), JSON.stringify(col));
          }
          col.length = 0;
          await writeJSON(`collection-${game}.json`, col);
          return send(res, 200, []);
        }
        if (req.method === 'PATCH') {
          // modifie foil / langue / état d'une ligne (fusionne si la ligne cible existe)
          const b = await readBody(req);
          const e = col.find((x) => x.key === b.key);
          if (!e) return send(res, 404, { error: 'ligne inconnue' });
          const foil = b.foil ?? e.foil, lang = b.lang ?? e.lang, cond = b.cond ?? e.cond;
          const key = [e.id, foil ? 1 : 0, lang, cond].join('|');
          const other = col.find((x) => x.key === key && x !== e);
          if (other) { other.qty += e.qty; col.splice(col.indexOf(e), 1); }
          else Object.assign(e, { key, foil, lang, cond });
          await writeJSON(`collection-${game}.json`, col);
          return send(res, 200, col.map((x) => withCard(game, x)));
        }
      }
      return send(res, 404, { error: 'route inconnue' });
    }

    // fichiers statiques
    // polices embarquées (aucune dépendance à Google Fonts)
    const FONTS = path.join(ROOT, 'node_modules', '@fontsource');
    const fontReq = url.pathname.startsWith('/fonts/');
    const base = fontReq ? FONTS : PUBLIC;
    let p = path.normalize(path.join(base, decodeURIComponent(fontReq ? url.pathname.slice(6) : url.pathname)));
    if (!p.startsWith(base)) return send(res, 403, { error: 'interdit' });
    if (url.pathname === '/' || !path.extname(p)) p = path.join(PUBLIC, 'index.html');
    const data = await fsp.readFile(p);
    res.writeHead(200, { 'Content-Type': MIME[path.extname(p)] || 'application/octet-stream' });
    res.end(data);
  } catch (e) {
    if (e.code === 'ENOENT') return send(res, 404, { error: 'introuvable' });
    console.error(e);
    send(res, 500, { error: e.message });
  }
});

module.exports = server;
server.listen(PORT, '127.0.0.1', () => {
  console.log(`Card Collector prêt : http://localhost:${PORT}`);
  GAMES.forEach(autoSync);
});
