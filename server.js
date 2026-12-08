
require('dotenv').config();

const path = require('node:path');
const express = require('express');

const { checkDatabase } = require('./database');
const { getMedia } = require('./services/mediaService');

const {
  createMedia,
  updateMedia,
  deleteMedia
} = require('./services/mediaManagementService');

const {
  exportMediaCsv
} = require('./services/mediaExportService');

const {
  isAuthConfigured,
  verifyPassword,
  makeLoginCookie,
  makeLogoutCookie,
  hasAdminSession,
  requireAdmin
} = require('./middleware/adminAuth');

const {
  registerUser,
  authenticateUser
} = require('./services/userAccountService');

const {
  isUserAuthConfigured,
  makeUserLoginCookie,
  makeUserLogoutCookie,
  getSessionUser,
  requireUser
} = require('./middleware/userAuth');

const app = express();

app.use(express.json({ limit: '16kb' }));
app.use(express.static(path.join(__dirname, 'public')));

// Reject requests sent from other websites.
function requireSameOrigin(req, res, next) {
  const origin = req.get('origin');
  const fetchSite = req.get('sec-fetch-site');

  if (fetchSite === 'cross-site') {
    return res.status(403).json({
      error: 'Cross-site requests are not allowed.'
    });
  }

  if (origin) {
    try {
      if (new URL(origin).host !== req.get('host')) {
        return res.status(403).json({
          error: 'Request origin is not allowed.'
        });
      }
    } catch {
      return res.status(403).json({
        error: 'Invalid request origin.'
      });
    }
  }

  next();
}

// Existing administrator login protection.
const loginAttempts = new Map();
const MAX_ATTEMPTS = 5;
const WINDOW_MS = 15 * 60 * 1000;

function loginLimited(req) {
  const key = req.socket.remoteAddress || 'unknown';
  const current = loginAttempts.get(key);

  if (!current || Date.now() > current.until) {
    loginAttempts.set(key, {
      count: 0,
      until: Date.now() + WINDOW_MS
    });
    return false;
  }

  return current.count >= MAX_ATTEMPTS;
}

function recordFailedLogin(req) {
  const key = req.socket.remoteAddress || 'unknown';
  const current = loginAttempts.get(key);

  if (current) {
    current.count++;
  }
}

function clearLoginAttempts(req) {
  const key = req.socket.remoteAddress || 'unknown';
  loginAttempts.delete(key);
}

// Separate limits for ordinary-user login and registration.
const userLoginAttempts = new Map();
const registrationAttempts = new Map();
const REGISTRATION_WINDOW_MS = 60 * 60 * 1000;
const MAX_REGISTRATIONS = 10;

function isRateLimited(map, req, maximum, windowMs) {
  const key = req.socket.remoteAddress || 'unknown';
  const now = Date.now();
  const record = map.get(key);

  if (!record || now >= record.until) {
    map.set(key, {
      count: 0,
      until: now + windowMs
    });
    return false;
  }

  return record.count >= maximum;
}

function recordAttempt(map, req) {
  const key = req.socket.remoteAddress || 'unknown';
  const record = map.get(key);

  if (record) {
    record.count++;
  }
}

function clearAttempts(map, req) {
  const key = req.socket.remoteAddress || 'unknown';
  map.delete(key);
}

// Handle administrator media errors.
function handleMediaError(error, res) {
  if (error.status === 400 || error.status === 404) {
    return res.status(error.status).json({
      error: error.message
    });
  }

  console.error('Media operation failed:', error.message);

  return res.status(503).json({
    error: 'Unable to complete the media operation.'
  });
}

// Handle account validation and database errors.
function handleUserError(error, res) {
  if ([400, 401, 404, 409, 429].includes(error.status)) {
    return res.status(error.status).json({
      error: error.message
    });
  }

  console.error('User account operation failed:', error.message);

  return res.status(503).json({
    error: 'Unable to complete the account operation.'
  });
}

