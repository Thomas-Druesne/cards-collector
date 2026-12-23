// Démo en ligne : assemble une version 100 % navigateur dans dist-web/ (publiée sur la branche gh-pages).
// Usage : node scripts/build-web.js — utilise la base de cartes de data/, jamais la collection personnelle.
const fs = require('fs'), path = require('path'), zlib = require('zlib'), Module = require('module');
const ROOT = path.join(__dirname, '..'), OUT = path.join(ROOT, 'dist-web');

// fonctions de server.js réutilisées telles quelles, sans démarrer le serveur ni la synchro
const file = path.join(ROOT, 'server.js'), mod = new Module(file, module);
mod.filename = file; mod.paths = module.paths;
const src = fs.readFileSync(file, 'utf8'), cut = src.indexOf('module.exports = server;');
if (cut < 0) throw new Error('server.js a changé : repère « module.exports = server; » introuvable');
mod._compile(src.slice(0, cut) + 'module.exports = { db, meta, gameIndex, rbParent, rbBase };', file);
const { db, meta, gameIndex, rbParent, rbBase } = mod.exports;
if (!db.mtg.cards.length || !db.rb.cards.length) throw new Error('Base de cartes vide : lancez l’app une fois avant');

fs.rmSync(OUT, { recursive: true, force: true });
fs.mkdirSync(path.join(OUT, 'data'), { recursive: true });
const write = (name, v) => fs.writeFileSync(path.join(OUT, 'data', name + '.json.gz'), zlib.gzipSync(JSON.stringify(v), { level: 9 }));

// ----- Magic, en tables compactes -----
const table = () => { const m = new Map(), list = []; return { list, of: (k, v = k) => { if (!m.has(k)) { m.set(k, list.length); list.push(v); } return m.get(k); } }; };
const sets = table(), rar = table(), rels = table(), oracle = table(), idx = gameIndex('mtg');
const ts = (u) => (u ? u.split('?')[1] || '1' : '');
const pos = new Map(db.mtg.cards.map((c, i) => [c.id, i])), info = new Map(idx.names.map((n) => [n[0], n]));
const cards = db.mtg.cards.map((c) => {
  const [, n, fr, def, pop] = info.get(c.oid);
  return [c.id, oracle.of(c.oid, [c.oid, n, c.ty, c.col.join(''), fr, pos.get(def), pop]), sets.of(c.s, [c.s, c.sn]), c.cn, rar.of(c.r), rels.of(c.rel),
    ['nonfoil', 'foil', 'etched'].reduce((b, f, i) => b | (c.fin.includes(f) ? 1 << i : 0), 0), ts(c.img), ts(c.back), c.eur, c.eurf, c.usd, c.usdf, c.tcg, c.rot || 0];
});
write('mtg', { cards, oracle: oracle.list, sets: sets.list, rar: rar.list, rels: rels.list, isets: idx.sets, pick: idx.pick, last: meta.mtg.last });

// ----- Riftbound -----
write('rb', { cards: db.rb.cards.map((c) => ({ ...c, parent: rbParent(c) })), index: gameIndex('rb'), last: meta.rb.last });

// ----- illustrations d'accueil : petit échantillon, pour ne pas charger toute la base Magic d'entrée -----
const MAIN = new Set(['core', 'expansion', 'masters', 'draft_innovation', 'commander', 'starter']);
const type = Object.fromEntries(db.mtg.sets.map((s) => [s.code, s.st]));
const legends = db.mtg.cards.filter((c) => c.img && !c.alt && MAIN.has(type[c.s]) && !db.mtg.ub.has(c.oid) && /^Legendary\b.*\bCreature\b/.test(c.ty) && !/token/i.test(c.ty));
const step = Math.max(1, Math.floor(legends.length / 300));
write('home', {
  mtg: legends.filter((c, i) => i % step === 0).map((c) => ({ img: c.img, key: c.oid })),
  rb: db.rb.cards.filter((c) => c.img && c.ty === 'Legend').map((c) => ({ img: c.img, key: rbBase(c.n) })),
});

// ----- interface -----
const PUB = path.join(ROOT, 'public');
fs.cpSync(path.join(PUB, 'assets'), path.join(OUT, 'assets'), { recursive: true });
for (const f of ['match.js', 'csv.js']) fs.copyFileSync(path.join(PUB, f), path.join(OUT, f));
for (const f of ['web-api.js', 'web-mic.js']) fs.copyFileSync(path.join(ROOT, 'web', f), path.join(OUT, f));
const swap = (text, pairs) => pairs.reduce((t, [a, b]) => { if (!t.includes(a)) throw new Error('Texte introuvable : ' + a); return t.replace(a, () => b); }, text);
fs.writeFileSync(path.join(OUT, 'app.js'), swap(fs.readFileSync(path.join(PUB, 'app.js'), 'utf8'), [
  ['<br>Une copie de secours sera gardée dans <code>data/backups</code>.', ''],
]));
const css = fs.readFileSync(path.join(PUB, 'styles.css'), 'utf8').replace(/url\(\/fonts\/([^)]+)\)/g, (m, p) => {
  fs.mkdirSync(path.join(OUT, 'fonts'), { recursive: true });
  fs.copyFileSync(path.join(ROOT, 'node_modules', '@fontsource', p), path.join(OUT, 'fonts', path.basename(p)));
  return `url(fonts/${path.basename(p)})`;
});
fs.writeFileSync(path.join(OUT, 'styles.css'), css + '\n/* démo en ligne : pas de synchro, la base est un instantané */\n#syncBtn{display:none}\n' + fs.readFileSync(path.join(ROOT, 'web', 'web.css'), 'utf8'));
fs.writeFileSync(path.join(OUT, 'index.html'), swap(fs.readFileSync(path.join(PUB, 'index.html'), 'utf8'), [
  ['<link rel="stylesheet" href="styles.css">', '<link rel="icon" href="assets/app.ico">\n<link rel="stylesheet" href="styles.css">'],
  ['<script src="match.js"></script>', '<script src="web-api.js"></script>\n<script src="match.js"></script>'],
  ['<script src="app.js"></script>', '<script src="app.js"></script>\n<script src="web-mic.js"></script>'],
]));
fs.writeFileSync(path.join(OUT, '.nojekyll'), '');
for (const f of fs.readdirSync(path.join(OUT, 'data'))) console.log(f, Math.round(fs.statSync(path.join(OUT, 'data', f)).size / 1024) + ' Ko');
