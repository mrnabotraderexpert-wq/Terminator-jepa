// Valeurs PUBLIQUES par conception (clé « publishable » Supabase) : la sécurité repose sur la connexion et la RLS, jamais sur le secret de cette clé.
// Les clés Gemini / Hugging Face ne sont JAMAIS ici : elles restent dans les secrets des Edge Functions.
export const SUPABASE_URL = 'https://echpzhveriistjhmwmba.supabase.co';
export const SUPABASE_KEY = 'sb_publishable_AA5hH3mXpw2bAIJoqHhYfQ_i3Cxy_Uz';
