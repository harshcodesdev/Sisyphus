export function googleAuthConfig(env = process.env) {
  const hosted = Boolean(env.RAILWAY_ENVIRONMENT || env.PUBLIC_MODE === '1' || env.NODE_ENV === 'production');
  return {
    clientId: env.GOOGLE_CLIENT_ID || env.GMAIL_CLIENT_ID,
    clientSecret: env.GOOGLE_CLIENT_SECRET || env.GMAIL_CLIENT_SECRET,
    allowedEmail: env.GOOGLE_ALLOWED_EMAIL?.trim().toLowerCase() || '',
    openSignup: !hosted || env.ALLOW_SIGNUPS === '1',
    allowGuest: !hosted || env.ALLOW_GUEST === '1',
  };
}

export function googleAuthEnabled({ clientId, clientSecret, allowedEmail = '', openSignup = false }) {
  return Boolean(clientId && clientSecret && (String(allowedEmail).split(',').some((email) => email.trim()) || openSignup));
}
