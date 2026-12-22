const SYMS = [['^GSPC', 'S&P 500'], ['^IXIC', 'Nasdaq'], ['^FCHI', 'CAC 40'], ['BTC-USD', 'Bitcoin'], ['GC=F', 'Or'], ['EURUSD=X', 'EUR/USD']];

export default async function handler(req, res) {
  const out = await Promise.all(SYMS.map(async ([s, n]) => {
    const c = new AbortController();
    const t = setTimeout(() => c.abort(), 3000);
    try {
      const r = await fetch('https://query1.finance.yahoo.com/v8/finance/chart/' + encodeURIComponent(s) + '?interval=1d&range=1d', { signal: c.signal, headers: { 'User-Agent': 'Mozilla/5.0' } });
      const m = (await r.json()).chart.result[0].meta;
      const prev = m.previousClose || m.chartPreviousClose;
      return { n, p: m.regularMarketPrice, c: ((m.regularMarketPrice - prev) / prev) * 100 };
    } catch (e) {
      return null;
    } finally {
      clearTimeout(t);
    }
  }));
  res.setHeader('Cache-Control', 's-maxage=30, stale-while-revalidate=60');
  res.status(200).json(out.filter(Boolean));
}
