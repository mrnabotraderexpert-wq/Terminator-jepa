export const SERVICES = [
  { id: 'supabase', label: 'Supabase (auth, base, stockage)', cost: 'free', note: 'Offre gratuite Supabase ; limites du projet.' },
  { id: 'workers-ai-image', label: 'Workers AI — image (FLUX.1 schnell)', cost: 'free', note: '10 000 neurons/jour sur Workers Free ; au-delà les appels échouent.', binding: 'AI', model: 'AI_IMAGE_MODEL' },
  { id: 'workers-ai-vision', label: 'Workers AI — analyse d’image', cost: 'free', note: 'Même quota ; accord de licence du modèle à accepter une fois ; appel non testé en réel.', binding: 'AI', model: 'AI_VISION_MODEL' },
  { id: 'workers-ai-tts', label: 'Workers AI — synthèse vocale (MeloTTS)', cost: 'free', note: 'Même quota ; appel non testé en réel.', binding: 'AI', model: 'AI_TTS_MODEL' },
  { id: 'workers-ai-stt', label: 'Workers AI — reconnaissance vocale (Whisper)', cost: 'free', note: 'Même quota ; appel non testé en réel.', binding: 'AI', model: 'AI_STT_MODEL' },
  { id: 'workers-ai-translate', label: 'Workers AI — traduction (M2M100)', cost: 'free', note: 'Même quota ; appel non testé en réel.', binding: 'AI', model: 'AI_TRANSLATE_MODEL' },
  { id: 'gemini', label: 'Google Gemini (Edge Functions gemini-chat, gemini-multimodal)', cost: 'conditional', note: 'Gratuit si la clé vient d’un projet Google AI Studio SANS facturation activée. Non vérifiable ici.' },
  { id: 'huggingface', label: 'Hugging Face Inference Providers', cost: 'paid', note: 'Plus aucun crédit gratuit (HTTP 402 sans achat de crédits). Désactivé.' },
  { id: 'video-gen', label: 'Génération vidéo', cost: 'paid', note: 'Aucun moteur gratuit vérifié ; aucune simulation.' },
  { id: 'music-gen', label: 'Génération musicale', cost: 'paid', note: 'Aucun moteur gratuit hébergé vérifié ; MusicGen local (phase 08) reste hors ligne.' },
];

export const strictFree = (env) => String(env.STRICT_FREE ?? 'true').toLowerCase() !== 'false';

export function availability(env) {
  const strict = strictFree(env);
  return SERVICES.map((s) => {
    let available = true; let reason = null;
    if (s.cost === 'paid') { available = false; reason = 'Payant : bloqué.'; }
    else if (s.cost === 'conditional' && strict && String(env.ALLOW_CONDITIONAL_FREE ?? 'true') === 'false') { available = false; reason = 'Gratuité non vérifiable : bloqué en mode strict.'; }
    else if (s.binding && !env[s.binding]) { available = false; reason = `Binding ${s.binding} absent.`; }
    return { id: s.id, label: s.label, cost: s.cost, available, reason, note: s.note };
  });
}

export function assertFree(env, id) {
  const s = SERVICES.find((x) => x.id === id);
  return !!s && s.cost !== 'paid' && (s.cost === 'free' || !strictFree(env) || String(env.ALLOW_CONDITIONAL_FREE ?? 'true') !== 'false');
}
