// Vérifie les exports CSV : node test/csv.test.js
const assert = require('assert');
const { formats, build, ggId } = require('../public/csv.js');
const mtg = require('../data/mtg-cards.json');
const rb = require('../data/rb-cards.json');
const list = (d) => d.cards || d;

assert.strictEqual(ggId('ogn-307*-298'), 'OGN-307-STAR');
assert.strictEqual(ggId('ogn-039a-298'), 'OGN-039a');
assert.strictEqual(ggId('unl-121-219'), 'UNL-121');
assert.strictEqual(ggId('sfd-t03'), 'SFD-t03');

const added = '2026-11-17T10:20:30.123Z';
const bolt = list(mtg).find((c) => c.n === 'Lightning Bolt' && c.s === '2x2');
const mtgE = [{ qty: 2, foil: false, lang: 'fr', cond: 'NM', added, card: bolt, fr: 'Foudre' }];
const mox = build(formats.mtg.find((f) => f.id === 'moxfield'), mtgE, ';').split('\r\n');
assert.strictEqual(mox[0], 'Count,Tradelist Count,Name,Edition,Condition,Language,Foil,Tags,Last Modified,Collector Number,Alter,Proxy,Purchase Price');
assert.strictEqual(mox[1], `2,0,Lightning Bolt,2x2,Near Mint,French,,,2026-11-17 10:20:30.123000,${bolt.cn},False,False,`);

const vi = list(rb).filter((c) => /^Vi, Piltover Enforcer/.test(c.n));
const sig = vi.find((c) => c.v === 'Signature'), base = vi.find((c) => !c.v);
const rbE = [
  { qty: 1, foil: false, lang: 'en', cond: 'NM', added, card: base },
  { qty: 2, foil: true, lang: 'en', cond: 'NM', added, card: base },
  { qty: 1, foil: true, lang: 'fr', cond: 'LP', added, card: sig },
];
const gg = build(formats.rb.find((f) => f.id === 'riftboundgg'), rbE, ';').split('\r\n');
assert.strictEqual(gg[0], 'CardId,Normal,Foil,Name,Set');
// UNL-187 n'existe qu'en foil : l'exemplaire saisi « normal » part dans la colonne Foil
assert.strictEqual(base.only, 'foil');
assert.strictEqual(gg[1], `${ggId(base.id)},0,3,"Vi, Piltover Enforcer",${base.s.toUpperCase()}`);
assert.strictEqual(gg[2], `${ggId(sig.id)},0,1,"Vi, Piltover Enforcer",${sig.s.toUpperCase()}`);

// une promo garde son propre CardId riftbound.gg (« RAD-094-P ») : jamais fusionnée avec la carte de base
const rbBy = (id) => list(rb).find((c) => c.id === id);
const promoGg = build(formats.rb.find((f) => f.id === 'riftboundgg'), [
  { qty: 3, foil: false, lang: 'en', cond: 'NM', added, card: rbBy('rad-094-167') },
  { qty: 3, foil: true, lang: 'en', cond: 'NM', added, card: rbBy('opp-094-167') },
], ',').split('\r\n');
assert.strictEqual(promoGg[1], 'RAD-094,3,0,Explosimian,RAD');
assert.strictEqual(promoGg[2], 'RAD-094-P,0,3,Explosimian,RAD');

// chaque format produit un en-tête + une ligne par entrée sans planter
for (const [g, e] of [['mtg', mtgE], ['rb', rbE]]) for (const f of formats[g]) {
  const out = build(f, e, ',');
  assert.ok(out.trim().length, f.id);
  console.log(`--- ${g}/${f.id}\n${out.replace(/^﻿/, '').trim()}`);
}
console.log('CSV OK');
