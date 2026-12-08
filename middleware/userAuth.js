
const crypto = require('node:crypto');

const {
  getUserById
} = require('../services/userAccountService');

// Regular users have their own session cookie.
// This is separate from the administrator session.
const COOKIE_NAME = 'shelfspace_user';
const SESSION_SECONDS = 2 * 60 * 60;

// A separate secret is required for regular users.
function isUserAuthConfigured() {
  return (
    typeof process.env.USER_SESSION_SECRET === 'string' &&
    Buffer.byteLength(
      process.env.USER_SESSION_SECRET,
      'utf8'
    ) >= 32
  );
}

// Set Secure cookies on deployed applications.
function cookieSecurity() {
  return (
    process.env.NODE_ENV === 'production' ||
    Boolean(process.env.RAILWAY_ENVIRONMENT)
  ) ? '; Secure' : '';
}

// Produce an HMAC signature that prevents users
// from changing their identity inside the cookie.
function signPayload(payload) {
  return crypto
    .createHmac(
      'sha256',
      process.env.USER_SESSION_SECRET
    )
    .update(payload)
    .digest('hex');
}

// Create a two-hour session after successful login.
function makeUserLoginCookie(userId) {
  if (!isUserAuthConfigured()) {
    throw new Error(
      'User authentication is not configured.'
    );
  }

  const id = Number(userId);

  if (
    !Number.isSafeInteger(id) ||
    id < 1 ||
    id > 4294967295
  ) {
    throw new Error('Invalid user ID.');
  }

  const expires =
    Math.floor(Date.now() / 1000) + SESSION_SECONDS;

  const nonce = crypto
    .randomBytes(16)
    .toString('hex');

  const payload = `${id}.${expires}.${nonce}`;
  const signature = signPayload(payload);
  const token = `${payload}.${signature}`;

  return (
    `${COOKIE_NAME}=${token}; ` +
    'Path=/; HttpOnly; SameSite=Strict; ' +
    `Max-Age=${SESSION_SECONDS}` +
    cookieSecurity()
  );
}

// Read the regular-user cookie from a request.
function readUserCookie(req) {
  const header = req.headers.cookie;

  if (typeof header !== 'string') {
    return null;
  }

  const entry = header
    .split(';')
    .map(part => part.trim())
    .find(part =>
      part.startsWith(`${COOKIE_NAME}=`)
    );

  return entry
    ? entry.slice(COOKIE_NAME.length + 1)
    : null;
}

// Verify signature and expiration before
// trusting the user ID inside the cookie.
function getSessionUserId(req) {
  if (!isUserAuthConfigured()) {
    return null;
  }

  const token = readUserCookie(req);

  if (!token || token.length > 200) {
    return null;
  }

  const match = token.match(
    /^([1-9]\d{0,9})\.(\d{10})\.([0-9a-f]{32})\.([0-9a-f]{64})$/
  );

  if (!match) {
    return null;
  }

  const [, idText, expires, nonce, signature] = match;

  const id = Number(idText);

  if (
    !Number.isSafeInteger(id) ||
    id < 1 ||
    id > 4294967295
  ) {
    return null;
  }

  if (
    Number(expires) <=
    Math.floor(Date.now() / 1000)
  ) {
    return null;
  }

  const payload = `${idText}.${expires}.${nonce}`;

  const expected = Buffer.from(
    signPayload(payload),
    'hex'
  );

  const actual = Buffer.from(
    signature,
    'hex'
  );

  if (!crypto.timingSafeEqual(actual, expected)) {
    return null;
  }

  return id;
}

// Confirm that the account still exists.
// A valid cookie alone is not sufficient.
async function getSessionUser(req) {
  const userId = getSessionUserId(req);

  if (userId === null) {
    return null;
  }

  return getUserById(userId);
}

// Middleware for protected personal-library routes.
async function requireUser(req, res, next) {
  if (!isUserAuthConfigured()) {
    return res.status(503).json({
      error: 'User authentication is not configured.'
    });
  }

  try {
    const user = await getSessionUser(req);

    if (!user) {
      return res.status(401).json({
        error: 'User login required.'
      });
    }

    // Other routes can safely use req.user.id
    // to check ownership of personal libraries.
    req.user = user;

    next();
  } catch (error) {
    console.error(
      'User session verification failed:',
      error.message
    );

    return res.status(503).json({
      error: 'Unable to verify the user session.'
    });
  }
}

// Log out by clearing the regular-user cookie.
function makeUserLogoutCookie() {
  return (
    `${COOKIE_NAME}=; ` +
    'Path=/; HttpOnly; SameSite=Strict; ' +
    'Max-Age=0' +
    cookieSecurity()
  );
}

module.exports = {
  isUserAuthConfigured,
  makeUserLoginCookie,
  makeUserLogoutCookie,
  getSessionUserId,
  getSessionUser,
  requireUser
};
