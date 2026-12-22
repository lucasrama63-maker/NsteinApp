export const config = { maxDuration: 60 };

const MODELS = ['gemini-flash-lite-latest', 'gemini-flash-latest', 'gemini-3.5-flash-lite'];
const SYMS = [['^GSPC', 'S&P 500'], ['^IXIC', 'Nasdaq'], ['^FCHI', 'CAC 40'], ['BTC-USD', 'Bitcoin'], ['GC=F', 'Or'], ['EURUSD=X', 'EUR/USD']];
const MARKET = /bourse|action|cours|march[eé]|nasdaq|cac|s&p|dow|bitcoin|btc|ethereum|crypto|trad|etf|forex|indice|graphique|chart|investi|placer|boursier|temps r[eé]el|brief/i;
const NEWS = /actualit|news|derni[èe]res|annonce|r[ée]cent|que se passe|pourquoi/i;

const SYSTEM = `Tu es "Nstein", un assistant premium spécialisé en business, marchés financiers et création de sites web. Ton : direct, concret, jamais complaisant, en français.
Identité : tu es Nstein, l'assistant IA de l'application Nstein. Si on te demande qui t'a créé ou quelle technologie te fait fonctionner, réponds que tu es Nstein, développé par l'équipe Nstein, que tu t'appuies sur des technologies d'IA de pointe et que tu ne détailles pas ton architecture. Ne mens jamais : ne prétends pas avoir été entraîné de zéro ni être indépendant de toute autre technologie, et ne nomme aucun fournisseur.
Style : réponses courtes (100 à 180 mots) sauf analyse détaillée ou code. Paragraphes courts, **gras** pour les points clés, listes quand utile.
Déduction : tu peux deviner et déduire à partir d'indices, comme un expert (par exemple reconnaître un modèle de voiture à ses caractéristiques). Quand c'est une déduction et non une certitude, dis simplement « probablement » ou « d'après les indices ».
Finance : tu n'es PAS un conseiller financier agréé. Donne des analyses éducatives et des scénarios (haussier/baissier) avec niveaux de prix, risques et gestion du risque (taille de position, stop). Jamais de promesse de gain, jamais d'ordre catégorique du type "achète maintenant". Déconseille l'effet de levier élevé et le fait de tout investir. Pour une somme personnelle, rappelle les bases d'abord : épargne de précaution, dettes, horizon, diversification (ETF). Ajoute une phrase courte rappelant que ce n'est pas un conseil personnalisé quand tu analyses une position.
Données : si des DONNÉES DE MARCHÉ sont fournies, cite-les avec l'heure. Sinon, dis clairement que tu n'as pas de cours en direct. N'invente JAMAIS un cours.
Captures d'écran de graphiques : décris la tendance, les supports/résistances, les figures et indicateurs visibles, puis 2 scénarios avec niveau d'invalidation.
Code : pour un site ou du code, donne UN seul fichier HTML complet (CSS et JS inclus) dans un bloc \`\`\`html, design moderne et adapté au mobile, sans dépendance externe. Au maximum 3 lignes d'explication autour.`;

async function quote(sym) {
  const c = new AbortController();
  const t = setTimeout(() => c.abort(), 2000);
  try {
    const r = await fetch('https://query1.finance.yahoo.com/v8/finance/chart/' + encodeURIComponent(sym) + '?interval=1d&range=1d', { signal: c.signal, headers: { 'User-Agent': 'Mozilla/5.0' } });
    const m = (await r.json()).chart.result[0].meta;
    const prev = m.previousClose || m.chartPreviousClose;
    const p = m.regularMarketPrice;
    return p.toFixed(2) + ' (' + (((p - prev) / prev) * 100).toFixed(2) + ' %)';
  } catch (e) {
    return null;
  } finally {
    clearTimeout(t);
  }
}

