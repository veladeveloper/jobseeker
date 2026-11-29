const express = require('express');
const multer = require('multer');
const Track = require('../models/Track');
const JobPost = require('../models/JobPost');
const FetchLog = require('../models/FetchLog');
const { requireDb, requireAuth } = require('../middleware/auth');
const { loadSidebarStats } = require('../services/statsService');
const { getMailProviderStatus } = require('../services/mailService');
const { extractPostContacts } = require('../services/extractor');
const { canonicalizeUrl } = require('../services/serperService');

const router = express.Router();

const upload = multer({
  storage: multer.memoryStorage(),
  limits: {
    fileSize: 5 * 1024 * 1024, // 5 MB max for MongoDB document comfort
  },
  fileFilter: (req, file, cb) => {
    const isPdf =
      file.mimetype === 'application/pdf' ||
      String(file.originalname || '').toLowerCase().endsWith('.pdf');
    if (!isPdf) {
      return cb(new Error('Sirf PDF file (.pdf) upload karein.'));
    }
    return cb(null, true);
  },
});

function buildGmailComposeUrl({ to, subject, body }) {
  const params = new URLSearchParams({
    view: 'cm',
    fs: '1',
    to: to || '',
    su: subject || '',
    body: body || '',
  });
  return `https://mail.google.com/mail/?${params.toString()}`;
}

