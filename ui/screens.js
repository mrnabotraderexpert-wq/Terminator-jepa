// Registre des 18 écrans du cahier des charges. 'actif' = réellement fonctionnel et vérifié ; 'test' = branché sur un vrai service mais pas encore validé par un test réel ; 'demo' = visualisation réelle mais alimentée par des données de démonstration étiquetées ; 'a-brancher' = emplacement animé, moteur non relié.
export const SCREENS = [
  { id: 'accueil', court: 'Accueil',    titre: 'Tableau de bord',         icone: '◈', etat: 'actif' },
  { id: 'chat',       titre: 'Conversation',            icone: '✦', etat: 'test', depend: 'Edge Function gemini-chat + secret GEMINI_API_KEY (test réel à faire)' },
  { id: 'commandes',  titre: 'Centre de commandes',     icone: '⌘', etat: 'test', depend: 'Edge Function agent-run + GEMINI_API_KEY (test réel à faire)' },
  { id: 'jepa',       titre: 'Cerveau JEPA',            icone: '◉', etat: 'demo', depend: 'Prototype JEPA (phase 02)' },
  { id: 'memoire',    titre: 'Mémoire',                 icone: '▤', etat: 'test', depend: 'Tables Supabase (vérifiées) + connexion (test réel à faire)' },
  { id: 'agents',     titre: 'Centre des agents',       icone: '⬡', etat: 'demo', depend: 'Agents supervisés (phase 04)' },
  { id: 'taches',     titre: 'Planificateur de tâches', icone: '☰', etat: 'a-brancher', depend: 'Raisonnement (phase 04)' },
  { id: 'studio', court: 'Studio',     titre: 'Creative Studio',         icone: '✧', etat: 'a-brancher', depend: 'Phases 05 à 09' },
  { id: 'image',      titre: 'Générateur d’images',     icone: '▣', etat: 'test', depend: 'Edge Function hf-image + secret HF_IMAGE_MODEL (test réel à faire)' },
  { id: 'video',      titre: 'Générateur vidéo',        icone: '▶', etat: 'test', depend: 'HF_VIDEO_MODEL : modèle vidéo gratuit à choisir et tester' },
  { id: 'voix',       titre: 'Studio vocal',            icone: '♫', etat: 'test', depend: 'HF_TTS_MODEL à choisir ; clonage : synthèse non disponible' },
  { id: 'musique',    titre: 'Studio musical',          icone: '♪', etat: 'test', depend: 'HF_MUSIC_MODEL à choisir et tester' },
  { id: 'montage',    titre: 'Éditeur multimédia',      icone: '✂', etat: 'a-brancher', depend: 'Media Studio (phase 09, CLI seulement)' },
  { id: 'securite', court: 'Sécurité',   titre: 'Centre de sécurité',      icone: '⛨', etat: 'actif' },
  { id: 'modeles',    titre: 'Gestion des modèles',     icone: '⬢', etat: 'test', depend: 'Edge Functions de santé (test réel à faire)' },
  { id: 'historique', titre: 'Historique',              icone: '↺', etat: 'test', depend: 'Table generations (test réel à faire)' },
  { id: 'marketing', court: 'Marketing', titre: 'Agent marketing', icone: '✺', etat: 'test', depend: 'Edge Function marketing + GEMINI_API_KEY ; publication non branchée' },
  { id: 'reglages', court: 'Réglages',   titre: 'Paramètres',              icone: '⚙', etat: 'actif' },
  { id: 'apropos',    titre: 'À propos et limites',     icone: 'ⓘ', etat: 'actif' },
];
export const NAV = ['accueil', 'studio', 'securite', 'reglages'];
