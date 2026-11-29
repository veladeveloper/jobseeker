const express = require('express');
const Track = require('../models/Track');
const JobPost = require('../models/JobPost');
const { getDbState } = require('../config/db');
const { requireDb, requireAuth, requireCronKey } = require('../middleware/auth');
const { runFetch, enrichExistingPosts } = require('../services/fetchJobsService');
const {
  MailNotConfiguredError,
  getMailProviderStatus,
  sendApplicationEmail,
} = require('../services/mailService');

const router = express.Router();

const SIMPLE_EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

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

function interpolateBody(template, senderName) {
  return String(template || '').replace(/\{\{\s*SENDER_NAME\s*\}\}/g, senderName || 'Applicant');
}

router.get('/health', (req, res) => {
  res.json({
    ok: true,
    db: getDbState(),
    mail: getMailProviderStatus(),
    serperConfigured: Boolean((process.env.SERPER_API_KEY || '').trim()),
    timestamp: new Date().toISOString(),
  });
});

async function handleCronFetch(req, res, next) {
  try {
    const trackSlug = String(req.query.track || req.body?.track || 'all').trim().toLowerCase();
    const result = await runFetch({
      triggeredBy: 'cron',
      trackSlug: ['laravel', 'java'].includes(trackSlug) ? trackSlug : 'all',
    });
    res.json({ ok: result.status !== 'failed', ...result });
  } catch (err) {
    next(err);
  }
}

router.get('/cron/fetch', requireCronKey, requireDb, handleCronFetch);
router.post('/cron/fetch', requireCronKey, requireDb, handleCronFetch);

router.post('/fetch-now', requireDb, requireAuth, async (req, res, next) => {
  try {
    const trackSlug = String(req.body.track || 'all').trim().toLowerCase();
    const result = await runFetch({
      triggeredBy: 'manual',
      trackSlug: ['laravel', 'java'].includes(trackSlug) ? trackSlug : 'all',
    });
    res.json({ ok: result.status !== 'failed', ...result });
  } catch (err) {
    next(err);
  }
});

router.post('/enrich-now', requireDb, requireAuth, async (req, res, next) => {
  try {
    const summary = await enrichExistingPosts({ limit: 60 });
    res.json({ ok: true, ...summary });
  } catch (err) {
    next(err);
  }
});

router.post('/jobs/:id/approve', requireDb, requireAuth, async (req, res, next) => {
  try {
    const job = await JobPost.findById(req.params.id);
    if (!job) {
      return res.status(404).json({ ok: false, message: 'Job post not found.' });
    }

    const editedEmail = String(req.body.primaryEmail ?? job.primaryEmail ?? '')
      .trim()
      .toLowerCase();
    const editedPhone = String(req.body.primaryPhone ?? job.primaryPhone ?? '').trim();
    const editedNotes = String(req.body.notes ?? job.notes ?? '').trim();

    if (editedEmail !== job.primaryEmail) {
      job.primaryEmail = editedEmail;
      if (editedEmail && !job.emails.includes(editedEmail)) {
        job.emails.unshift(editedEmail);
      }
    }
    job.primaryPhone = editedPhone;
    job.notes = editedNotes;

    if (!SIMPLE_EMAIL_REGEX.test(job.primaryEmail)) {
      await job.save();
      return res.status(400).json({
        ok: false,
        code: 'INVALID_EMAIL',
        message: 'Valid HR email address enter karein before Approve & Send.',
      });
    }

    const track = await Track.findOne({ slug: job.track });
    if (!track) {
      return res.status(404).json({ ok: false, message: 'Track configuration missing.' });
    }

    const senderName = (process.env.SENDER_NAME || 'Job Applicant').trim();
    const subject = String(req.body.subject || track.emailSubject || 'Job Application').trim();
    const body = interpolateBody(req.body.body || track.emailBody || '', senderName);

    const attachment =
      track.resume && track.resume.data && track.resume.data.length > 0
        ? {
            filename: track.resume.filename || `${track.slug}-resume.pdf`,
            contentType: track.resume.contentType || 'application/pdf',
            data: track.resume.data,
          }
        : null;

    if (!attachment) {
      await job.save();
      return res.status(400).json({
        ok: false,
        code: 'MISSING_RESUME',
        message: `${track.name} ka Resume PDF upload nahi hai! Sidebar ke niche "Upload Resume" par jakar PDF upload karein.`,
      });
    }

    try {
      const sentInfo = await sendApplicationEmail({
        to: job.primaryEmail,
        subject,
        body,
        attachment,
      });

      job.status = 'sent';
      job.approvedAt = new Date();
      job.sentAt = new Date();
      job.emailProvider = sentInfo.provider;
      job.emailMessageId = sentInfo.messageId;
      job.lastError = '';
      await job.save();

      return res.json({
        ok: true,
        message: `Email sent to ${job.primaryEmail} via ${sentInfo.provider}!`,
        job: { _id: job._id, status: job.status, sentAt: job.sentAt },
      });
    } catch (sendErr) {
      job.lastError = sendErr.message;
      await job.save();

      if (sendErr instanceof MailNotConfiguredError) {
        return res.status(400).json({
          ok: false,
          code: 'MAIL_NOT_CONFIGURED',
          message: sendErr.message,
          gmailComposeUrl: buildGmailComposeUrl({
            to: job.primaryEmail,
            subject,
            body,
          }),
        });
      }

      return res.status(502).json({
        ok: false,
        code: 'MAIL_SEND_FAILED',
        message: sendErr.message,
      });
    }
  } catch (err) {
    return next(err);
  }
});

