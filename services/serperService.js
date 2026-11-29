const { extractEmails } = require('./extractor');

const DEFAULT_TIMEOUT_MS = 15000;
const LINKEDIN_FETCH_TIMEOUT_MS = 9000;

const BROWSER_HEADERS = {
  'User-Agent':
    'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36',
  Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
  'Accept-Language': 'en-US,en;q=0.9',
};

function decodeHtmlEntities(str) {
  return String(str || '')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&#x27;/g, "'")
    .replace(/&nbsp;/g, ' ');
}

function canonicalizeUrl(rawUrl) {
  try {
    const parsed = new URL(String(rawUrl || '').trim());
    const paramsToStrip = [
      'utm_source',
      'utm_medium',
      'utm_campaign',
      'utm_term',
      'utm_content',
      'rcm',
      'trk',
    ];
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

async function resolveRedirectChain(rawUrl) {
  let current = String(rawUrl || '').trim();
  if (!current) return current;

  for (let hop = 0; hop < 4; hop += 1) {
    let parsed;
    try {
      parsed = new URL(current);
    } catch {
      return current;
    }

    const isRedirector =
      parsed.hostname.includes('google.com') && parsed.pathname.startsWith('/goto');
    if (!isRedirector) {
      return canonicalizeUrl(current);
    }

    try {
      const res = await fetch(current, {
        method: 'GET',
        redirect: 'manual',
        headers: BROWSER_HEADERS,
        signal: AbortSignal.timeout(6000),
      });

      const location = res.headers.get('location');
      if (!location) break;
      current = new URL(location, current).toString();
    } catch {
      break;
    }
  }

  return canonicalizeUrl(current);
}

function formatPublishedDate(isoDate) {
  if (!isoDate) return '';
  const dt = new Date(isoDate);
  if (Number.isNaN(dt.getTime())) return '';
  return dt.toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' });
}

function parseLinkedInHtml(html, fallbackUrl) {
  let finalUrl = fallbackUrl;
  let headline = '';
  let fullText = '';
  let authorName = '';
  let publishedAtText = '';

  const ldScripts = html.matchAll(
    /<script[^>]+type=["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi
  );

  for (const match of ldScripts) {
    try {
      const parsed = JSON.parse(match[1]);
      const candidates = Array.isArray(parsed) ? parsed : [parsed];
      const posting = candidates.find(
        (item) => item && (item['@type'] === 'SocialMediaPosting' || item.articleBody)
      );
      if (!posting) continue;

      if (posting['@id'] && String(posting['@id']).includes('linkedin.com')) {
        finalUrl = canonicalizeUrl(posting['@id']);
      }
      headline = String(posting.headline || '').trim();
      fullText = String(posting.articleBody || '').trim();
      authorName = String(posting.author?.name || '').trim();
      publishedAtText = formatPublishedDate(posting.datePublished);

      // If post author didn't put email in articleBody, check only comments by the SAME post author
      if (fullText && extractEmails(fullText).length === 0 && Array.isArray(posting.comment) && authorName) {
        const authorReplies = posting.comment
          .filter((c) => c && c.author?.name === authorName && c.text)
          .map((c) => String(c.text).trim())
          .filter((txt) => extractEmails(txt).length > 0);
        if (authorReplies.length > 0) {
          fullText = `${fullText}\n\n[Author Comment]\n${authorReplies[0]}`;
        }
      }
      break;
    } catch {
      // Ignore malformed JSON-LD blocks
    }
  }

  if (!fullText) {
    const commentaryMatch = html.match(
      /data-test-id=["']main-feed-activity-card__commentary["'][^>]*>([\s\S]*?)<\/p>/i
    );
    if (commentaryMatch) {
      fullText = decodeHtmlEntities(
        commentaryMatch[1]
          .replace(/<br\s*\/?>/gi, '\n')
          .replace(/<[^>]+>/g, ' ')
          .replace(/[ \t]+/g, ' ')
      ).trim();
    }
  }

  if (!fullText) {
    const metaMatch =
      html.match(
        /<meta[^>]+(?:property=["']og:description["']|name=["']description["'])[^>]+content=["']([^"']+)["']/i
      ) ||
      html.match(
        /<meta[^>]+content=["']([^"']+)["'][^>]+(?:property=["']og:description["']|name=["']description["'])/i
      );
    if (metaMatch) {
      fullText = decodeHtmlEntities(metaMatch[1]).trim();
    }
  }

  return {
    finalUrl,
    headline,
    fullText,
    authorName,
    publishedAtText,
  };
}

/**
 * Resolves Google /goto redirects and extracts full public LinkedIn post text & metadata.
 * Gracefully degrades to canonical URL + empty fullText if LinkedIn blocks or times out.
 */
async function fetchLinkedInPostDetails(rawUrl) {
  const resolvedUrl = await resolveRedirectChain(rawUrl);
  const emptyResult = {
    finalUrl: resolvedUrl,
    headline: '',
    fullText: '',
    authorName: '',
    publishedAtText: '',
    fetched: false,
  };

  if (!resolvedUrl || !resolvedUrl.startsWith('http')) {
    return emptyResult;
  }

  try {
    const response = await fetch(resolvedUrl, {
      method: 'GET',
      redirect: 'follow',
      headers: BROWSER_HEADERS,
      signal: AbortSignal.timeout(LINKEDIN_FETCH_TIMEOUT_MS),
    });

    const landedUrl =
      response.url && !/linkedin\.com\/(login|authwall|checkpoint)/i.test(response.url)
        ? canonicalizeUrl(response.url)
        : resolvedUrl;

    if (!response.ok) {
      return { ...emptyResult, finalUrl: landedUrl };
    }

    const contentType = response.headers.get('content-type') || '';
    if (!contentType.includes('text/html')) {
      return { ...emptyResult, finalUrl: landedUrl };
    }

    const html = (await response.text()).slice(0, 350000);
    const parsed = parseLinkedInHtml(html, landedUrl);

    return {
      ...parsed,
      fetched: Boolean(parsed.fullText),
    };
  } catch {
    return emptyResult;
  }
}

module.exports = {
  searchGoogle,
  resolveRedirectChain,
  fetchLinkedInPostDetails,
  parseLinkedInHtml,
  canonicalizeUrl,
};
