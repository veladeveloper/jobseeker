const express = require('express');
const User = require('../models/User');
const { requireDb, requireAuth } = require('../middleware/auth');
const { loadSidebarStats } = require('../services/statsService');

const router = express.Router();

// Simple in-memory rate limiter for login attempts per IP
const loginAttempts = new Map();
const MAX_ATTEMPTS = 15;
const WINDOW_MS = 15 * 60 * 1000;

function checkRateLimit(ip) {
  const now = Date.now();
  const entry = loginAttempts.get(ip);
  if (!entry || now - entry.windowStart > WINDOW_MS) {
    loginAttempts.set(ip, { count: 1, windowStart: now });
    return true;
  }
  if (entry.count >= MAX_ATTEMPTS) {
    return false;
  }
  entry.count += 1;
  return true;
}

function resetRateLimit(ip) {
  loginAttempts.delete(ip);
}

router.get('/setup', requireDb, async (req, res, next) => {
  try {
    const userCount = await User.countDocuments();
    if (userCount > 0) {
      return res.redirect('/login');
    }
    return res.render('setup', { error: null, form: { username: 'admin', email: '' } });
  } catch (err) {
    return next(err);
  }
});

router.post('/setup', requireDb, async (req, res, next) => {
  try {
    const userCount = await User.countDocuments();
    if (userCount > 0) {
      return res.redirect('/login');
    }

    const username = String(req.body.username || '').trim().toLowerCase();
    const email = String(req.body.email || '').trim().toLowerCase();
    const password = String(req.body.password || '');
    const confirmPassword = String(req.body.confirmPassword || '');

    if (username.length < 3) {
      return res.status(400).render('setup', {
        error: 'Username kam se kam 3 characters ka hona chahiye.',
        form: { username, email },
      });
    }
    if (password.length < 6) {
      return res.status(400).render('setup', {
        error: 'Password kam se kam 6 characters ka hona chahiye.',
        form: { username, email },
      });
    }
    if (password !== confirmPassword) {
      return res.status(400).render('setup', {
        error: 'Password aur Confirm Password match nahi kar rahe.',
        form: { username, email },
      });
    }

    const passwordHash = await User.hashPassword(password);
    const user = await User.create({
      username,
      email,
      passwordHash,
      lastLoginAt: new Date(),
    });

    req.session.userId = String(user._id);
    return res.redirect('/');
  } catch (err) {
    return next(err);
  }
});

router.get('/login', requireDb, async (req, res, next) => {
  try {
    const userCount = await User.countDocuments();
    if (userCount === 0) {
      return res.redirect('/setup');
    }

    if (req.session && req.session.userId) {
      const existing = await User.exists({ _id: req.session.userId });
      if (existing) {
        return res.redirect('/');
      }
      req.session = null;
    }

    return res.render('login', { error: null, username: '' });
  } catch (err) {
    return next(err);
  }
});

router.post('/login', requireDb, async (req, res, next) => {
  try {
    const userCount = await User.countDocuments();
    if (userCount === 0) {
      return res.redirect('/setup');
    }

    const ip = req.ip || 'unknown';
    if (!checkRateLimit(ip)) {
      return res.status(429).render('login', {
        error: 'Bahut zyada login attempts ho gaye. 15 minute baad try karein.',
        username: String(req.body.username || ''),
      });
    }

    const identifier = String(req.body.username || '').trim().toLowerCase();
    const password = String(req.body.password || '');

    if (!identifier || !password) {
      return res.status(400).render('login', {
        error: 'Username/Email aur Password dono enter karein.',
        username: identifier,
      });
    }

    const user = await User.findOne({
      $or: [{ username: identifier }, { email: identifier }],
    });

    if (!user || !(await user.verifyPassword(password))) {
      return res.status(401).render('login', {
        error: 'Invalid username ya password.',
        username: identifier,
      });
    }

    resetRateLimit(ip);
    user.lastLoginAt = new Date();
    await user.save();

    req.session.userId = String(user._id);
    return res.redirect('/');
  } catch (err) {
    return next(err);
  }
});

router.post('/logout', (req, res) => {
  req.session = null;
  res.redirect('/login');
});

router.get('/account', requireDb, requireAuth, async (req, res, next) => {
  try {
    const stats = await loadSidebarStats();
    res.render('account', {
      activePage: 'account',
      stats,
      notice: null,
      error: null,
    });
  } catch (err) {
    next(err);
  }
});

router.post('/account', requireDb, requireAuth, async (req, res, next) => {
  try {
    const stats = await loadSidebarStats();
    const email = String(req.body.email || '').trim().toLowerCase();
    const currentPassword = String(req.body.currentPassword || '');
    const newPassword = String(req.body.newPassword || '');
    const confirmPassword = String(req.body.confirmPassword || '');

    const user = await User.findById(req.currentUser._id);
    if (!user) {
      req.session = null;
      return res.redirect('/login');
    }

    if (newPassword || currentPassword) {
      if (!(await user.verifyPassword(currentPassword))) {
        return res.status(400).render('account', {
          activePage: 'account',
          stats,
          notice: null,
          error: 'Current password galat hai.',
        });
      }
      if (newPassword.length < 6) {
        return res.status(400).render('account', {
          activePage: 'account',
          stats,
          notice: null,
          error: 'New password kam se kam 6 characters ka hona chahiye.',
        });
      }
      if (newPassword !== confirmPassword) {
        return res.status(400).render('account', {
          activePage: 'account',
          stats,
          notice: null,
          error: 'New password aur Confirm password match nahi kar rahe.',
        });
      }
      user.passwordHash = await User.hashPassword(newPassword);
    }

    user.email = email;
    await user.save();

    res.locals.currentUser = {
      _id: user._id,
      username: user.username,
      email: user.email,
      lastLoginAt: user.lastLoginAt,
    };

    return res.render('account', {
      activePage: 'account',
      stats,
      notice: 'Account details MongoDB mein update ho gayi!',
      error: null,
    });
  } catch (err) {
    return next(err);
  }
});

module.exports = router;