router.post('/jobs/:id/mark-sent', requireDb, requireAuth, async (req, res, next) => {
  try {
    const job = await JobPost.findById(req.params.id);
    if (!job) return res.status(404).json({ ok: false, message: 'Job post not found.' });

    if (req.body.primaryEmail !== undefined) {
      job.primaryEmail = String(req.body.primaryEmail).trim().toLowerCase();
    }
    if (req.body.primaryPhone !== undefined) {
      job.primaryPhone = String(req.body.primaryPhone).trim();
    }
    job.status = 'sent';
    job.approvedAt = job.approvedAt || new Date();
    job.sentAt = new Date();
    job.emailProvider = job.emailProvider || 'manual';
    job.lastError = '';
    await job.save();

    return res.json({ ok: true, message: 'Marked as Sent!' });
  } catch (err) {
    return next(err);
  }
});

router.post('/jobs/:id/reject', requireDb, requireAuth, async (req, res, next) => {
  try {
    const job = await JobPost.findByIdAndUpdate(
      req.params.id,
      { status: 'rejected' },
      { new: true }
    );
    if (!job) return res.status(404).json({ ok: false, message: 'Job post not found.' });
    return res.json({ ok: true, message: 'Post skipped.' });
  } catch (err) {
    return next(err);
  }
});

router.post('/jobs/:id/restore', requireDb, requireAuth, async (req, res, next) => {
  try {
    const job = await JobPost.findByIdAndUpdate(
      req.params.id,
      { status: 'pending', lastError: '' },
      { new: true }
    );
    if (!job) return res.status(404).json({ ok: false, message: 'Job post not found.' });
    return res.json({ ok: true, message: 'Restored to Pending queue.' });
  } catch (err) {
    return next(err);
  }
});

router.patch('/jobs/:id', requireDb, requireAuth, async (req, res, next) => {
  try {
    const updates = {};
    if (req.body.primaryEmail !== undefined) {
      updates.primaryEmail = String(req.body.primaryEmail).trim().toLowerCase();
    }
    if (req.body.primaryPhone !== undefined) {
      updates.primaryPhone = String(req.body.primaryPhone).trim();
    }
    if (req.body.notes !== undefined) {
      updates.notes = String(req.body.notes).trim();
    }

    const job = await JobPost.findByIdAndUpdate(req.params.id, updates, { new: true });
    if (!job) return res.status(404).json({ ok: false, message: 'Job post not found.' });
    return res.json({ ok: true, message: 'Contact details saved.', job });
  } catch (err) {
    return next(err);
  }
});

router.delete('/jobs/:id', requireDb, requireAuth, async (req, res, next) => {
  try {
    const job = await JobPost.findByIdAndDelete(req.params.id);
    if (!job) return res.status(404).json({ ok: false, message: 'Job post not found.' });
    return res.json({ ok: true, message: 'Post deleted from MongoDB.' });
  } catch (err) {
    return next(err);
  }
});

module.exports = router;
