require('dotenv').config();

const path = require('path');
const express = require('express');
const helmet = require('helmet');
const cookieSession = require('cookie-session');

const { connectDB, getDbState } = require('./config/db');
const { seedInitialData } = require('./services/bootstrap');
const authRoutes = require('./routes/auth');
const dashboardRoutes = require('./routes/dashboard');
const apiRoutes = require('./routes/api');

const app = express();
const PORT = Number(process.env.PORT) || 3000;
const isProd = process.env.NODE_ENV === 'production';

// Required behind Render's TLS reverse proxy for secure cookies & req.ip
app.set('trust proxy', 1);
app.set('view engine', 'ejs');
app.set('views', path.join(__dirname, 'views'));

app.use(
  helmet({
    contentSecurityPolicy: {
      directives: {
        defaultSrc: ["'self'"],
        scriptSrc: ["'self'"],
        styleSrc: ["'self'", "'unsafe-inline'"],
        imgSrc: ["'self'", 'data:'],
        connectSrc: ["'self'"],
        formAction: ["'self'"],
      },
    },
  })
);

app.use(express.urlencoded({ extended: true, limit: '2mb' }));
app.use(express.json({ limit: '2mb' }));
app.use(express.static(path.join(__dirname, 'public')));

const sessionSecret = (process.env.SESSION_SECRET || '').trim();
if (isProd && !sessionSecret) {
  console.warn('[Security] WARNING: SESSION_SECRET is not set in production!');
}

app.use(
  cookieSession({
    name: 'jh_session',
    keys: [sessionSecret || 'dev_only_fallback_secret_key_change_me'],
    maxAge: 7 * 24 * 60 * 60 * 1000, // 7 days
    httpOnly: true,
    sameSite: 'lax',
    secure: isProd,
  })
);

app.use((req, res, next) => {
  res.locals.currentUser = null;
  res.locals.dbState = getDbState();
  next();
});

app.use('/api', apiRoutes);
app.use('/', authRoutes);
app.use('/', dashboardRoutes);

app.use((req, res) => {
  if (req.originalUrl.startsWith('/api/')) {
    return res.status(404).json({ ok: false, message: 'API route not found.' });
  }
  return res.status(404).send('Page not found');
});

app.use((err, req, res, next) => {
  console.error('[Server Error]', err);
  if (req.originalUrl.startsWith('/api/')) {
    return res.status(500).json({ ok: false, message: err.message || 'Internal server error.' });
  }
  return res.status(500).send(`Server Error: ${err.message || 'Something went wrong'}`);
});

async function startServer() {
  const connected = await connectDB();
  if (connected) {
    await seedInitialData();
  } else {
    console.warn('[Startup] Running without active MongoDB connection until MONGODB_URI is configured.');
  }

  app.listen(PORT, () => {
    console.log(`[Server] Listening on http://localhost:${PORT}`);
  });
}

if (require.main === module) {
  startServer().catch((err) => {
    console.error('[Startup Fatal]', err);
    process.exit(1);
  });
}

module.exports = { app, startServer };