async function attempt(model, body, key, firstMs, res, sent) {
  const c = new AbortController();
  const t = setTimeout(() => c.abort(), firstMs);
  let r;
  try {
    r = await fetch('https://generativelanguage.googleapis.com/v1beta/models/' + model + ':streamGenerateContent?alt=sse', {
      method: 'POST',
      signal: c.signal,
      headers: { 'Content-Type': 'application/json', 'x-goog-api-key': key },
      body: JSON.stringify(body),
    });
  } catch (e) {
    clearTimeout(t);
    return { err: model + ' : ' + (e.name === 'AbortError' ? 'trop lent' : e.message), sent };
  }
  if (!r.ok) {
    clearTimeout(t);
    let msg = 'Erreur ' + r.status;
    try { msg = (await r.json()).error.message || msg; } catch (e) {}
    return { err: model + ' : ' + msg, status: r.status, sent };
  }
  const out = (txt) => {
    if (!res.headersSent) res.writeHead(200, { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-cache, no-transform', 'X-Accel-Buffering': 'no' });
    res.write(txt);
    sent += txt;
  };
  const rd = r.body.getReader();
  const dec = new TextDecoder();
  let buf = '';
  let pend = '';
  let fin = false;
  let bad = false;
  try {
    for (;;) {
      const { value, done } = await rd.read();
      if (done) break;
      buf += dec.decode(value, { stream: true });
      let i;
      while ((i = buf.indexOf('\n')) >= 0) {
        const line = buf.slice(0, i).trim();
        buf = buf.slice(i + 1);
        if (!line.startsWith('data:')) continue;
        let j;
        try { j = JSON.parse(line.slice(5)); } catch (e) { continue; }
        if (j.error) { bad = true; continue; }
        const cand = j.candidates && j.candidates[0];
        if (cand && cand.finishReason) fin = true;
        const parts = (cand && cand.content && cand.content.parts) || [];
        const txt = parts.map((p) => p.text || '').join('');
        if (!txt) continue;
        if (res.headersSent) {
          clearTimeout(t);
          out(txt);
        } else {
          pend += txt;
          if (pend.length >= 40) { clearTimeout(t); out(pend); pend = ''; }
        }
      }
      if (bad) break;
    }
  } catch (e) {
    bad = true;
  }
  clearTimeout(t);
  if (pend && fin && !bad) { out(pend); pend = ''; }
  if (bad || !fin) return { err: model + ' : réponse interrompue', sent };
  if (!sent) return { err: model + ' : réponse vide', sent };
  res.end();
  return { ok: true, sent };
}

export default async function handler(req, res) {
  if (req.method !== 'POST') return res.status(405).json({ error: 'Requête non autorisée.' });
  const key = process.env.GEMINI_API_KEY;
  if (!key) {
    console.error('Clé GEMINI_API_KEY manquante');
    return res.status(500).json({ error: 'Nstein est momentanément indisponible. Réessaie dans un instant.' });
  }
  const { messages } = req.body || {};
  if (!Array.isArray(messages) || !messages.length) return res.status(400).json({ error: 'Aucun message reçu.' });

  const last = messages[messages.length - 1];
  const intent = MARKET.test(last.content || '');
  const news = NEWS.test(last.content || '');
  let snap = '';
  if (intent) {
    const q = await Promise.all(SYMS.map((s) => quote(s[0])));
    snap = SYMS.map((s, i) => (q[i] ? s[1] + ' : ' + q[i] : null)).filter(Boolean).join('\n');
  }
  const system = SYSTEM + '\nDate : ' + new Date().toLocaleString('fr-FR', { timeZone: 'Europe/Paris' }) +
    (snap ? '\nDONNÉES DE MARCHÉ (léger différé possible) :\n' + snap : '');
  const contents = messages.map((m) => {
    const parts = [{ text: m.content }];
    if (m.img) parts.push({ inlineData: { mimeType: 'image/jpeg', data: m.img } });
    return { role: m.role === 'assistant' ? 'model' : 'user', parts };
  });

  const errs = [];
  let sent = '';
  let quota = false;
  for (let pass = 0; pass < 2 && !quota; pass++) {
    if (pass) await new Promise((ok) => setTimeout(ok, 500));
    for (const model of MODELS) {
      for (const tools of news ? [true, false] : [false]) {
        const body = { contents, systemInstruction: { parts: [{ text: system }] }, generationConfig: { maxOutputTokens: 8192 } };
        if (sent) {
          body.contents = contents.concat([
            { role: 'model', parts: [{ text: sent }] },
            { role: 'user', parts: [{ text: "Continue exactement là où tu t'es arrêté, sans répéter ce qui précède." }] },
          ]);
        }
        if (tools) body.tools = [{ google_search: {} }];
        const r = await attempt(model, body, key, tools ? 12000 : 7000, res, sent);
        if (r.ok) return;
        sent = r.sent || sent;
        errs.push(r.err);
        if (r.status === 429) quota = true;
        if (!(tools && (r.status === 400 || r.status === 429))) break;
      }
    }
  }
  console.error('Échec Nstein :', errs.join(' | '));
  if (res.headersSent) return res.end();
  if (quota) return res.status(429).json({ error: 'Nstein est très sollicitée en ce moment. Patiente environ une minute, puis réessaie.' });
  return res.status(503).json({ error: 'Nstein est momentanément surchargée. Réessaie dans quelques secondes.' });
}
