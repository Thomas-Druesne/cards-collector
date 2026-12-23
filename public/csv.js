// Formats d'export CSV. Chaque format : colonnes + transformation d'une ligne de collection.
// e = { qty, foil, lang, cond, added, card:{ n, s, sn, cn, r, id, tcg, ... }, fr }
(function (root) {
  const LANG_NAME = { en: 'English', fr: 'French', de: 'German', it: 'Italian', es: 'Spanish', pt: 'Portuguese', ja: 'Japanese', zh: 'Chinese Simplified', ko: 'Korean', ru: 'Russian' };
  const COND_LONG = { NM: 'Near Mint', LP: 'Lightly Played', MP: 'Moderately Played', HP: 'Heavily Played', DMG: 'Damaged' };
  const COND_DECKBOX = { NM: 'Near Mint', LP: 'Good (Lightly Played)', MP: 'Played', HP: 'Heavily Played', DMG: 'Poor' };
  const COND_MANABOX = { NM: 'near_mint', LP: 'excellent', MP: 'good', HP: 'played', DMG: 'poor' };
  const COND_DS = { NM: 'NearMint', LP: 'LightlyPlayed', MP: 'Good', HP: 'Played', DMG: 'Poor' };
  const COND_ARCHI = { NM: 'NM', LP: 'LP', MP: 'MP', HP: 'HP', DMG: 'D' };
  const price = (e) => (e.foil ? e.card.eurf || e.card.eur : e.card.eur) || '';
  const day = (e) => (e.added || '').slice(0, 10);
  const cardName = (e) => e.card.n;
  // Moxfield attend « 2025-01-31 18:04:12.000000 », pas l'ISO avec T/Z
  const stamp = (e) => (e.added ? e.added.replace('T', ' ').replace(/Z$/, '').replace(/\.(\d{3})$/, '.$1000') : '');
  // riftbound.gg : « ogn-307*-298 » devient « OGN-307-STAR », « ogn-039a-298 » devient « OGN-039a »
  const ggId = (id) => { const m = /^([a-z0-9]+)-([^-*]+)(\*)?(?:-\d+)?$/i.exec(id || ''); return m ? m[1].toUpperCase() + '-' + m[2] + (m[3] ? '-STAR' : '') : id; };
  const baseName = (n) => n.replace(/(\s*\([^)]*\))+\s*$/, '');
  const printed = (id) => (id || '').toUpperCase().replace(/-(\d+)$/, '/$1'); // « unl-229*-219 » devient « UNL-229*/219 »

  const MTG = [
    { id: 'moxfield', label: 'Moxfield', desc: 'Import de collection Moxfield. Virgule obligatoire.', delim: ',', lock: true,
      cols: ['Count', 'Tradelist Count', 'Name', 'Edition', 'Condition', 'Language', 'Foil', 'Tags', 'Last Modified', 'Collector Number', 'Alter', 'Proxy', 'Purchase Price'],
      row: (e) => [e.qty, 0, cardName(e), e.card.s, COND_LONG[e.cond], LANG_NAME[e.lang] || 'English', e.foil ? 'foil' : '', '', stamp(e), e.card.cn, 'False', 'False', ''] },
    { id: 'manabox', label: 'ManaBox', desc: 'Format ManaBox (identifiant Scryfall inclus, import le plus fiable).', delim: ',',
      cols: ['Name', 'Set code', 'Set name', 'Collector number', 'Foil', 'Rarity', 'Quantity', 'ManaBox ID', 'Scryfall ID', 'Purchase price', 'Misprint', 'Altered', 'Condition', 'Language', 'Purchase price currency'],
      row: (e) => [cardName(e), e.card.s.toUpperCase(), e.card.sn, e.card.cn, e.foil ? 'foil' : 'normal', e.card.r, e.qty, '', e.card.id, '', 'false', 'false', COND_MANABOX[e.cond], e.lang, ''] },
    { id: 'archidekt', label: 'Archidekt', desc: 'Import Archidekt (colonnes à mapper, Scryfall ID reconnu).', delim: ',',
      cols: ['Quantity', 'Name', 'Finish', 'Condition', 'Date Added', 'Language', 'Purchase Price', 'Edition Name', 'Edition Code', 'Collector Number', 'Scryfall ID'],
      row: (e) => [e.qty, cardName(e), e.foil ? 'Foil' : 'Normal', COND_ARCHI[e.cond], day(e), e.lang.toUpperCase(), '', e.card.sn, e.card.s, e.card.cn, e.card.id] },
    { id: 'deckbox', label: 'Deckbox', desc: 'Format d\'inventaire Deckbox.org.', delim: ',',
      cols: ['Count', 'Tradelist Count', 'Name', 'Edition', 'Card Number', 'Condition', 'Language', 'Foil', 'Signed', 'Artist Proof', 'Altered Art', 'Misprint', 'Promo', 'Textless', 'My Price'],
      row: (e) => [e.qty, 0, cardName(e), e.card.sn, e.card.cn, COND_DECKBOX[e.cond], LANG_NAME[e.lang] || 'English', e.foil ? 'foil' : '', '', '', '', '', '', '', ''] },
    { id: 'tcgplayer', label: 'TCGplayer', desc: 'Import de collection TCGplayer (Product ID inclus).', delim: ',',
      cols: ['Quantity', 'Name', 'Set', 'Card Number', 'Set Code', 'Printing', 'Condition', 'Language', 'Rarity', 'Product ID'],
      row: (e) => [e.qty, cardName(e), e.card.sn, e.card.cn, e.card.s.toUpperCase(), e.foil ? 'Foil' : 'Normal', COND_LONG[e.cond], LANG_NAME[e.lang] || 'English', e.card.r, e.card.tcg] },
    { id: 'dragonshield', label: 'Dragon Shield', desc: 'Format de l\'app Dragon Shield Card Manager.', delim: ',',
      cols: ['Folder Name', 'Quantity', 'Trade Quantity', 'Card Name', 'Set Code', 'Set Name', 'Card Number', 'Condition', 'Printing', 'Language', 'Price Bought', 'Date Bought'],
      row: (e) => ['Collection', e.qty, 0, cardName(e), e.card.s.toUpperCase(), e.card.sn, e.card.cn, COND_DS[e.cond], e.foil ? 'Foil' : 'Normal', LANG_NAME[e.lang] || 'English', '', day(e)] },
    { id: 'text', label: 'Liste texte', desc: '« 4 Lightning Bolt (2X2) 117 » — import de deck Moxfield, Archidekt, MTGA…', ext: 'txt', text: true,
      row: (e) => `${e.qty} ${cardName(e)} (${e.card.s.toUpperCase()}) ${e.card.cn}${e.foil ? ' *F*' : ''}` },
    { id: 'full', label: 'Complet (Excel)', desc: 'Toutes les infos, noms FR inclus. Point-virgule + BOM pour Excel français.', delim: ';', bom: true,
      cols: ['Quantité', 'Nom', 'Nom FR', 'Code extension', 'Extension', 'Numéro', 'Rareté', 'Type', 'Foil', 'Langue', 'État', 'Prix EUR', 'Prix USD', 'Ajoutée le', 'Scryfall ID'],
      row: (e) => [e.qty, cardName(e), e.fr || '', e.card.s.toUpperCase(), e.card.sn, e.card.cn, e.card.r, e.card.ty, e.foil ? 'oui' : 'non', e.lang, e.cond, price(e), (e.foil ? e.card.usdf : e.card.usd) || '', day(e), e.card.id] },
  ];

  const RB = [
    { id: 'riftboundgg', label: 'riftbound.gg (dot.gg)', desc: 'Import de collection riftbound.gg : CardId, Normal, Foil, Name, Set. Une ligne par impression.', delim: ',', lock: true,
      cols: ['CardId', 'Normal', 'Foil', 'Name', 'Set'],
      rows: (entries) => {
        const by = new Map();
        for (const e of entries) {
          // vrai CardId riftbound.gg (promos : « RAD-094-P ») ; sinon déduit de notre id
          const k = e.card.gg || ggId(e.card.id);
          const r = by.get(k) || by.set(k, [k, 0, 0, baseName(e.card.n), k.split('-')[0]]).get(k);
          const only = e.card.only; // n'existe qu'en foil / qu'en normal : riftbound.gg n'accepte que ce fini
          r[only ? (only === 'foil' ? 2 : 1) : e.foil ? 2 : 1] += e.qty;
        }
        return [...by.values()];
      } },
    { id: 'tcgplayer', label: 'TCGplayer', desc: 'Colonnes TCGplayer (reconnu aussi par TCG Stacked).', delim: ',',
      cols: ['Quantity', 'Product Name', 'Set Name', 'Number', 'Rarity', 'Printing', 'Condition', 'Language', 'TCGplayer Id'],
      row: (e) => [e.qty, cardName(e), e.card.sn, e.card.cn, e.card.r, e.foil ? 'Foil' : 'Normal', COND_LONG[e.cond], LANG_NAME[e.lang] || 'English', e.card.tcg] },
    { id: 'moxstyle', label: 'Style Moxfield', desc: 'Count / Name / Edition… — détecté automatiquement par TCG Stacked.', delim: ',', lock: true,
      cols: ['Count', 'Name', 'Edition', 'Collector Number', 'Condition', 'Language', 'Foil'],
      row: (e) => [e.qty, baseName(e.card.n), e.card.s, e.card.cn, COND_LONG[e.cond], LANG_NAME[e.lang] || 'English', e.foil ? 'foil' : ''] },
    { id: 'simple', label: 'Simple', desc: 'Quantité, nom, extension, numéro, code carte (ex. OGN-012/298).', delim: ',',
      cols: ['Quantity', 'Name', 'Set', 'Number', 'Card ID', 'Foil'],
      row: (e) => [e.qty, cardName(e), e.card.s, e.card.cn, printed(e.card.id), e.foil ? 'foil' : ''] },
    { id: 'text', label: 'Liste texte', desc: '« 3 Stupefy » — liste de deck riftbound.gg / Piltover Archive (variantes regroupées).', ext: 'txt', text: true,
      lines: (entries) => {
        const by = new Map();
        for (const e of entries) { const n = baseName(e.card.n); by.set(n, (by.get(n) || 0) + e.qty); }
        return [...by].map(([n, q]) => `${q} ${n}`);
      } },
    { id: 'full', label: 'Complet (Excel)', desc: 'Toutes les infos. Point-virgule + BOM pour Excel français.', delim: ';', bom: true,
      cols: ['Quantité', 'Nom', 'Extension', 'Code extension', 'Numéro', 'Identifiant', 'Rareté', 'Type', 'Domaines', 'Variante', 'Foil', 'Langue', 'État', 'Ajoutée le', 'TCGplayer Id'],
      row: (e) => [e.qty, cardName(e), e.card.sn, e.card.s, e.card.cn, e.card.id, e.card.r, e.card.ty, (e.card.dom || []).join('/'), e.card.v || '', e.foil ? 'oui' : 'non', e.lang, e.cond, day(e), e.card.tcg] },
  ];

  function cell(v, delim) {
    const s = v === null || v === undefined ? '' : String(v);
    return /["\r\n]/.test(s) || s.includes(delim) ? '"' + s.replace(/"/g, '""') + '"' : s;
  }
  function build(fmt, entries, delim) {
    if (fmt.text) return (fmt.lines ? fmt.lines(entries) : entries.map(fmt.row)).join('\r\n') + '\r\n';
    const d = fmt.lock ? fmt.delim : delim || fmt.delim;
    const lines = [fmt.cols, ...(fmt.rows ? fmt.rows(entries) : entries.map(fmt.row))].map((r) => r.map((v) => cell(v, d)).join(d));
    return (fmt.bom ? '﻿' : '') + lines.join('\r\n') + '\r\n';
  }

  const api = { formats: { mtg: MTG, rb: RB }, build, ggId };
  if (typeof module !== 'undefined') module.exports = api; else root.CSVX = api;
})(this);
