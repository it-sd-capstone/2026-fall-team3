
require('dotenv').config();

const fs = require('node:fs');
const path = require('node:path');
const mysql = require('mysql2/promise');

const REQUIRED_COLUMNS = {
  users: ['id', 'username', 'password_hash'],
  libraries: ['id', 'user_id', 'name', 'is_public'],
  library_items: [
    'id',
    'library_id',
    'media_id',
    'progress_status'
  ]
};

// Load and validate the schema before executing SQL.
function schemaStatements() {
  const raw = fs.readFileSync(
    path.join(__dirname, 'schema.sql'),
    'utf8'
  );

  const withoutComments = raw.replace(
    /^[ \t]*--[^\r\n]*/gm,
    ''
  );

  const statements = withoutComments
    .split(';')
    .map(statement => statement.trim())
    .filter(Boolean);

  const names = statements.map(statement => {
    const match = statement.match(
      /^CREATE\s+TABLE\s+IF\s+NOT\s+EXISTS\s+([a-z_][a-z_0-9]*)\s*\(/i
    );

    return match?.[1] || null;
  });

  const expected = [
    'media_types',
    'media_items',
    'users',
    'libraries',
    'library_items'
  ];

  if (
    statements.length !== expected.length ||
    names.some((name, index) => name !== expected[index])
  ) {
    throw new Error(
      'Unexpected schema file. Migration cancelled.'
    );
  }

  return { statements, names };
}

// Count shared media without changing any records.
async function mediaCount(connection) {
  try {
    const [rows] = await connection.query(
      'SELECT COUNT(*) AS total FROM media_items'
    );

    return Number(rows[0].total);
  } catch (error) {
    if (error.code === 'ER_NO_SUCH_TABLE') {
      return null;
    }

    throw error;
  }
}

// Check that the required personal-library columns exist.
async function verifyColumns(connection) {
  const [rows] = await connection.query(
    `SELECT TABLE_NAME, COLUMN_NAME
     FROM information_schema.COLUMNS
     WHERE TABLE_SCHEMA = DATABASE()
       AND TABLE_NAME IN (
         'users',
         'libraries',
         'library_items'
       )`
  );

  const actual = new Set(
    rows.map(row =>
      `${row.TABLE_NAME}.${row.COLUMN_NAME}`
    )
  );

  for (const [table, columns] of Object.entries(
    REQUIRED_COLUMNS
  )) {
    for (const column of columns) {
      if (!actual.has(`${table}.${column}`)) {
        throw new Error(
          `Missing required column: ${table}.${column}`
        );
      }
    }
  }
}

// Preview by default. Modify the database only with --apply.
async function migrate() {
  const { statements, names } = schemaStatements();

  if (
    process.argv.length !== 2 &&
    !(
      process.argv.length === 3 &&
      process.argv[2] === '--apply'
    )
  ) {
    throw new Error(
      'Use --apply to run the migration, ' +
      'or no argument to preview.'
    );
  }

  if (!process.argv.includes('--apply')) {
    console.log('Migration preview:');

    console.log(
      names.map(name => `- ${name}`).join('\n')
    );

    console.log(
      'No changes made. Back up MySQL before using --apply.'
    );

    return;
  }

  const url =
    process.env.DATABASE_URL ||
    process.env.MYSQL_URL;

  if (!url) {
    throw new Error(
      'DATABASE_URL or MYSQL_URL is required.'
    );
  }

  const connection = await mysql.createConnection(url);

  try {
    const before = await mediaCount(connection);

    for (
      let index = 0;
      index < statements.length;
      index++
    ) {
      await connection.query(statements[index]);

      console.log(
        `Schema checked: ${names[index]}`
      );
    }

    await verifyColumns(connection);

    const after = await mediaCount(connection);

    if (before !== null && before !== after) {
      throw new Error(
        'Media count changed unexpectedly. Check the backup.'
      );
    }

    console.log(
      `Migration complete. Media records: ${after}.`
    );

    if (after < 20) {
      console.log(
        'Note: Goal 3 requires at least 20 catalog records.'
      );
    }
  } finally {
    await connection.end();
  }
}

migrate().catch(error => {
  console.error('Migration failed:', error.message);
  process.exitCode = 1;
});
