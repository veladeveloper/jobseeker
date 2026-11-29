class MailNotConfiguredError extends Error {
  constructor(message) {
    super(message);
    this.name = 'MailNotConfiguredError';
  }
}

function getProviderName() {
  return (process.env.EMAIL_PROVIDER || 'none').trim().toLowerCase();
}

function getMailProviderStatus() {
  const provider = getProviderName();
  const senderName = (process.env.SENDER_NAME || 'Anshul Saini').trim();

  if (provider === 'appscript') {
    const missing = ['APPS_SCRIPT_URL', 'APPS_SCRIPT_SECRET'].filter(
      (key) => !(process.env[key] || '').trim()
    );
    return {
      provider: 'appscript',
      configured: missing.length === 0,
      senderEmail: (process.env.GMAIL_USER || '').trim(),
      senderName,
      missing,
      label: 'Google Apps Script (Gmail HTTPS)',
    };
  }

  if (provider === 'gmail') {
    const missing = ['GMAIL_USER', 'GMAIL_CLIENT_ID', 'GMAIL_CLIENT_SECRET', 'GMAIL_REFRESH_TOKEN'].filter(
      (key) => !(process.env[key] || '').trim()
    );
    return {
      provider: 'gmail',
      configured: missing.length === 0,
      senderEmail: (process.env.GMAIL_USER || '').trim(),
      senderName,
      missing,
      label: 'Gmail REST API (OAuth2)',
    };
  }

  if (provider === 'brevo') {
    const missing = ['BREVO_API_KEY', 'BREVO_SENDER_EMAIL'].filter(
      (key) => !(process.env[key] || '').trim()
    );
    return {
      provider: 'brevo',
      configured: missing.length === 0,
      senderEmail: (process.env.BREVO_SENDER_EMAIL || '').trim(),
      senderName,
      missing,
      label: 'Brevo HTTP API',
    };
  }

  return {
    provider: 'none',
    configured: false,
    senderEmail: '',
    senderName,
    missing: ['EMAIL_PROVIDER'],
    label: 'Not configured (Gmail Compose Fallback)',
  };
}

function encodeRfc2047(text) {
  return `=?UTF-8?B?${Buffer.from(String(text || ''), 'utf8').toString('base64')}?=`;
}

function wrapBase64(base64Str) {
  return base64Str.replace(/.{1,76}/g, '$&\r\n').trimEnd();
}

