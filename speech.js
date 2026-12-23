// Reconnaissance vocale 100 % locale (Whisper via transformers.js / ONNX Runtime).
// Le modèle est téléchargé une seule fois dans data/models puis fonctionne hors ligne.
//
// Rapidité : l'audio n'est encodé qu'UNE fois, puis le décodeur produit en un seul lot
// une transcription forcée en français et une forcée en anglais (un nom anglais dit
// avec l'accent français ressort mieux dans l'une ou l'autre).
// Précision : un court contexte (prompt) par jeu et par langue oriente Whisper vers le vocabulaire du jeu.
const path = require('path');

const MODEL = process.env.CC_WHISPER || 'onnx-community/whisper-small';
const ENCODER = process.env.CC_WHISPER_ENC || 'fp32';
// contexte par jeu (exemples de noms volontairement absents du banc d'essai test/voice.bench.js).
// Le même contexte sert aux deux passes : le lot de décodage exige des en-têtes de même longueur.
const PROMPTS = process.env.CC_NOPROMPT ? {} : {
  mtg: process.env.CC_PROMPT_MTG || "Magic: The Gathering. Sheoldred, the Apocalypse; Birds of Paradise; Mana Crypt; Brainstorm.",
  rb: process.env.CC_PROMPT_RB || "Riftbound, League of Legends. Kai'Sa, Daughter of the Void; Lux, Lady of Luminosity; Calm Rune.",
};
let loading = null;

// Phrases que Whisper invente sur du silence ou du bruit
const HALLUCINATIONS = /sous-titr|amara\.org|merci d'avoir regard|thanks for watching|abonnez-vous|^\W*$/i;

function load(onProgress) {
  if (!loading) {
    loading = (async () => {
      const T = await import('@huggingface/transformers');
      T.env.cacheDir = path.join(__dirname, 'data', 'models');
      const progress_callback = (p) => onProgress && p.status === 'progress' && onProgress({ file: p.file, pct: Math.round(p.progress || 0) });
      const [processor, tok, model] = await Promise.all([
        T.AutoProcessor.from_pretrained(MODEL, { progress_callback }),
        T.AutoTokenizer.from_pretrained(MODEL, { progress_callback }),
        T.WhisperForConditionalGeneration.from_pretrained(MODEL, { dtype: { encoder_model: ENCODER, decoder_model_merged: 'q8' }, progress_callback }),
      ]);
      const g = model.generation_config;
      const prev = tok.encode('<|startofprev|>', { add_special_tokens: false })[0];
      const enc = (t) => tok.encode(' ' + t, { add_special_tokens: false });
      const cache = new Map();
      // « fr>en » : parole française traduite en anglais (« chien de chasse » → « Hunting Dog »)
      const head = (lang, game) => {
        const k = lang + game;
        if (!cache.has(k)) {
          const p = PROMPTS[game], [src, task] = lang === 'fr>en' ? ['fr', 'translate'] : [lang, 'transcribe'];
          cache.set(k, [...(p ? [prev, ...enc(p)] : []), g.decoder_start_token_id, g.lang_to_id[`<|${src}|>`], g.task_to_id[task], g.no_timestamps_token_id]);
        }
        return cache.get(k);
      };
      // première inférence « à blanc » : la vraie première phrase n'attend pas la mise en route d'ONNX
      const { input_features } = await processor(new Float32Array(16000));
      await model.generate({ inputs: input_features, decoder_input_ids: [head('fr', 'mtg'), head('en', 'mtg'), head('fr>en', 'mtg')], max_new_tokens: 4 });
      return { processor, model, tok, head };
    })().catch((e) => { loading = null; throw e; });
  }
  return loading;
}

// audio : Float32Array mono 16 kHz → transcriptions distinctes (français, anglais)
async function transcribe(audio, game, langs = ['fr', 'en', 'fr>en']) {
  const { processor, model, tok, head } = await load();
  const { input_features } = await processor(audio);
  const heads = langs.map((l) => head(l, game)), len = heads[0].length;
  // un nom de carte tient en quelques mots : génération bornée (plus rapide, moins d'hallucinations)
  const maxTokens = Math.min(48, 12 + Math.ceil((audio.length / 16000) * 6));
  const ids = await model.generate({ inputs: input_features, decoder_input_ids: heads, max_new_tokens: maxTokens, num_beams: 1 });
  const rows = ids.tolist().map((r) => r.slice(len).map(Number)); // sans le contexte ni l'en-tête
  const out = [];
  for (const text of tok.batch_decode(rows, { skip_special_tokens: true })) {
    // Whisper répète parfois la phrase : on garde la première
    const t = text.trim().split(/[.!?…]+(?:\s|$)/)[0].trim().replace(/[,;:]+$/, '');
    if (t && !HALLUCINATIONS.test(t) && !out.includes(t)) out.push(t);
  }
  return out;
}

module.exports = { load, transcribe, MODEL };
