const crypto = require('crypto');
const { connectDB, getDbState } = require('../config/db');
const { seedInitialData } = require('../services/bootstrap');
const User = require('../models/User');

async function requireDb(req, res, next) {
  let state = getDbState();
  if (!state.connected && state.uriConfigured) {
    const ok = await connectDB();
    if (ok) {
      await seedInitialData();
    }
    state = getDbState();
  }

  if (!state.connected) {
    if (req.originalUrl.startsWith('/api/')) {
      return res.status(503).json({
        ok: false,
        code: 'DB_NOT_CONNECTED',
        message: state.lastError || 'MongoDB is not connected.',
      });
    }
    return res.status(503).render('db-pending', {
      dbState: state,
    });
  }

  return next();
}

async function requireAuth(req, res, next) {
  try {
    const userId = req.session && req.session.userId;
    if (!userId) {
      const userCount = await User.countDocuments();
      if (userCount === 0) {
        if (req.originalUrl.startsWith('/api/')) {
          return res.status(401).json({ ok: false, message: 'Setup required.' });
        }
        return res.redirect('/setup');
      }
      if (req.originalUrl.startsWith('/api/')) {
        return res.status(401).json({ ok: false, message: 'Authentication required.' });
      }
      return res.redirect('/login');
    }

    const user = await User.findById(userId).select('username email lastLoginAt').lean();
    if (!user) {
      req.session = null;
      if (req.originalUrl.startsWith('/api/')) {
        return res.status(401).json({ ok: false, message: 'Session expired.' });
      }
      return res.redirect('/login');
    }

    req.currentUser = user;
    res.locals.currentUser = user;
    return next();
  } catch (err) {
    return next(err);
  }
}

function safeEqual(a, b) {
  const bufA = Buffer.from(String(a || ''), 'utf8');
  const bufB = Buffer.from(String(b || ''), 'utf8');
  if (bufA.length === 0 || bufA.length !== bufB.length) {
    return false;
  }
  return crypto.timingSafeEqual(bufA, bufB);
}

function requireCronKey(req, res, next) {
  const expected = (process.env.CRON_SECRET || '').trim();
  const provided = (req.query.key || req.get('x-cron-key') || '').trim();

  if (!expected) {
    return res.status(500).json({
      ok: false,
      message: 'CRON_SECRET is not configured on the server.',
    });
  }

  if (!safeEqual(provided, expected)) {
    return res.status(401).json({
      ok: false,
      message: 'Invalid cron secret key.',
    });
  }

  return next();
}

module.exports = {
  requireDb,
  requireAuth,
  requireCronKey,
};
