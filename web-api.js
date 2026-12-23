// Version navigateur (démo en ligne) : remplace le serveur local de server.js.
// Les cartes viennent d'un instantané (data/*.json.gz, généré par scripts/build-web.js),
// la collection du visiteur reste dans son navigateur (localStorage).
(() => {
  const SCRY = 'https://cards.scryfall.io/normal/';
  const rbBase = (n) => n.replace(/(\s*\([^)]*\))+\s*$/, '');
  const pickOne = (l) => l[Math.floor(Math.random() * l.length)] || null;
  const once = {};
  const memo = (k, fn) => once[k] || (once[k] = fn().catch((e) => { delete once[k]; throw e; }));

  async function gz(name, onPct) {
    const res = await realFetch(`data/${name}.json.gz`);
    if (!res.ok) throw new Error('Cartes indisponibles (' + res.status + ')');
    const total = Number(res.headers.get('content-length')) || 0;
    let got = 0;
    const count = new TransformStream({ transform(b, c) { got += b.length; if (onPct && total) onPct(Math.min(100, Math.round((got / total) * 100))); c.enqueue(b); } });
    return new Response(res.body.pipeThrough(count).pipeThrough(new DecompressionStream('gzip'))).json();
  }
  const progress = (p) => { if (document.body.dataset.view === 'game') document.querySelector('#gameSub').textContent = `Chargement des cartes… ${p} %`; };

  // base Magic : tables compactes → mêmes objets que le serveur
  const FIN = ['nonfoil', 'foil', 'etched'];
  const loaders = {
    mtg: () => memo('mtg', async () => {
      const d = await gz('mtg', progress);
      const cards = d.cards.map(([id, o, s, cn, r, rel, fin, ts, bts, eur, eurf, usd, usdf, tcg, rot]) => {
        const [oid, n, ty, col] = d.oracle[o], p = `${id[0]}/${id[1]}/${id}.jpg`;
        return { id, oid, n, ty, col: [...col], s: d.sets[s][0], sn: d.sets[s][1], cn, r: d.rar[r], rel: d.rels[rel],
          fin: FIN.filter((_, i) => fin & (1 << i)), img: ts ? `${SCRY}front/${p}?${ts}` : '', back: bts ? `${SCRY}back/${p}?${bts}` : '',
          eur, eurf, usd, usdf, tcg, ...(rot ? { rot: 1 } : {}) };
      });
      const names = d.oracle.map(([oid, n, , , fr, def, pop]) => [oid, n, fr, cards[def].id, pop]);
      return { cards, index: { names, sets: d.isets, pick: d.pick }, last: d.last };
    }),
    rb: () => memo('rb', () => gz('rb', progress)),
  };
  const game = async (g) => {
    const d = await loaders[g]();
    d.byId = d.byId || new Map(d.cards.map((c) => [c.id, c]));
    return d;
  };

  const colKey = (g) => 'web-collection-' + g;
  const readCol = (g) => { try { return JSON.parse(localStorage.getItem(colKey(g))) || []; } catch { return []; } };
  const saveCol = (g, col) => localStorage.setItem(colKey(g), JSON.stringify(col));

  // mêmes routes et mêmes réponses que server.js
  async function route(url, opts) {
    const u = new URL(url, 'http://x'), [, g, action, arg] = u.pathname.split('/').filter(Boolean), q = u.searchParams;
    const method = opts.method || 'GET', body = opts.body ? JSON.parse(opts.body) : {};
    if (action === 'legend') {
      const pool = (await memo('home', () => gz('home')))[g], not = new Set((q.get('not') || '').split('|'));
      const fresh = pool.filter((c) => !not.has(c.key));
      return pickOne(fresh.length ? fresh : pool);
    }
    const d = await game(g);
    const full = (e) => ({ ...e, card: d.byId.get(e.id) });
    if (action === 'status' || action === 'sync') return { running: false, last: d.last, added: 0, count: d.cards.length };
    if (action === 'index') return d.index;
    if (action === 'random') return pickOne(d.cards.filter((c) => c.img && /^(mythic|rare|Epic|Showcase)$/.test(c.r) && !/token|emblem|card/i.test(c.ty)));
    if (action === 'prints') {
      const key = decodeURIComponent(arg || ''), promo = (c) => +/^(PR|OPP|JDG)$/.test(c.s);
      return d.cards.filter((c) => (g === 'mtg' ? c.oid : rbBase(c.n)) === key)
        .sort((a, b) => (b.rel || '0000').localeCompare(a.rel || '0000') || promo(a) - promo(b) || String(a.cn).localeCompare(String(b.cn), undefined, { numeric: true }));
    }
    if (action === 'lookup') {
      const trim = (s) => String(s).toLowerCase().replace(/^0+(?=\d)/, ''), set = (q.get('set') || '').toLowerCase(), num = trim(q.get('num') || '');
      const parent = set.startsWith('promo:') && set.slice(6);
      return d.cards.filter((c) => (parent ? (c.parent || '').toLowerCase() === parent : c.s.toLowerCase() === set) &&
          (trim(c.cn) === num || trim(c.cn).replace(/[^0-9]+$/, '') === num))
        .sort((a, b) => (a.v ? 1 : 0) - (b.v ? 1 : 0) || String(a.cn).length - String(b.cn).length);
    }
    if (action === 'collection') {
      let col = readCol(g).filter((e) => d.byId.has(e.id));
      if (method === 'DELETE') { saveCol(g, []); return []; }
      if (method === 'POST') {
        const card = d.byId.get(body.id);
        if (!card) throw new Error('carte inconnue');
        const only = card.only || (card.fin ? (!card.fin.includes('nonfoil') ? 'foil' : card.fin.length === 1 ? 'normal' : '') : '');
        const foil = only ? only === 'foil' : !!body.foil, lang = body.lang || 'fr', cond = body.cond || 'NM';
        const key = [body.id, foil ? 1 : 0, lang, cond].join('|');
        let e = col.find((x) => x.key === key);
        if (!e) { e = { key, id: body.id, qty: 0, foil, lang, cond, added: new Date().toISOString() }; col.unshift(e); }
        e.qty = Math.max(0, e.qty + (Number(body.delta) || 0));
        if (!e.qty) col = col.filter((x) => x !== e);
        saveCol(g, col);
        return { entry: e.qty ? full(e) : null, key };
      }
      if (method === 'PATCH') {
        const e = col.find((x) => x.key === body.key);
        if (!e) throw new Error('ligne inconnue');
        const foil = body.foil ?? e.foil, lang = body.lang ?? e.lang, cond = body.cond ?? e.cond;
        const key = [e.id, foil ? 1 : 0, lang, cond].join('|'), other = col.find((x) => x.key === key && x !== e);
        if (other) { other.qty += e.qty; col = col.filter((x) => x !== e); } else Object.assign(e, { key, foil, lang, cond });
        saveCol(g, col);
      }
      return col.map(full);
    }
    throw new Error('route inconnue');
  }

  const realFetch = window.fetch.bind(window);
  window.fetch = async (url, opts = {}) => {
    if (typeof url !== 'string' || !url.startsWith('/api/')) return realFetch(url, opts);
    try { return new Response(JSON.stringify(await route(url, opts))); }
    catch (e) { return new Response(JSON.stringify({ error: e.message }), { status: 400 }); }
  };
})();
