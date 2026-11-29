const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const ejs = require('ejs');
const dotenv = require('dotenv');

dotenv.config();
// Ensure isolated unit/smoke test suite does not connect to the user's live Atlas cluster
process.env.MONGODB_URI = '';

const {
  extractEmails,
  extractPhones,
  extractExperienceHint,
  detectJobSeekerPost,
  extractPostContacts,
} = require('../services/extractor');
const { canonicalizeUrl, parseLinkedInHtml } = require('../services/serperService');
const { app } = require('../server');

test('extractEmails prioritizes @gmail.com, strips punctuation, and cleans LinkedIn glued domains', () => {
  const text =
    'Contact careers@company.in or hr.laravel@gmail.com! "ali.aldam93@gmail.com"ali.aldam93@gmail.com" gmail.comnandamath097@gmail.com ritika.gupta@mwidm.comritika.gupta@mwidm.com Ignore noreply@company.in and dev@example.com.';
  const emails = extractEmails(text);
  assert.deepEqual(emails, [
    'hr.laravel@gmail.com',
    'ali.aldam93@gmail.com',
    'nandamath097@gmail.com',
    'careers@company.in',
    'ritika.gupta@mwidm.com',
  ]);
});

test('extractEmails ranks HR CTA email above LinkedIn commenter email', () => {
  const text =
    'Hiring Java Developer! Share your resume at saniya.s@ellow.io | 54 comments on LinkedIn. Like · Reply. You can reach me at "candidate.seeker@gmail.com".';
  const emails = extractEmails(text);
  assert.equal(emails[0], 'saniya.s@ellow.io');
});

test('extractPhones captures Indian numbers, bold Unicode digits, and ignores LinkedIn activity IDs', () => {
  const snippet =
    'Hiring for 2026! Call +91 98765 43210 or WhatsApp 09123456789 or 📞 +𝟵𝟭 𝟴𝟳𝟯𝟰𝟴 𝟮𝟴𝟳𝟳𝟮. Link https://www.linkedin.com/posts/hr_activity-7265432109876543210-abcd';
  const phones = extractPhones(snippet);
  assert.deepEqual(phones, ['+91 98765 43210', '+91 91234 56789', '+91 87348 28772']);
});

test('detectJobSeekerPost flags OpenToWork posts but preserves hiring posts', () => {
  assert.equal(detectJobSeekerPost('OpenToWork', '#OpenToWork | Immediate Joiner PHP Laravel Developer'), true);
  assert.equal(detectJobSeekerPost('Hiring Laravel Developer', 'We are hiring Laravel Developer (2-4 yrs). Send CV to hr@gmail.com'), false);
});

test('parseLinkedInHtml extracts SocialMediaPosting articleBody and author', () => {
  const html = `<html><head><script type="application/ld+json">${JSON.stringify({
    '@type': 'SocialMediaPosting',
    '@id': 'https://www.linkedin.com/posts/test-123',
    headline: 'Hiring Laravel Dev',
    articleBody: 'Full post body here. Send CV at hr@gmail.com',
    author: { name: 'Priya HR' },
    datePublished: '2026-11-28T10:00:00Z',
  })}</script></head></html>`;
  const parsed = parseLinkedInHtml(html, 'https://www.linkedin.com/posts/test-123');
  assert.equal(parsed.authorName, 'Priya HR');
  assert.ok(parsed.fullText.includes('Full post body here'));
});

test('extractPostContacts extracts email, phone, experience hint, and source', () => {
  const result = extractPostContacts({
    title: 'Hiring PHP Laravel Developer (1-4 years)',
    snippet: 'Urgent opening! Email CV to hiring.php@gmail.com or reach out on 9876543210.',
    url: 'https://www.linkedin.com/posts/abc-123',
  });
  assert.equal(result.source, 'linkedin');
  assert.equal(result.primaryEmail, 'hiring.php@gmail.com');
  assert.equal(result.primaryPhone, '+91 98765 43210');
  assert.equal(result.experienceHint, '1-4 years');
});

test('canonicalizeUrl removes tracking parameters', () => {
  const clean = canonicalizeUrl(
    'https://www.linkedin.com/posts/hiring-123?utm_source=share&trk=public_post&id=5'
  );
  assert.equal(clean, 'https://www.linkedin.com/posts/hiring-123?id=5');
});