// Website health check.
app.get('/health', (_req, res) => {
  res.json({
    status: 'ok',
    application: 'ShelfSpace'
  });
});

// Database health check.
app.get('/health/db', async (_req, res) => {
  try {
    await checkDatabase();

    res.json({
      database: 'connected',
      query: 'SELECT 1'
    });
  } catch (error) {
    console.error(
      'Database health check failed:',
      error.message
    );

    res.status(503).json({
      database: 'unavailable'
    });
  }
});

// Public shared media catalog.
app.get('/api/media', async (req, res) => {
  try {
    const media = await getMedia({
      search: req.query.search,
      category: req.query.category,
      status: req.query.status,
      sort: req.query.sort,
      order: req.query.order
    });

    res.json(media);
  } catch (error) {
    console.error(
      'Failed to retrieve media:',
      error.message
    );

    res.status(503).json({
      error: 'Unable to retrieve media records.'
    });
  }
});

// ======================================================
// REGISTERED USER ACCOUNTS
// Separate from administrator authentication.
// ======================================================

// Return registered-user session status.
app.get('/api/users/status', async (req, res) => {
  res.setHeader('Cache-Control', 'no-store');

  if (!isUserAuthConfigured()) {
    return res.json({
      configured: false,
      authenticated: false
    });
  }

  try {
    const user = await getSessionUser(req);

    return res.json({
      configured: true,
      authenticated: Boolean(user),
      user: user
        ? {
            id: user.id,
            username: user.username
          }
        : null
    });
  } catch (error) {
    console.error(
      'User status lookup failed:',
      error.message
    );

    return res.status(503).json({
      error: 'Unable to check the user session.'
    });
  }
});

// Register a regular user account.
// Registration does not automatically log in.
app.post(
  '/api/users/register',
  requireSameOrigin,
  async (req, res) => {
    res.setHeader('Cache-Control', 'no-store');

    if (!isUserAuthConfigured()) {
      return res.status(503).json({
        error: 'User registration is not configured.'
      });
    }

    if (isRateLimited(
      registrationAttempts,
      req,
      MAX_REGISTRATIONS,
      REGISTRATION_WINDOW_MS
    )) {
      return res.status(429).json({
        error: 'Too many registration attempts. Try later.'
      });
    }

    recordAttempt(registrationAttempts, req);

    try {
      const user = await registerUser(req.body);

      return res.status(201).json({
        user,
        message: 'Account registered. Please log in.'
      });
    } catch (error) {
      return handleUserError(error, res);
    }
  }
);

// Authenticate an ordinary registered user.
app.post(
  '/api/users/login',
  requireSameOrigin,
  async (req, res) => {
    res.setHeader('Cache-Control', 'no-store');

    if (!isUserAuthConfigured()) {
      return res.status(503).json({
        error: 'User login is not configured.'
      });
    }

    if (isRateLimited(
      userLoginAttempts,
      req,
      MAX_ATTEMPTS,
      WINDOW_MS
    )) {
      return res.status(429).json({
        error: 'Too many login attempts. Try later.'
      });
    }

    try {
      const user = await authenticateUser(
        req.body?.username,
        req.body?.password
      );

      if (!user) {
        recordAttempt(userLoginAttempts, req);

        return res.status(401).json({
          error: 'Incorrect username or password.'
        });
      }

      clearAttempts(userLoginAttempts, req);

      res.setHeader(
        'Set-Cookie',
        makeUserLoginCookie(user.id)
      );

      return res.json({
        authenticated: true,
        user: {
          id: user.id,
          username: user.username
        },
        message: 'User login successful.'
      });
    } catch (error) {
      return handleUserError(error, res);
    }
  }
);

// Log out without affecting the administrator session.
app.post(
  '/api/users/logout',
  requireSameOrigin,
  (_req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader(
      'Set-Cookie',
      makeUserLogoutCookie()
    );

    res.json({
      authenticated: false,
      message: 'User logged out.'
    });
  }
);