function buildRawMimeMessage({ fromName, fromEmail, to, subject, body, attachment }) {
  const safeFromName = String(fromName || '').replace(/["\r\n]/g, '');
  const headers = [
    `From: "${safeFromName}" <${fromEmail}>`,
    `To: ${to}`,
    `Subject: ${encodeRfc2047(subject)}`,
    'MIME-Version: 1.0',
  ];

  if (attachment && attachment.data && attachment.data.length > 0) {
    const boundary = `----=_JobHunter_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
    const safeFilename = String(attachment.filename || 'resume.pdf').replace(/["\r\n]/g, '_');
    const contentType = attachment.contentType || 'application/pdf';

    headers.push(`Content-Type: multipart/mixed; boundary="${boundary}"`);

    const parts = [
      headers.join('\r\n'),
      '',
      `--${boundary}`,
      'Content-Type: text/plain; charset="UTF-8"',
      'Content-Transfer-Encoding: base64',
      '',
      wrapBase64(Buffer.from(String(body || ''), 'utf8').toString('base64')),
      `--${boundary}`,
      `Content-Type: ${contentType}; name="${safeFilename}"`,
      'Content-Transfer-Encoding: base64',
      `Content-Disposition: attachment; filename="${safeFilename}"`,
      '',
      wrapBase64(Buffer.from(attachment.data).toString('base64')),
      `--${boundary}--`,
      '',
    ];

    return parts.join('\r\n');
  }

  headers.push('Content-Type: text/plain; charset="UTF-8"');
  headers.push('Content-Transfer-Encoding: base64');

  return [
    headers.join('\r\n'),
    '',
    wrapBase64(Buffer.from(String(body || ''), 'utf8').toString('base64')),
    '',
  ].join('\r\n');
}

async function getGmailAccessToken() {
  const params = new URLSearchParams({
    client_id: process.env.GMAIL_CLIENT_ID.trim(),
    client_secret: process.env.GMAIL_CLIENT_SECRET.trim(),
    refresh_token: process.env.GMAIL_REFRESH_TOKEN.trim(),
    grant_type: 'refresh_token',
  });

  const res = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: params.toString(),
    signal: AbortSignal.timeout(12000),
  });

  const data = await res.json().catch(() => ({}));
  if (!res.ok || !data.access_token) {
    throw new Error(`Gmail OAuth token error: ${data.error_description || data.error || res.status}`);
  }
  return data.access_token;
}

async function sendViaGmailApi({ to, subject, body, attachment, status }) {
  const accessToken = await getGmailAccessToken();
  const rawMime = buildRawMimeMessage({
    fromName: status.senderName,
    fromEmail: status.senderEmail,
    to,
    subject,
    body,
    attachment,
  });

  const rawBase64Url = Buffer.from(rawMime, 'utf8')
    .toString('base64')
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/, '');

  const res = await fetch('https://gmail.googleapis.com/gmail/v1/users/me/messages/send', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${accessToken}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({ raw: rawBase64Url }),
    signal: AbortSignal.timeout(15000),
  });

  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(`Gmail send error (${res.status}): ${data.error?.message || JSON.stringify(data)}`);
  }

  return {
    provider: 'gmail',
    messageId: data.id || '',
  };
}

async function sendViaAppsScript({ to, subject, body, attachment, status }) {
  const scriptUrl = process.env.APPS_SCRIPT_URL.trim();
  const payload = {
    secret: process.env.APPS_SCRIPT_SECRET.trim(),
    to,
    subject,
    body,
    senderName: status.senderName,
  };

  if (attachment && attachment.data && attachment.data.length > 0) {
    payload.attachmentName = attachment.filename || 'resume.pdf';
    payload.attachmentMime = attachment.contentType || 'application/pdf';
    payload.attachmentBase64 = Buffer.from(attachment.data).toString('base64');
  }

  const res = await fetch(scriptUrl, {
    method: 'POST',
    redirect: 'follow',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
    signal: AbortSignal.timeout(20000),
  });

  const text = await res.text();
  let data = {};
  try {
    data = JSON.parse(text);
  } catch {
    throw new Error(`Apps Script returned non-JSON (${res.status}): ${text.slice(0, 180)}`);
  }

  if (!res.ok || !data.ok) {
    throw new Error(`Apps Script error: ${data.message || res.status}`);
  }

  return {
    provider: 'appscript',
    messageId: `quota_left_${data.remainingQuota ?? 'unknown'}`,
  };
}

async function sendViaBrevoApi({ to, subject, body, attachment, status }) {
  const payload = {
    sender: {
      name: status.senderName,
      email: status.senderEmail,
    },
    replyTo: {
      name: status.senderName,
      email: status.senderEmail,
    },
    to: [{ email: to }],
    subject,
    textContent: body,
  };

  if (attachment && attachment.data && attachment.data.length > 0) {
    payload.attachment = [
      {
        name: attachment.filename || 'resume.pdf',
        content: Buffer.from(attachment.data).toString('base64'),
      },
    ];
  }

  const res = await fetch('https://api.brevo.com/v3/smtp/email', {
    method: 'POST',
    headers: {
      'api-key': process.env.BREVO_API_KEY.trim(),
      'Content-Type': 'application/json',
      Accept: 'application/json',
    },
    body: JSON.stringify(payload),
    signal: AbortSignal.timeout(15000),
  });

  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(`Brevo API error (${res.status}): ${data.message || JSON.stringify(data)}`);
  }

  return {
    provider: 'brevo',
    messageId: data.messageId || '',
  };
}

async function sendApplicationEmail({ to, subject, body, attachment }) {
  const status = getMailProviderStatus();
  if (!status.configured) {
    throw new MailNotConfiguredError(
      `Email provider "${status.provider}" is not configured (missing: ${status.missing.join(', ')}).`
    );
  }

  if (status.provider === 'appscript') {
    return sendViaAppsScript({ to, subject, body, attachment, status });
  }

  if (status.provider === 'gmail') {
    return sendViaGmailApi({ to, subject, body, attachment, status });
  }

  if (status.provider === 'brevo') {
    return sendViaBrevoApi({ to, subject, body, attachment, status });
  }

  throw new MailNotConfiguredError('Unsupported EMAIL_PROVIDER setting.');
}

module.exports = {
  MailNotConfiguredError,
  getMailProviderStatus,
  sendApplicationEmail,
};
