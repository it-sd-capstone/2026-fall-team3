
const test = require('node:test');
const assert = require('node:assert/strict');
const mysql = require('mysql2/promise');

const app = require('../server');

const {
  escapeCsvValue,
  formatMediaCsv
} = require('../services/mediaExportService');

// Verify CSV special-character escaping.
test('CSV values escape commas, quotes and newlines', () => {
  assert.equal(
    escapeCsvValue('Hello, World'),
    '"Hello, World"'
  );

  assert.equal(
    escapeCsvValue('The "Best" Game'),
    '"The ""Best"" Game"'
  );

  assert.equal(
    escapeCsvValue('First line\nSecond line'),
    '"First line\nSecond line"'
  );

  assert.equal(escapeCsvValue(null), '""');
  assert.equal(escapeCsvValue(undefined), '""');
});

// Verify potentially dangerous spreadsheet formulas.
test('CSV values protect against spreadsheet formulas', () => {
  for (const value of [
    '=2+2',
    '+SUM(A1:A2)',
    '-10+5',
    '@SUM(A1:A2)',
    '  =2+2',
    '\t=2+2'
  ]) {
    const escaped = escapeCsvValue(value);

    assert.ok(
      escaped.startsWith('"\''),
      `Expected formula protection for ${JSON.stringify(value)}`
    );
  }
});

// Verify exported records use the expected columns.
test('CSV output includes headers and media records', () => {
  const records = [
    {
      id: 7,
      title: 'A "Great", Game',
      category: 'Games',
      creator: 'Test Studio',
      release_year: 2026,
      progress_status: 'Completed',
      platform: 'PC',
      rating: 9,
      notes: 'First line\nSecond line'
    }
  ];

  const csv = formatMediaCsv(records);

  assert.ok(
    csv.startsWith(
      '"ID","Title","Category","Creator",'
    )
  );

  assert.ok(
    csv.includes('"A ""Great"", Game"')
  );

  assert.ok(
    csv.includes('"First line\nSecond line"')
  );

  assert.ok(
    csv.includes('"Completed","PC","9"')
  );

  assert.ok(csv.endsWith('\r\n'));
});

// Verify an empty database still produces a valid CSV.
test('Empty media collection exports its headers', () => {
  const csv = formatMediaCsv([]);

  assert.equal(csv.trimEnd().split('\r\n').length, 1);
  assert.ok(csv.includes('"ID","Title","Category"'));
});

// Invalid input should not create a CSV.
test('CSV formatter rejects invalid records', () => {
  assert.throws(
    () => formatMediaCsv(null),
    TypeError
  );
});

// Test the protected endpoint without a real MySQL server.
test('CSV endpoint requires login and exports records', async t => {
  const previous = {
    ADMIN_PASSWORD: process.env.ADMIN_PASSWORD,
    ADMIN_SESSION_SECRET: process.env.ADMIN_SESSION_SECRET,
    DATABASE_URL: process.env.DATABASE_URL
  };

  process.env.ADMIN_PASSWORD = 'export-test-password-12345';
  process.env.ADMIN_SESSION_SECRET =
    'export-test-secret-'.repeat(4);

  process.env.DATABASE_URL =
    'mysql://test:test@localhost/test';

  t.after(() => {
    for (const [name, value] of Object.entries(previous)) {
      if (value === undefined) {
        delete process.env[name];
      } else {
        process.env[name] = value;
      }
    }
  });

  let databaseClosed = false;

  // Mock the database connection.
  t.mock.method(
    mysql,
    'createConnection',
    async () => ({
      execute: async (sql, values) => {
        assert.match(sql, /FROM media_items AS m/);
        assert.deepEqual(values, []);

        return [[{
          id: 1,
          title: 'Test Movie',
          category: 'Movies',
          creator: 'Test Studio',
          release_year: 2026,
          progress_status: 'Planned',
          platform: null,
          rating: null,
          notes: 'Test export'
        }]];
      },

      end: async () => {
        databaseClosed = true;
      }
    })
  );

  const server = await new Promise(resolve => {
    const running = app.listen(
      0,
      '127.0.0.1',
      () => resolve(running)
    );
  });

  t.after(async () => {
    await new Promise((resolve, reject) => {
      server.close(error => {
        if (error) reject(error);
        else resolve();
      });
    });
  });

  const base =
    `http://127.0.0.1:${server.address().port}`;

  const route = '/api/admin/media/export.csv';

  // Visitors must not be able to download CSV.
  const unauthorized = await fetch(base + route);

  assert.equal(unauthorized.status, 401);
  assert.equal(databaseClosed, false);

  // Log in with temporary test credentials.
  const login = await fetch(
    base + '/api/admin/login',
    {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json'
      },
      body: JSON.stringify({
        password: process.env.ADMIN_PASSWORD
      })
    }
  );

  assert.equal(login.status, 200);

  const setCookie = login.headers.get('set-cookie');

  assert.ok(setCookie);

  const cookie = setCookie.split(';')[0];

  // An authenticated administrator can export.
  const response = await fetch(base + route, {
    headers: { Cookie: cookie }
  });

  assert.equal(response.status, 200);

  assert.match(
    response.headers.get('content-type'),
    /text\/csv/
  );

  assert.match(
    response.headers.get('content-disposition'),
    /shelfspace-media\.csv/
  );

  assert.equal(
    response.headers.get('cache-control'),
    'no-store'
  );

  const bytes = Buffer.from(
    await response.arrayBuffer()
  );

  // Verify the UTF-8 BOM written by the server.
  assert.deepEqual(
    [...bytes.subarray(0, 3)],
    [0xef, 0xbb, 0xbf]
  );

  const csv = bytes.toString('utf8');

  assert.ok(csv.includes('"Test Movie"'));
  assert.ok(csv.includes('"Movies"'));
  assert.ok(csv.includes('"Test export"'));

  // Database connections must be closed.
  assert.equal(databaseClosed, true);
});
