const DEFAULT_TIMEOUT_MS = 15000;
const META_TIMEOUT_MS = 3500;

function decodeHtmlEntities(str) {
  return String(str || '')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&#x27;/g, "'");
}

function canonicalizeUrl(rawUrl) {
  try {
    const parsed = new URL(String(rawUrl || '').trim());
    // Remove noisy tracking params while preserving meaningful LinkedIn paths
    const paramsToStrip = ['utm_source', 'utm_medium', 'utm_campaign', 'utm_term', 'utm_content', 'rcm', 'trk'];
    for (const key of paramsToStrip) {
      parsed.searchParams.delete(key);
    }
    return parsed.toString();
  } catch {
    return String(rawUrl || '').trim();
  }
}

async function searchGoogle({ query, tbs = 'qdr:w', gl = 'in', num = 10 }) {
  const apiKey = (process.env.SERPER_API_KEY || '').trim();
  if (!apiKey) {
    throw new Error('SERPER_API_KEY is not configured in environment variables.');
  }

  const payload = {
    q: query,
    num: Math.min(Math.max(Number(num) || 10, 1), 100),
  };

  if (tbs) payload.tbs = tbs;
  if (gl) payload.gl = gl;

  const response = await fetch('https://google.serper.dev/search', {
    method: 'POST',
    headers: {
      'X-API-KEY': apiKey,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify(payload),
    signal: AbortSignal.timeout(DEFAULT_TIMEOUT_MS),
  });

  if (!response.ok) {
    const bodyText = await response.text().catch(() => '');
    throw new Error(`Serper API error (${response.status}): ${bodyText.slice(0, 200)}`);
  }

  const data = await response.json();
  const organic = Array.isArray(data.organic) ? data.organic : [];

  return organic.map((item) => ({
    title: String(item.title || '').trim(),
    link: canonicalizeUrl(item.link || ''),
    snippet: String(item.snippet || '').trim(),
    date: String(item.date || '').trim(),
    position: Number(item.position || 0),
  }));
}

/**
 * Lightweight, non-intrusive public meta-description fetch when Serper snippet truncates contact info.
 * Fails silently on LinkedIn 999/authwalls so automated cron runs never fail.
 */
async function tryFetchPublicMetaDescription(url) {
  if (!url) return '';
  try {
    const response = await fetch(url, {
      method: 'GET',
      redirect: 'follow',
      headers: {
        'User-Agent': 'Mozilla/5.0 (compatible; JobHunterMetaReader/1.0)',
        Accept: 'text/html',
      },
      signal: AbortSignal.timeout(META_TIMEOUT_MS),
    });

    if (!response.ok) return '';
    const contentType = response.headers.get('content-type') || '';
    if (!contentType.includes('text/html')) return '';

    // LinkedIn redirects unauthenticated crawlers to login/authwall
    if (response.url && /linkedin\.com\/(login|authwall|checkpoint)/i.test(response.url)) {
      return '';
    }

    const html = (await response.text()).slice(0, 80000);
    const metaMatch =
      html.match(/<meta[^>]+(?:property=["']og:description["']|name=["']description["'])[^>]+content=["']([^"']+)["']/i) ||
      html.match(/<meta[^>]+content=["']([^"']+)["'][^>]+(?:property=["']og:description["']|name=["']description["'])/i);

    return metaMatch ? decodeHtmlEntities(metaMatch[1]).trim() : '';
  } catch {
    return '';
  }
}

module.exports = {
  searchGoogle,
  tryFetchPublicMetaDescription,
  canonicalizeUrl,
};
