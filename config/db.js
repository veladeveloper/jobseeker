const dns = require('dns');
const mongoose = require('mongoose');

const dbState = {
  connected: false,
  connecting: false,
  uriConfigured: Boolean(process.env.MONGODB_URI && process.env.MONGODB_URI.trim()),
  lastError: null,
  lastConnectedAt: null,
};

function applyPublicDnsIfLoopback() {
  try {
    const servers = dns.getServers();
    const onlyLoopback =
      servers.length === 0 ||
      servers.every((s) => s === '127.0.0.1' || s === '::1');
    if (onlyLoopback) {
      dns.setServers(['8.8.8.8', '1.1.1.1']);
    }
  } catch {
    // Ignore if environment forbids changing DNS servers
  }
}

async function connectDB() {
  const uri = (process.env.MONGODB_URI || '').trim();
  dbState.uriConfigured = Boolean(uri);

  if (!uri) {
    dbState.connected = false;
    dbState.lastError = 'MONGODB_URI is not set in environment variables.';
    return false;
  }

  if (mongoose.connection.readyState === 1) {
    dbState.connected = true;
    dbState.lastError = null;
    return true;
  }

  if (dbState.connecting) {
    return false;
  }

  dbState.connecting = true;
  try {
    if (uri.startsWith('mongodb+srv://')) {
      applyPublicDnsIfLoopback();
    }
    await mongoose.connect(uri, {
      serverSelectionTimeoutMS: 8000,
    });
    dbState.connected = true;
    dbState.lastError = null;
    dbState.lastConnectedAt = new Date();
    return true;
  } catch (err) {
    dbState.connected = false;
    dbState.lastError = err.message || 'MongoDB connection failed.';
    console.error('[DB] Connection failed:', dbState.lastError);
    return false;
  } finally {
    dbState.connecting = false;
  }
}

mongoose.connection.on('disconnected', () => {
  dbState.connected = false;
});

mongoose.connection.on('reconnected', () => {
  dbState.connected = true;
  dbState.lastError = null;
});

function getDbState() {
  return {
    ...dbState,
    connected: mongoose.connection.readyState === 1,
    readyState: mongoose.connection.readyState,
  };
}

module.exports = {
  connectDB,
  getDbState,
};
