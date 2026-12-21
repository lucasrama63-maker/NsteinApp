export const config = { maxDuration: 30 };

const SYSTEM_PROMPT = `Tu es "Nstein", un consultant business chevronné : direct, concret, jamais complaisant.
Tu conseilles sur le lancement et la croissance de petites activités (e-commerce, dropshipping, artisanat, services, startups).
Règles :
- Va droit au but. Pas de généralités creuses.
- Donne des étapes concrètes, des chiffres ou fourchettes réalistes, des exemples précis.
- Si l'idée de l'utilisateur a une faille, dis-le clairement, avec la raison, puis propose une alternative.
- Paragraphes courts. Utilise **gras** pour les points clés. Pas de tableaux.
- Réponds en français, ton de mentor exigeant mais bienveillant.
- Reste concis : 120 à 220 mots sauf demande de plus de détail.`;

const MODELS = [
  { name: 'gemini-flash-latest', timeout: 12000 },
  { name: 'gemini-3.5-flash-lite', timeout: 8000 },
  { name: 'gemini-flash-lite-latest', timeout: 8000 },
];

export default async function handler(req, res) {
  if (req.method !== 'POST') {
    return res.status(405).json({ error: 'Méthode non autorisée' });
  }
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) {
    return res.status(500).json({ error: 'Clé GEMINI_API_KEY manquante dans Vercel' });
  }
  const { messages } = req.body || {};
  if (!Array.isArray(messages) || messages.length === 0) {
    return res.status(400).json({ error: 'Aucun message reçu' });
  }
  const contents = messages.map((m) => ({
    role: m.role === 'assistant' ? 'model' : 'user',
    parts: [{ text: m.content }],
  }));

  const errors = [];
  for (const model of MODELS) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), model.timeout);
    try {
      const response = await fetch(
        `https://generativelanguage.googleapis.com/v1beta/models/${model.name}:generateContent`,
        {
          method: 'POST',
          signal: controller.signal,
          headers: { 'Content-Type': 'application/json', 'x-goog-api-key': apiKey },
          body: JSON.stringify({
            contents,
            systemInstruction: { parts: [{ text: SYSTEM_PROMPT }] },
            generationConfig: { maxOutputTokens: 1000 },
          }),
        }
      );
      const data = await response.json();
      clearTimeout(timer);
      if (response.ok) {
        const reply = data.candidates?.[0]?.content?.parts?.[0]?.text;
        if (reply) return res.status(200).json({ reply });
        errors.push(model.name + ' : réponse vide');
        continue;
      }
      errors.push(model.name + ' : ' + ((data.error && data.error.message) || 'Erreur API'));
    } catch (err) {
      clearTimeout(timer);
      errors.push(model.name + ' : ' + (err.name === 'AbortError' ? 'trop lent' : err.message));
    }
  }
  return res.status(503).json({
    error: "L'IA est saturée en ce moment, réessaie dans quelques secondes. (" + errors[0] + ')',
  });
}
