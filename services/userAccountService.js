
require('dotenv').config();

const crypto = require('node:crypto');
const { promisify } = require('node:util');
const mysql = require('mysql2/promise');

const scrypt = promisify(crypto.scrypt);

const SCRYPT_N = 16384;
const SCRYPT_R = 8;
const SCRYPT_P = 1;
const KEY_LENGTH = 64;

// Used when a username does not exist, so failed login
// attempts still perform password verification work.
const DUMMY_HASH =
  `scrypt$${SCRYPT_N}$${SCRYPT_R}$${SCRYPT_P}$` +
  '0'.repeat(32) + '$' + '0'.repeat(128);

function appError(status, message) {
  const error = new Error(message);
  error.status = status;
  return error;
}

function validateUsername(value) {
  if (typeof value !== 'string') {
    throw appError(400, 'A username is required.');
  }

  const username = value.trim();

  if (!/^[A-Za-z0-9_-]{3,50}$/.test(username)) {
    throw appError(
      400,
      'Username must be 3 to 50 characters and contain ' +
      'only letters, numbers, underscores, or hyphens.'
    );
  }

  return username;
}

function validatePassword(value) {
  if (
    typeof value !== 'string' ||
    value.length < 12 ||
    value.length > 128
  ) {
    throw appError(
      400,
      'Password must contain 12 to 128 characters.'
    );
  }

  return value;
}

// Hash passwords using a unique random salt.
async function hashPassword(password) {
  const salt = crypto.randomBytes(16);

  const derivedKey = await scrypt(
    password,
    salt,
    KEY_LENGTH,
    {
      N: SCRYPT_N,
      r: SCRYPT_R,
      p: SCRYPT_P,
      maxmem: 32 * 1024 * 1024
    }
  );

  return [
    'scrypt',
    SCRYPT_N,
    SCRYPT_R,
    SCRYPT_P,
    salt.toString('hex'),
    derivedKey.toString('hex')
  ].join('$');
}

// Verify a password without directly comparing strings.
async function verifyPassword(password, storedHash) {
  if (
    typeof password !== 'string' ||
    typeof storedHash !== 'string' ||
    password.length > 1024
  ) {
    return false;
  }

  const parts = storedHash.split('$');

  if (
    parts.length !== 6 ||
    parts[0] !== 'scrypt' ||
    Number(parts[1]) !== SCRYPT_N ||
    Number(parts[2]) !== SCRYPT_R ||
    Number(parts[3]) !== SCRYPT_P ||
    !/^[a-f0-9]{32}$/.test(parts[4]) ||
    !/^[a-f0-9]{128}$/.test(parts[5])
  ) {
    return false;
  }

  const salt = Buffer.from(parts[4], 'hex');
  const expected = Buffer.from(parts[5], 'hex');

  const actual = await scrypt(
    password,
    salt,
    expected.length,
    {
      N: SCRYPT_N,
      r: SCRYPT_R,
      p: SCRYPT_P,
      maxmem: 32 * 1024 * 1024
    }
  );

  return crypto.timingSafeEqual(actual, expected);
}

async function connectDatabase() {
  const url =
    process.env.DATABASE_URL ||
    process.env.MYSQL_URL;

  if (!url) {
    throw new Error('MySQL connection URL is missing.');
  }

  return mysql.createConnection(url);
}

// Create an ordinary non-administrator account.
async function registerUser(input) {
  if (
    !input ||
    typeof input !== 'object' ||
    Array.isArray(input)
  ) {
    throw appError(400, 'Invalid registration information.');
  }

  const username = validateUsername(input.username);
  const password = validatePassword(input.password);
  const passwordHash = await hashPassword(password);

  const connection = await connectDatabase();

  try {
    const [result] = await connection.execute(
      `INSERT INTO users (username, password_hash)
       VALUES (?, ?)`,
      [username, passwordHash]
    );

    return {
      id: result.insertId,
      username
    };
  } catch (error) {
    if (error.code === 'ER_DUP_ENTRY') {
      throw appError(
        409,
        'That username is already registered.'
      );
    }

    throw error;
  } finally {
    await connection.end();
  }
}

// Authenticate an ordinary registered user.
async function authenticateUser(username, password) {
  if (
    typeof username !== 'string' ||
    typeof password !== 'string' ||
    password.length > 1024
  ) {
    return null;
  }

  const normalizedUsername = username.trim();

  if (!/^[A-Za-z0-9_-]{3,50}$/.test(normalizedUsername)) {
    return null;
  }

  const connection = await connectDatabase();

  let rows;

  try {
    [rows] = await connection.execute(
      `SELECT id, username, password_hash
       FROM users
       WHERE username = ?
       LIMIT 1`,
      [normalizedUsername]
    );
  } finally {
    await connection.end();
  }

  const user = rows[0] || null;

  const valid = await verifyPassword(
    password,
    user ? user.password_hash : DUMMY_HASH
  );

  if (!user || !valid) {
    return null;
  }

  return {
    id: user.id,
    username: user.username
  };
}

// Retrieve the account associated with a session.
async function getUserById(id) {
  const userId = Number(id);

  if (
    !Number.isSafeInteger(userId) ||
    userId < 1 ||
    userId > 4294967295
  ) {
    return null;
  }

  const connection = await connectDatabase();

  try {
    const [rows] = await connection.execute(
      `SELECT id, username
       FROM users
       WHERE id = ?
       LIMIT 1`,
      [userId]
    );

    return rows[0] || null;
  } finally {
    await connection.end();
  }
}

module.exports = {
  registerUser,
  authenticateUser,
  getUserById,
  hashPassword,
  verifyPassword,
  validateUsername
};
