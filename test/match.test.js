// Auto-test du moteur de correspondance : node test/match.test.js
// Utilise la vraie base locale (data/) : lancer après une première synchro.
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const M = require('../public/match.js');
const data = (f) => JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'data', f), 'utf8'));

// --- nombres ---
assert.strictEqual(M.wordsToDigits('deux cent trente quatre'), '234');
assert.strictEqual(M.wordsToDigits('quatre-vingt-dix-sept'), '97');
assert.strictEqual(M.wordsToDigits('soixante et onze'), '71');
assert.strictEqual(M.wordsToDigits('one hundred twelve'), '112');
assert.deepStrictEqual(M.parseSetNumber('D M U 203'), { setText: 'dmu', num: '203' });
assert.deepStrictEqual(M.parseSetNumber('Origins numéro douze'), { setText: 'origins', num: '12' });

// --- Magic : noms prononcés avec l'accent français (transcriptions type fr-FR) ---
const fr = data('mtg-fr.json');
const seen = new Map();
for (const c of data('mtg-cards.json')) if (!seen.has(c.oid)) seen.set(c.oid, [c.oid, c.n, fr[c.oid] || '', c.id]);
const mtg = M.buildIndex([...seen.values()]);
const mtgCases = [
  [['laïtning bolt', 'light ning bolt'], 'Lightning Bolt'],
  [['counter spell'], 'Counterspell'],
  [['sol ring'], 'Sol Ring'],
  [['sordz tou plauchères', 'swords to plowshare'], 'Swords to Plowshares'],
  [['bœrdz of paradaïze', 'birds of paradise'], 'Birds of Paradise'],
  [['oiseau de paradis'], 'Birds of Paradise'],
  [['llanowar elfe', 'lanowar elves'], 'Llanowar Elves'],
  [['rhystic studdy', 'ristic study'], 'Rhystic Study'],
  [['foudre'], 'Lightning Bolt'], // nom FR
  [['contresort'], 'Counterspell'],
  [['chinesse thoraxe', 'thrasios'], 'Thrasios, Triton Hero'],
];
let fails = 0;
for (const [alts, want] of mtgCases) {
  const res = M.search(mtg, alts, 5).map((r) => r.entry[1]);
  const ok = res.slice(0, 3).includes(want);
  if (!ok) fails++;
  console.log(ok ? 'OK ' : 'KO ', alts[0].padEnd(24), '→', res.slice(0, 3).join(' | '));
}
const sets = data('mtg-sets.json').map((s) => [s.code, s.name, '']);
assert.strictEqual(M.matchSet(sets, 'dmu').set[0], 'dmu');
assert.strictEqual(M.matchSet(sets, 'dominaria united').set[0], 'dmu');

// --- Riftbound ---
const rbCards = data('rb-cards.json');
const rb = M.buildIndex([...new Map(rbCards.map((c) => { const b = c.n.replace(/\s*\([^)]*\)\s*$/, ''); return [b, [b, b, '', c.id]]; })).values()]);
for (const [alts, want] of [[['jinx loose canon', 'jinx lose cannon'], 'Jinx, Loose Cannon'], [['affectionate poro'], 'Affectionate Poro'], [['dirwing'], 'Direwing']]) {
  const res = M.search(rb, alts, 5).map((r) => r.entry[1]);
  const ok = res.slice(0, 3).some((n) => n.startsWith(want));
  if (!ok) fails++;
  console.log(ok ? 'OK ' : 'KO ', alts[0].padEnd(24), '→', res.slice(0, 3).join(' | '));
}
const rbSets = data('rb-sets.json').map((s) => [s.code, s.name, s.fr]);
assert.strictEqual(M.matchSet(rbSets, 'armes spirituelles').set[0], 'SFD');

console.log(fails ? `${fails} échec(s)` : 'Tous les tests passent');
process.exit(fails ? 1 : 0);