test('all EJS templates compile and render cleanly', async () => {
  const viewsDir = path.join(__dirname, '..', 'views');
  const mockStats = {
    totals: { total: 2, pending: 1, sent: 1, rejected: 0, emails: 2, phones: 1 },
    byTrack: {
      laravel: { total: 1, pending: 1, sent: 0, rejected: 0, emails: 1, phones: 1 },
      java: { total: 1, pending: 0, sent: 1, rejected: 0, emails: 1, phones: 0 },
    },
    trackMeta: {
      laravel: { hasResume: true },
      java: { hasResume: false },
    },
    lastFetch: {
      triggeredBy: 'cron',
      totalFound: 10,
      newSaved: 2,
      duplicatesSkipped: 8,
      createdAt: new Date(),
    },
  };
  const mockUser = { username: 'admin', email: 'admin@gmail.com' };
  const mockTracks = [
    {
      slug: 'laravel',
      name: 'PHP / Laravel',
      subtitle: '1–4 Years Experience',
      enabled: true,
      timeRange: 'qdr:w',
      countryCode: 'in',
      queries: [{ label: 'Q1', query: 'site:linkedin.com/posts "Laravel"', enabled: true }],
      emailSubject: 'Application',
      emailBody: 'Hello',
      resume: { filename: 'laravel.pdf', size: 120000, uploadedAt: new Date() },
    },
  ];
  const mockJobs = [
    {
      _id: '507f1f77bcf86cd799439011',
      track: 'laravel',
      source: 'linkedin',
      title: 'Hiring Laravel Developer',
      authorName: 'Priya HR',
      postUrl: 'https://www.linkedin.com/posts/test-1',
      snippet: 'Send resume to hr@gmail.com',
      fullText: 'Line 1\nLine 2\nLine 3\nLine 4\nLine 5 — Full long post text with more than 260 characters '.repeat(5),
      isJobSeeker: false,
      postedAtText: '2 days ago',
      emails: ['hr@gmail.com'],
      primaryEmail: 'hr@gmail.com',
      phones: ['+91 98765 43210'],
      primaryPhone: '+91 98765 43210',
      experienceHint: '1-4 years',
      status: 'pending',
      gmailComposeUrl: 'https://mail.google.com/mail/?view=cm',
    },
  ];

  const renders = [
    ['login.ejs', { error: null, username: 'admin' }],
    ['setup.ejs', { error: null, form: { username: 'admin', email: '' } }],
    ['db-pending.ejs', { dbState: { uriConfigured: false, lastError: 'Not set' } }],
    [
      'dashboard.ejs',
      {
        activePage: 'dashboard',
        stats: mockStats,
        currentUser: mockUser,
        trackFilter: 'all',
        statusFilter: 'pending',
        onlyEmail: false,
        searchQ: '',
        jobs: mockJobs,
        trackTemplates: {},
        mailStatus: { configured: false, label: 'None' },
        serperConfigured: true,
        pagination: { page: 1, totalPages: 1, totalMatching: 1 },
        flashNotice: null,
        flashError: null,
      },
    ],
    [
      'resumes.ejs',
      {
        activePage: 'resumes',
        stats: mockStats,
        currentUser: mockUser,
        tracks: mockTracks,
        notice: null,
        error: null,
      },
    ],
    [
      'settings.ejs',
      {
        activePage: 'settings',
        stats: mockStats,
        currentUser: mockUser,
        tracks: mockTracks,
        logs: [],
        keepAliveUrl: 'http://localhost:3000/api/health',
        cronUrl: 'http://localhost:3000/api/cron/fetch?key=test',
        cronConfigured: true,
        mailStatus: { configured: false, label: 'None' },
        serperConfigured: true,
        notice: null,
        error: null,
      },
    ],
    [
      'account.ejs',
      {
        activePage: 'account',
        stats: mockStats,
        currentUser: mockUser,
        notice: null,
        error: null,
      },
    ],
  ];

  for (const [file, data] of renders) {
    const html = await ejs.renderFile(path.join(viewsDir, file), data);
    assert.ok(html.includes('<!DOCTYPE html>'), `${file} did not render HTML`);
  }
});

test('HTTP server responds cleanly on /api/health, /, and /api/cron/fetch without MongoDB', async () => {
  const server = await new Promise((resolve) => {
    const s = app.listen(0, () => resolve(s));
  });

  try {
    const { port } = server.address();
    const base = `http://127.0.0.1:${port}`;

    const healthRes = await fetch(`${base}/api/health`);
    assert.equal(healthRes.status, 200);
    const healthJson = await healthRes.json();
    assert.equal(healthJson.ok, true);
    assert.equal(healthJson.serperConfigured, true);

    const homeRes = await fetch(`${base}/`);
    assert.equal(homeRes.status, 503);
    const homeHtml = await homeRes.text();
    assert.ok(homeHtml.includes('MongoDB Connect Karna Baaki Hai'));

    const badCronRes = await fetch(`${base}/api/cron/fetch?key=wrong`);
    assert.equal(badCronRes.status, 401);
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
});

test('getMailProviderStatus detects appscript provider when configured', () => {
  const { getMailProviderStatus } = require('../services/mailService');
  const prevProvider = process.env.EMAIL_PROVIDER;
  const prevUrl = process.env.APPS_SCRIPT_URL;
  const prevSecret = process.env.APPS_SCRIPT_SECRET;

  process.env.EMAIL_PROVIDER = 'appscript';
  process.env.APPS_SCRIPT_URL = 'https://script.google.com/macros/s/demo/exec';
  process.env.APPS_SCRIPT_SECRET = 'secret123';

  try {
    const status = getMailProviderStatus();
    assert.equal(status.provider, 'appscript');
    assert.equal(status.configured, true);
  } finally {
    process.env.EMAIL_PROVIDER = prevProvider || 'none';
    process.env.APPS_SCRIPT_URL = prevUrl || '';
    process.env.APPS_SCRIPT_SECRET = prevSecret || '';
  }
});