function escapeRegex(str) {
  return String(str).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

router.get('/', requireDb, requireAuth, async (req, res, next) => {
  try {
    const trackFilter = ['laravel', 'java'].includes(req.query.track) ? req.query.track : 'all';
    const statusFilter = ['pending', 'sent', 'rejected', 'all'].includes(req.query.status)
      ? req.query.status
      : 'pending';
    const onlyEmail = req.query.onlyEmail === '1';
    const searchQ = String(req.query.q || '').trim();
    const page = Math.max(parseInt(req.query.page, 10) || 1, 1);
    const limit = 20;

    const mongoQuery = {};
    if (trackFilter !== 'all') mongoQuery.track = trackFilter;
    if (statusFilter !== 'all') mongoQuery.status = statusFilter;
    if (onlyEmail) {
      mongoQuery.primaryEmail = { $nin: ['', null] };
    }
    if (searchQ) {
      const regex = new RegExp(escapeRegex(searchQ), 'i');
      mongoQuery.$or = [
        { title: regex },
        { authorName: regex },
        { fullText: regex },
        { snippet: regex },
        { primaryEmail: regex },
        { primaryPhone: regex },
      ];
    }

    const [stats, tracks, totalMatching, jobs] = await Promise.all([
      loadSidebarStats(),
      Track.find({}).select('slug name emailSubject emailBody').lean(),
      JobPost.countDocuments(mongoQuery),
      JobPost.find(mongoQuery)
        .sort({ createdAt: -1 })
        .skip((page - 1) * limit)
        .limit(limit)
        .lean(),
    ]);

    const trackTemplates = {};
    const senderName = (process.env.SENDER_NAME || 'Job Applicant').trim();
    for (const t of tracks) {
      trackTemplates[t.slug] = {
        name: t.name,
        emailSubject: t.emailSubject || '',
        emailBody: String(t.emailBody || '').replace(/\{\{\s*SENDER_NAME\s*\}\}/g, senderName),
      };
    }

    const jobsWithCompose = jobs.map((job) => {
      const tpl = trackTemplates[job.track] || { emailSubject: '', emailBody: '' };
      return {
        ...job,
        gmailComposeUrl: buildGmailComposeUrl({
          to: job.primaryEmail,
          subject: tpl.emailSubject,
          body: tpl.emailBody,
        }),
      };
    });

    const totalPages = Math.max(Math.ceil(totalMatching / limit), 1);

    res.render('dashboard', {
      activePage: trackFilter === 'laravel' ? 'laravel' : trackFilter === 'java' ? 'java' : 'dashboard',
      stats,
      trackFilter,
      statusFilter,
      onlyEmail,
      searchQ,
      jobs: jobsWithCompose,
      trackTemplates,
      mailStatus: getMailProviderStatus(),
      serperConfigured: Boolean((process.env.SERPER_API_KEY || '').trim()),
      pagination: { page, totalPages, totalMatching },
      flashNotice: req.query.notice || null,
      flashError: req.query.error || null,
    });
  } catch (err) {
    next(err);
  }
});

router.post('/jobs/manual', requireDb, requireAuth, async (req, res, next) => {
  try {
    const track = ['laravel', 'java'].includes(req.body.track) ? req.body.track : 'laravel';
    const title = String(req.body.title || '').trim() || 'LinkedIn Hiring Post';
    const rawUrl = String(req.body.postUrl || '').trim();
    const snippet = String(req.body.snippet || '').trim();

    const postUrl = rawUrl
      ? canonicalizeUrl(rawUrl)
      : `manual://${track}/${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;

    const existing = await JobPost.exists({ postUrl });
    if (existing) {
      return res.redirect('/?error=' + encodeURIComponent('Ye LinkedIn post URL pehle se saved hai.'));
    }

    const contacts = extractPostContacts({ title, snippet, url: postUrl });
    const manualEmail = String(req.body.primaryEmail || '').trim().toLowerCase();
    const manualPhone = String(req.body.primaryPhone || '').trim();

    const primaryEmail = manualEmail || contacts.primaryEmail;
    const primaryPhone = manualPhone || contacts.primaryPhone;
    const emails = primaryEmail
      ? Array.from(new Set([primaryEmail, ...contacts.emails]))
      : contacts.emails;
    const phones = primaryPhone
      ? Array.from(new Set([primaryPhone, ...contacts.phones]))
      : contacts.phones;

    await JobPost.create({
      track,
      source: rawUrl ? contacts.source : 'manual',
      title,
      postUrl,
      snippet,
      fullText: snippet,
      postedAtText: 'Added manually',
      searchQuery: 'Manual entry',
      emails,
      primaryEmail,
      phones,
      primaryPhone,
      experienceHint: contacts.experienceHint,
      status: 'pending',
    });

    return res.redirect(
      `/?track=${track}&notice=` + encodeURIComponent('Post + extracted email/phone MongoDB mein save ho gayi!')
    );
  } catch (err) {
    return next(err);
  }
});

router.get('/resumes', requireDb, requireAuth, async (req, res, next) => {
  try {
    const [stats, tracks] = await Promise.all([
      loadSidebarStats(),
      Track.find({}).select('slug name subtitle resume.filename resume.size resume.uploadedAt').lean(),
    ]);

    res.render('resumes', {
      activePage: 'resumes',
      stats,
      tracks,
      notice: req.query.notice || null,
      error: req.query.error || null,
    });
  } catch (err) {
    next(err);
  }
});

router.post('/resumes/:slug', requireDb, requireAuth, (req, res, next) => {
  upload.single('resumeFile')(req, res, async (uploadErr) => {
    try {
      if (uploadErr) {
        return res.redirect('/resumes?error=' + encodeURIComponent(uploadErr.message));
      }
      const slug = req.params.slug;
      if (!['laravel', 'java'].includes(slug)) {
        return res.redirect('/resumes?error=' + encodeURIComponent('Invalid track selected.'));
      }
      if (!req.file || !req.file.buffer) {
        return res.redirect('/resumes?error=' + encodeURIComponent('Kripya ek PDF file select karein.'));
      }

      // Check PDF magic bytes (%PDF-)
      if (req.file.buffer.slice(0, 5).toString('ascii') !== '%PDF-') {
        return res.redirect(
          '/resumes?error=' + encodeURIComponent('Uploaded file valid PDF nahi lag rahi.')
        );
      }

      await Track.findOneAndUpdate(
        { slug },
        {
          $set: {
            resume: {
              filename: req.file.originalname,
              contentType: 'application/pdf',
              size: req.file.size,
              data: req.file.buffer,
              uploadedAt: new Date(),
            },
          },
        }
      );

      return res.redirect(
        '/resumes?notice=' +
          encodeURIComponent(`${slug.toUpperCase()} Resume MongoDB mein save ho gaya!`)
      );
    } catch (err) {
      return next(err);
    }
  });
});

router.get('/resumes/:slug/download', requireDb, requireAuth, async (req, res, next) => {
  try {
    const track = await Track.findOne({ slug: req.params.slug }).select('resume');
    if (!track || !track.resume || !track.resume.data) {
      return res.status(404).send('Resume not uploaded yet.');
    }

    const safeName = String(track.resume.filename || 'resume.pdf').replace(/["\r\n]/g, '_');
    res.setHeader('Content-Type', track.resume.contentType || 'application/pdf');
    res.setHeader('Content-Disposition', `inline; filename="${safeName}"`);
    return res.send(track.resume.data);
  } catch (err) {
    return next(err);
  }
});

router.get('/settings', requireDb, requireAuth, async (req, res, next) => {
  try {
    const [stats, tracks, logs] = await Promise.all([
      loadSidebarStats(),
      Track.find({}).select('-resume.data').lean(),
      FetchLog.find({}).sort({ createdAt: -1 }).limit(10).lean(),
    ]);

    const baseUrl =
      (process.env.APP_BASE_URL || '').trim().replace(/\/+$/, '') ||
      `${req.protocol}://${req.get('host')}`;
    const cronSecret = (process.env.CRON_SECRET || '').trim();
    const keepAliveUrl = `${baseUrl}/api/health`;
    const cronUrl = cronSecret
      ? `${baseUrl}/api/cron/fetch?key=${encodeURIComponent(cronSecret)}`
      : 'CRON_SECRET not set in .env';

    res.render('settings', {
      activePage: 'settings',
      stats,
      tracks,
      logs,
      keepAliveUrl,
      cronUrl,
      cronConfigured: Boolean(cronSecret),
      mailStatus: getMailProviderStatus(),
      serperConfigured: Boolean((process.env.SERPER_API_KEY || '').trim()),
      notice: req.query.notice || null,
      error: req.query.error || null,
    });
  } catch (err) {
    next(err);
  }
});

router.post('/settings/:slug', requireDb, requireAuth, async (req, res, next) => {
  try {
    const slug = req.params.slug;
    if (!['laravel', 'java'].includes(slug)) {
      return res.redirect('/settings?error=' + encodeURIComponent('Invalid track.'));
    }

    const labels = [].concat(req.body.queryLabel || []);
    const queriesRaw = [].concat(req.body.queryText || []);
    const enabledIndexes = new Set([].concat(req.body.queryEnabled || []).map(String));

    const queries = [];
    for (let i = 0; i < queriesRaw.length; i += 1) {
      const qText = String(queriesRaw[i] || '').trim();
      if (!qText) continue;
      queries.push({
        label: String(labels[i] || `Query ${i + 1}`).trim(),
        query: qText,
        enabled: enabledIndexes.has(String(i)),
      });
    }

    const timeRange = ['qdr:d', 'qdr:w', 'qdr:m'].includes(req.body.timeRange)
      ? req.body.timeRange
      : 'qdr:w';
    const countryCode = String(req.body.countryCode || '').trim().toLowerCase();
    const emailSubject = String(req.body.emailSubject || '').trim();
    const emailBody = String(req.body.emailBody || '').trim();
    const enabled = req.body.trackEnabled === 'on';

    await Track.findOneAndUpdate(
      { slug },
      {
        $set: {
          enabled,
          timeRange,
          countryCode,
          queries,
          emailSubject,
          emailBody,
        },
      }
    );

    return res.redirect(
      '/settings?notice=' + encodeURIComponent(`${slug.toUpperCase()} settings saved!`)
    );
  } catch (err) {
    return next(err);
  }
});

module.exports = router;
