
const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const mysql = require('mysql2/promise');
const app = require('../server');

const {
  hashPassword,
  verifyPassword
} = require('../services/userAccountService');

const {
  makeUserLoginCookie,
  getSessionUserId
} = require('../middleware/userAuth');

// Temporary credentials for automated testing only.
const TEST_SECRET = 'shelfspace-test-user-secret-'.repeat(3);
const TEST_PASSWORD = 'correct-horse-123456789';

function configureTestEnvironment(t, configured = true) {
  const names = [
    'USER_SESSION_SECRET',
    'DATABASE_URL',
    'ADMIN_PASSWORD',
    'ADMIN_SESSION_SECRET'
  ];

  const previous = Object.fromEntries(
    names.map(name => [name, process.env[name]])
  );

  if (configured) {
    process.env.USER_SESSION_SECRET = TEST_SECRET;
  } else {
    delete process.env.USER_SESSION_SECRET;
  }

  process.env.DATABASE_URL =
    'mysql://test:test@localhost/test';
  process.env.ADMIN_PASSWORD = 'temporary-admin-password-123';
  process.env.ADMIN_SESSION_SECRET =
    'admin-test-secret-'.repeat(4);

  t.after(() => {
    for (const [name, value] of Object.entries(previous)) {
      if (value === undefined) {
        delete process.env[name];
      } else {
        process.env[name] = value;
      }
    }
  });
}

// Mock MySQL so the tests never change production data.
function mockUserDatabase(t) {
  const users = new Map();
  const queries = [];
  let nextId = 1;

  t.mock.method(mysql, 'createConnection', async () => ({
    execute: async (sql, values = []) => {
      queries.push({ sql, values });

      if (sql.includes('INSERT INTO users')) {
        const [username, password_hash] = values;

        if ([...users.values()].some(
          user => user.username === username
        )) {
          const error = new Error('Duplicate username');
          error.code = 'ER_DUP_ENTRY';
          throw error;
        }

        const user = {
          id: nextId++,
          username,
          password_hash
        };

        users.set(user.id, user);

        return [{
          insertId: user.id,
          affectedRows: 1
        }];
      }

      if (sql.includes(
        'SELECT id, username, password_hash'
      )) {
        return [[...users.values()].filter(
          user => user.username === values[0]
        )];
      }

      if (
        sql.includes('SELECT id, username') &&
        sql.includes('WHERE id = ?')
      ) {
        const user = users.get(values[0]);

        return [
          user
            ? [{
                id: user.id,
                username: user.username
              }]
            : []
        ];
      }

      throw new Error(`Unexpected SQL in test: ${sql}`);
    },

    end: async () => {}
  }));

  return { users, queries };
}

// Launch an isolated temporary Express server.
async function withServer(callback) {
  const server = await new Promise(resolve => {
    const running = app.listen(
      0,
      '127.0.0.1',
      () => resolve(running)
    );
  });

  try {
    const base =
      `http://127.0.0.1:${server.address().port}`;

    await callback(base);
  } finally {
    await new Promise((resolve, reject) => {
      server.close(error => {
        if (error) reject(error);
        else resolve();
      });
    });
  }
}

// Send API requests without a browser.
async function send(base, route, options = {}) {
  const {
    method = 'GET',
    body,
    cookie,
    origin
  } = options;

  const headers = {};

  if (body !== undefined) {
    headers['Content-Type'] = 'application/json';
  }

  if (cookie) {
    headers.Cookie = cookie;
  }

  if (origin) {
    headers.Origin = origin;
  }

  const response = await fetch(base + route, {
    method,
    headers,
    body: body === undefined
      ? undefined
      : JSON.stringify(body)
  });

  return {
    status: response.status,
    data: await response.json(),
    cookie: response.headers.get('set-cookie')
  };
}

// Verify password hashing and comparison.
test('Passwords are salted and verified securely', async () => {
  const first = await hashPassword(TEST_PASSWORD);
  const second = await hashPassword(TEST_PASSWORD);

  assert.notEqual(first, second);
  assert.ok(!first.includes(TEST_PASSWORD));

  assert.equal(
    await verifyPassword(TEST_PASSWORD, first),
    true
  );

  assert.equal(
    await verifyPassword('not-the-password', first),
    false
  );

  assert.equal(
    await verifyPassword(TEST_PASSWORD, 'bad-hash'),
    false
  );
});

// Detect forged and expired login cookies.
test('Signed user session rejects tampering and expiration', t => {
  configureTestEnvironment(t);

  const cookie =
    makeUserLoginCookie(42).split(';')[0];

  const request = value => ({
    headers: { cookie: value }
  });

  assert.equal(getSessionUserId(request(cookie)), 42);

  const tampered =
    cookie.slice(0, -1) +
    (cookie.endsWith('a') ? 'b' : 'a');

  assert.equal(
    getSessionUserId(request(tampered)),
    null
  );

  const expiredAt =
    Math.floor(Date.now() / 1000) - 60;

  const payload =
    `42.${expiredAt}.${'a'.repeat(32)}`;

  const signature = crypto
    .createHmac('sha256', TEST_SECRET)
    .update(payload)
    .digest('hex');

  const expired =
    `shelfspace_user=${payload}.${signature}`;

  assert.equal(
    getSessionUserId(request(expired)),
    null
  );
});

