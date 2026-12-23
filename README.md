# Card Collector

Application de bureau (Electron) pour gérer une collection Magic: The Gathering et Riftbound, avec saisie à la voix.

## Lancer
Double-clic sur **Card Collector.exe** dans ce dossier.
`npm run exe` recrée les exécutables avec le logo et l'icône du dossier, par exemple après une mise à jour d'Electron.
Aucun navigateur : tout tourne dans la fenêtre de l'app.

## Reconnaissance vocale (100 % locale)
- Whisper (modèle `whisper-small`, ONNX) tourne sur le PC ; modèle stocké dans `data/models` (~490 Mo).
- L'audio est encodé une fois, puis transcrit en français, en anglais **et traduit du français vers l'anglais**
  en un seul lot (~1,4 s) : « chien de chasse » peut proposer Hunting Dog (traduction imparfaite sur les noms rares),
  avec un court contexte propre au jeu ; le résultat est comparé phonétiquement aux noms de cartes
  (tolère l'accent français et les mots collés), la popularité (EDHREC) départageant les cas serrés.
- Le micro reste ouvert dans une collection (fermé à l'accueil) : l'écoute démarre sans délai.
- Espace = parler · fin de phrase au silence (~0,6 s) ou nouveau clic/Espace pour envoyer tout de suite · « Écoute continue » enchaîne les cartes.
- Dites un nom (FR/EN), ou « extension + numéro » : « Dominaria United 203 », « D M U 203 », « Armes spirituelles numéro quatre-vingt-quatorze ».
- Le micro se coupe seul après 10 s sans aucun son.
- « annuler » (voix) ou Ctrl+Z = annule le dernier ajout · Échap = accueil.

## Base de cartes
- Magic : Scryfall (cartes + noms français). Riftbound : Riftcodex, complété par le catalogue TCGplayer (tcgcsv),
  qui liste toutes les impressions (Riftcodex n'a pas les extensions récentes ni toutes les variantes) + galerie officielle Riot.
- Mise à jour auto des deux jeux à chaque lancement ; le bouton **Forcer la mise à jour des cartes** retélécharge tout.
  Magic : ~1 s si Scryfall n'a rien publié, ~8 s sinon (cartes + prix). Riftbound : prix en < 1 s ; la liste des cartes
  (Riftcodex, lent) n'est retéléchargée que si TCGplayer signale de nouveaux produits, ou une fois par semaine.
- Prix : Cardmarket pour les deux jeux (Magic via Scryfall, Riftbound via riftbound.gg) ; Riftbound sans prix
  Cardmarket : prix TCGplayer converti en euros (taux BCE).
- Collection : `data/collection-mtg.json`, `data/collection-rb.json`.
- **Détruire ma collection** (double confirmation) vide la collection du jeu ; une copie est gardée dans `data/backups`.

## Export CSV
Magic : Moxfield (virgule imposée), ManaBox, Archidekt, Deckbox, TCGplayer, Dragon Shield, liste texte, complet Excel.
Riftbound : riftbound.gg (dot.gg), TCGplayer, style Moxfield (TCG Stacked), simple, liste texte, complet Excel.

## Tests
- `npm test` : moteur de correspondance + exports CSV.
- `node test/voice.bench.js <dossier de .wav 16 kHz + names.txt>` : vitesse et taux de bonnes cartes (app lancée).
- `node test/speech.test.js <dossier de .wav 16 kHz>` : transcriptions brutes de Whisper.
- `node_modules\electron\dist\electron.exe test/electron-smoke.js <fichier.wav> [mtg|rb]` : chaîne complète micro → carte dans la fenêtre.

Magic: The Gathering © Wizards of the Coast · Riftbound © Riot Games — logos et images utilisés pour un usage personnel.

## Démo en ligne
https://thomas-druesne.github.io/cards-collector/ : version navigateur, sans installation (`web/`).
`node scripts/build-web.js` la génère dans `dist-web/` (à publier sur la branche `gh-pages`) avec la base de cartes locale,
sans la collection personnelle. La collection du visiteur reste dans son navigateur ; la voix utilise la reconnaissance du navigateur.