// Check that the user's signed session is valid.
app.get(
  '/api/users/me',
  requireUser,
  (req, res) => {
    res.setHeader('Cache-Control', 'no-store');

    res.json({
      authenticated: true,
      user: {
        id: req.user.id,
        username: req.user.username
      }
    });
  }
);

// ======================================================
// EXISTING ADMINISTRATOR ROUTES
// ======================================================

// Administrator authentication status.
app.get('/api/admin/status', (req, res) => {
  res.json({
    configured: isAuthConfigured(),
    authenticated: hasAdminSession(req)
  });
});

// Administrator login.
app.post(
  '/api/admin/login',
  requireSameOrigin,
  (req, res) => {
    if (!isAuthConfigured()) {
      return res.status(503).json({
        error: 'Administrator login is not configured.'
      });
    }

    if (loginLimited(req)) {
      return res.status(429).json({
        error: 'Too many login attempts. Try later.'
      });
    }

    const password = req.body?.password;

    if (!verifyPassword(password)) {
      recordFailedLogin(req);

      return res.status(401).json({
        error: 'Incorrect administrator password.'
      });
    }

    clearLoginAttempts(req);

    res.setHeader(
      'Set-Cookie',
      makeLoginCookie()
    );

    res.json({
      authenticated: true,
      message: 'Administrator login successful.'
    });
  }
);

// Administrator logout.
app.post(
  '/api/admin/logout',
  requireSameOrigin,
  (_req, res) => {
    res.setHeader(
      'Set-Cookie',
      makeLogoutCookie()
    );

    res.json({
      authenticated: false,
      message: 'Administrator logged out.'
    });
  }
);

// Verify administrator session.
app.get(
  '/api/admin/check',
  requireAdmin,
  (_req, res) => {
    res.json({
      authorized: true,
      message: 'Administrator access confirmed.'
    });
  }
);

// Administrator CSV export.
app.get(
  '/api/admin/media/export.csv',
  requireAdmin,
  async (_req, res) => {
    try {
      const csv = await exportMediaCsv();

      res.setHeader(
        'Content-Type',
        'text/csv; charset=utf-8'
      );

      res.setHeader(
        'Content-Disposition',
        'attachment; filename="shelfspace-media.csv"'
      );

      res.setHeader('Cache-Control', 'no-store');
      res.setHeader(
        'X-Content-Type-Options',
        'nosniff'
      );

      res.status(200).send('\uFEFF' + csv);
    } catch (error) {
      console.error(
        'Failed to export media:',
        error.message
      );

      res.status(503).json({
        error: 'Unable to export media records.'
      });
    }
  }
);

// ADD media. Administrator only.
app.post(
  '/api/media',
  requireAdmin,
  requireSameOrigin,
  async (req, res) => {
    try {
      const result = await createMedia(req.body);

      res.status(201).json(result);
    } catch (error) {
      handleMediaError(error, res);
    }
  }
);

// EDIT media. Administrator only.
app.put(
  '/api/media/:id',
  requireAdmin,
  requireSameOrigin,
  async (req, res) => {
    try {
      const result = await updateMedia(
        req.params.id,
        req.body
      );

      res.json(result);
    } catch (error) {
      handleMediaError(error, res);
    }
  }
);

// DELETE media. Administrator only.
app.delete(
  '/api/media/:id',
  requireAdmin,
  requireSameOrigin,
  async (req, res) => {
    try {
      const result = await deleteMedia(
        req.params.id
      );

      res.json(result);
    } catch (error) {
      handleMediaError(error, res);
    }
  }
);

// Start ShelfSpace.
if (require.main === module) {
  const port = Number(process.env.PORT) || 3000;

  app.listen(port, '0.0.0.0', () => {
    console.log(
      `ShelfSpace listening on port ${port}`
    );
  });
}

module.exports = app;
