const EMAIL_REGEX = /[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}/g;
const GLUED_TLD_EMAIL_REGEX =
  /(\.(?:co\.(?:in|uk|au)|com\.(?:au|pk|br|sg)|com|in|org|net|io|ai|dev|tech|info|biz|co|me|us))(?=[a-zA-Z0-9._%+-]*@)/gi;
const GLUED_DOMAIN_PREFIX_REGEX =
  /^(?:gmail|yahoo|outlook|hotmail|live|icloud)\.com([a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,})$/i;
const HR_CTA_BEFORE_REGEX =
  /(?:send|share|drop|forward|mail|email|submit|apply|cv|resume)[\w\s]{0,35}(?:to|at|on|:)?\s*$/i;
const CANDIDATE_CONTEXT_REGEX =
  /(?:#interested|#immediatejoiner|#opentowork|actively looking|you can reach me|my resume|portfolio on request)/i;
const JOB_SEEKER_POST_REGEX =
  /(?:#opentowork\b|my internship search|looking for (?:a )?(?:new )?(?:job|role|opportunity|internship)|seeking (?:a )?(?:job|role|opportunity|internship)|open to (?:new )?opportunities|i am (?:an? )?immediate joiner)/i;
const HIRING_INTENT_REGEX =
  /(?:we(?:'re| are)\s+hiring|urgent\s+hiring|hiring\s+for|looking\s+for\s+(?:an?\s+)?(?:experienced|skilled|php|laravel|java|full[\s-]*stack|backend|software)|send\s+your\s+(?:cv|resume)|share\s+(?:your|their)\s+(?:updated\s+)?(?:cv|resume)|interested\s+candidates)/i;
const URL_REGEX = /https?:\/\/\S+/gi;
const PHONE_REGEX =
  /(?<!\d)(?:\+?\d{1,3}[\s.-]?)?(?:\(?\d{3,5}\)?[\s.-]?)?\d{3,5}[\s.-]?\d{4,6}(?!\d)/g;
const EXPERIENCE_REGEX =
  /\b(\d{1,2}\s*(?:-|to|–)\s*\d{1,2}\s*(?:years?|yrs?)|\d{1,2}\s*\+\s*(?:years?|yrs?)|minimum\s+\d{1,2}\s*(?:years?|yrs?))\b/i;

const IGNORED_EMAIL_PREFIXES = ['noreply@', 'no-reply@', 'donotreply@', 'do-not-reply@'];
const IGNORED_EMAIL_DOMAINS = ['example.com', 'test.com', 'sentry.io', 'wixpress.com', 'linkedin.com'];
const ASSET_EXTENSIONS = ['.png', '.jpg', '.jpeg', '.gif', '.svg', '.webp'];

function normalizeText(text) {
  return String(text || '').normalize('NFKC');
}

function stripUrls(text) {
  return normalizeText(text).replace(URL_REGEX, ' ');
}

function separateGluedEmails(text) {
  return normalizeText(text).replace(GLUED_TLD_EMAIL_REGEX, '$1 ');
}

function cleanMatchedEmail(raw) {
  let cleaned = String(raw || '').replace(/[.,;:!?)'">]+$/, '').toLowerCase();
  const glued = cleaned.match(GLUED_DOMAIN_PREFIX_REGEX);
  if (glued) {
    cleaned = glued[1];
  }
  return cleaned;
}

function scoreEmailInText(email, fullText) {
  const lowerText = normalizeText(fullText).toLowerCase();
  const idx = lowerText.indexOf(email);
  let score = email.endsWith('@gmail.com') ? 1 : 0;

  if (idx === -1) return score;

  const before = lowerText.slice(Math.max(0, idx - 65), idx);
  const around = lowerText.slice(
    Math.max(0, idx - 80),
    Math.min(lowerText.length, idx + email.length + 80)
  );
  const commentBoundary = lowerText.search(
    /(?:\b\d+\s+comments?\b|like\s*·\s*reply|\d+\s+reactions?)/i
  );

  if (HR_CTA_BEFORE_REGEX.test(before)) {
    score += 5;
  }
  if (commentBoundary !== -1) {
    score += idx < commentBoundary ? 3 : -4;
  }
  if (CANDIDATE_CONTEXT_REGEX.test(around)) {
    score -= 4;
  }

  return score;
}

function isUsefulEmail(email) {
  if (!email) return false;
  const lower = email.toLowerCase();
  if (IGNORED_EMAIL_PREFIXES.some((prefix) => lower.startsWith(prefix))) {
    return false;
  }
  if (ASSET_EXTENSIONS.some((ext) => lower.endsWith(ext))) {
    return false;
  }
  const domain = lower.split('@')[1] || '';
  if (!domain || IGNORED_EMAIL_DOMAINS.includes(domain)) {
    return false;
  }
  return true;
}

function extractEmails(text) {
  const input = separateGluedEmails(text);
  const matches = input.match(EMAIL_REGEX) || [];
  const seen = new Set();
  const valid = [];

  for (const raw of matches) {
    const cleaned = cleanMatchedEmail(raw);
    if (!isUsefulEmail(cleaned) || seen.has(cleaned)) {
      continue;
    }
    seen.add(cleaned);
    valid.push(cleaned);
  }

  valid.sort((a, b) => scoreEmailInText(b, input) - scoreEmailInText(a, input));

  return valid;
}

function normalizePhone(rawCandidate) {
  const trimmed = normalizeText(rawCandidate).trim();
  const digits = trimmed.replace(/\D/g, '');

  // Reject too-short numbers (years, exp ranges) or too-long IDs (LinkedIn activity IDs)
  if (digits.length < 10 || digits.length > 13) {
    return null;
  }

  // Indian 10-digit mobile numbers start with 6-9
  if (digits.length === 10) {
    if (!/^[6-9]\d{9}$/.test(digits)) {
      return null;
    }
    return `+91 ${digits.slice(0, 5)} ${digits.slice(5)}`;
  }

  // 11 digits with leading 0 (Indian STD/mobile format)
  if (digits.length === 11 && digits.startsWith('0')) {
    const local = digits.slice(1);
    if (!/^[6-9]\d{9}$/.test(local)) {
      return null;
    }
    return `+91 ${local.slice(0, 5)} ${local.slice(5)}`;
  }

  // 12 digits with leading 91 (India country code)
  if (digits.length === 12 && digits.startsWith('91')) {
    const local = digits.slice(2);
    if (!/^[6-9]\d{9}$/.test(local)) {
      return null;
    }
    return `+91 ${local.slice(0, 5)} ${local.slice(5)}`;
  }

  // Other international numbers must have explicit + prefix to avoid random numeric IDs
  if (trimmed.startsWith('+')) {
    return `+${digits}`;
  }

  return null;
}

function extractPhones(text) {
  const withoutUrls = stripUrls(text);
  const matches = withoutUrls.match(PHONE_REGEX) || [];
  const seenDigits = new Set();
  const phones = [];

  for (const raw of matches) {
    const normalized = normalizePhone(raw);
    if (!normalized) continue;
    const key = normalized.replace(/\D/g, '').slice(-10);
    if (seenDigits.has(key)) continue;
    seenDigits.add(key);
    phones.push(normalized);
  }

  return phones;
}

function extractExperienceHint(text) {
  const match = normalizeText(text).match(EXPERIENCE_REGEX);
  return match ? match[1].replace(/\s+/g, ' ').trim() : '';
}

function detectSource(url) {
  const lower = String(url || '').toLowerCase();
  if (lower.includes('linkedin.com')) {
    return 'linkedin';
  }
  return 'web';
}

function detectJobSeekerPost(title = '', body = '') {
  const combined = normalizeText(`${title}\n${body}`);
  if (!combined.trim()) return false;
  if (HIRING_INTENT_REGEX.test(combined) && !/#opentowork\b/i.test(combined)) {
    return false;
  }
  return JOB_SEEKER_POST_REGEX.test(combined);
}

function extractPostContacts({ title = '', snippet = '', url = '' }) {
  const combined = normalizeText(`${title}\n${snippet}`);
  const emails = extractEmails(combined);
  const phones = extractPhones(combined);
  const experienceHint = extractExperienceHint(combined);
  const source = detectSource(url);
  const isJobSeeker = detectJobSeekerPost(title, snippet);

  return {
    source,
    emails,
    primaryEmail: emails[0] || '',
    phones,
    primaryPhone: phones[0] || '',
    experienceHint,
    isJobSeeker,
  };
}

module.exports = {
  normalizeText,
  extractEmails,
  extractPhones,
  extractExperienceHint,
  detectSource,
  detectJobSeekerPost,
  extractPostContacts,
};