// Test the full registration and login workflow.
test('Registration and login work with per-user sessions', async t => {
  configureTestEnvironment(t);
  const database = mockUserDatabase(t);

  await withServer(async base => {
    const initial = await send(
      base,
      '/api/users/status'
    );

    assert.equal(initial.status, 200);
    assert.equal(initial.data.configured, true);
    assert.equal(initial.data.authenticated, false);

    // Visitors cannot access protected user information.
    const anonymous = await send(
      base,
      '/api/users/me'
    );

    assert.equal(anonymous.status, 401);

    // Invalid usernames are rejected.
    const invalid = await send(
      base,
      '/api/users/register',
      {
        method: 'POST',
        body: {
          username: 'x',
          password: TEST_PASSWORD
        }
      }
    );

    assert.equal(invalid.status, 400);

    // A valid user can register.
    const created = await send(
      base,
      '/api/users/register',
      {
        method: 'POST',
        body: {
          username: ' reader1 ',
          password: TEST_PASSWORD
        }
      }
    );

    assert.equal(created.status, 201);

    assert.deepEqual(created.data.user, {
      id: 1,
      username: 'reader1'
    });

    // Registration should not automatically log in.
    assert.equal(created.cookie, null);

    // Verify the password is hashed in the database.
    const stored = database.users.get(1);

    assert.ok(
      stored.password_hash.startsWith('scrypt$')
    );

    assert.notEqual(
      stored.password_hash,
      TEST_PASSWORD
    );

    // Duplicate usernames are rejected.
    const duplicate = await send(
      base,
      '/api/users/register',
      {
        method: 'POST',
        body: {
          username: 'reader1',
          password: TEST_PASSWORD
        }
      }
    );

    assert.equal(duplicate.status, 409);

    // An incorrect password must fail.
    const wrongPassword = await send(
      base,
      '/api/users/login',
      {
        method: 'POST',
        body: {
          username: 'reader1',
          password: 'wrong-password'
        }
      }
    );

    assert.equal(wrongPassword.status, 401);

    // Valid credentials establish a session.
    const loggedIn = await send(
      base,
      '/api/users/login',
      {
        method: 'POST',
        body: {
          username: 'reader1',
          password: TEST_PASSWORD
        }
      }
    );

    assert.equal(loggedIn.status, 200);
    assert.equal(
      loggedIn.data.user.username,
      'reader1'
    );

    assert.ok(
      loggedIn.cookie.includes('HttpOnly')
    );

    const cookie =
      loggedIn.cookie.split(';')[0];

    assert.ok(
      cookie.startsWith('shelfspace_user=')
    );

    // The registered user can access their own account.
    const profile = await send(
      base,
      '/api/users/me',
      { cookie }
    );

    assert.equal(profile.status, 200);

    assert.deepEqual(profile.data.user, {
      id: 1,
      username: 'reader1'
    });

    const authenticatedStatus = await send(
      base,
      '/api/users/status',
      { cookie }
    );

    assert.equal(
      authenticatedStatus.data.authenticated,
      true
    );

    // Registered users cannot perform administrator CRUD.
    const adminOnly = await send(
      base,
      '/api/media',
      {
        method: 'POST',
        cookie,
        body: {}
      }
    );

    assert.equal(adminOnly.status, 401);

    // Logout clears the browser's session cookie.
    const signedOut = await send(
      base,
      '/api/users/logout',
      {
        method: 'POST',
        cookie
      }
    );

    assert.equal(signedOut.status, 200);

    assert.ok(
      signedOut.cookie.includes('Max-Age=0')
    );

    const clearedCookie =
      signedOut.cookie.split(';')[0];

    const afterLogout = await send(
      base,
      '/api/users/me',
      { cookie: clearedCookie }
    );

    assert.equal(afterLogout.status, 401);

    // Deleted users cannot reuse their old signed cookies.
    database.users.delete(1);

    const deletedUser = await send(
      base,
      '/api/users/me',
      { cookie }
    );

    assert.equal(deletedUser.status, 401);

    // Verify registration used SQL parameters.
    assert.ok(database.queries.some(query =>
      query.sql.includes('INSERT INTO users') &&
      query.values[0] === 'reader1'
    ));
  });
});

// Reject registration requests from other websites.
test('Cross-origin registration is rejected', async t => {
  configureTestEnvironment(t);

  await withServer(async base => {
    const response = await send(
      base,
      '/api/users/register',
      {
        method: 'POST',
        origin: 'https://other-website.example',
        body: {
          username: 'another1',
          password: TEST_PASSWORD
        }
      }
    );

    assert.equal(response.status, 403);
  });
});

// Fail safely if session authentication is not configured.
test('User routes fail safely without a session secret', async t => {
  configureTestEnvironment(t, false);

  await withServer(async base => {
    const status = await send(
      base,
      '/api/users/status'
    );

    assert.equal(status.status, 200);
    assert.equal(status.data.configured, false);
    assert.equal(status.data.authenticated, false);

    const profile = await send(
      base,
      '/api/users/me'
    );

    assert.equal(profile.status, 503);

    const register = await send(
      base,
      '/api/users/register',
      {
        method: 'POST',
        body: {
          username: 'another1',
          password: TEST_PASSWORD
        }
      }
    );

    assert.equal(register.status, 503);
  });
});
