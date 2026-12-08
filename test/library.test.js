
const test = require('node:test');
const assert = require('node:assert/strict');
const mysql = require('mysql2/promise');
const app = require('../server');

const libraryService = require('../services/libraryService');
const { makeUserLoginCookie } = require('../middleware/userAuth');

function testEnvironment(t) {
  const saved = {
    DATABASE_URL: process.env.DATABASE_URL,
    USER_SESSION_SECRET: process.env.USER_SESSION_SECRET
  };

  // MySQL connections are mocked below.
  process.env.DATABASE_URL = 'mysql://test:test@localhost/test';
  process.env.USER_SESSION_SECRET = 'library-tests-secret-'.repeat(4);

  t.after(() => {
    for (const [key, value] of Object.entries(saved)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  });
}

function mockDatabase(t) {
  const users = new Map([
    [1, { id: 1, username: 'alex' }],
    [2, { id: 2, username: 'sam' }]
  ]);

  const media = new Map([
    [5, {
      id: 5,
      title: 'Helldivers 2',
      category: 'Games',
      creator: 'Arrowhead',
      release_year: 2024,
      platform: 'PC'
    }],
    [6, {
      id: 6,
      title: 'Dune',
      category: 'Books',
      creator: 'Frank Herbert',
      release_year: 1965,
      platform: null
    }]
  ]);

  const libraries = new Map();
  const items = new Map();
  const queries = [];

  let nextLibraryId = 1;
  let nextItemId = 1;

  function itemRow(item) {
    const m = media.get(item.media_id);

    return {
      library_item_id: item.id,
      media_id: item.media_id,
      title: m.title,
      category: m.category,
      creator: m.creator,
      release_year: m.release_year,
      platform: m.platform,
      progress_status: item.progress_status
    };
  }

  function publicLibraries() {
    return [...libraries.values()].filter(
      library => library.is_public === 1
    );
  }

  t.mock.method(mysql, 'createConnection', async () => ({
    execute: async (sql, values = []) => {
      const q = sql.replace(/\s+/g, ' ').trim();

      queries.push({
        sql: q,
        values: [...values]
      });

      // Registered-user session lookup.
      if (q.startsWith('SELECT id, username FROM users')) {
        const user = users.get(values[0]);
        return [user ? [user] : []];
      }

      // Create a named library.
      if (q.startsWith('INSERT INTO libraries')) {
        const [userId, name, isPublic] = values;

        if ([...libraries.values()].some(
          l => l.user_id === userId && l.name === name
        )) {
          const error = new Error('Duplicate library');
          error.code = 'ER_DUP_ENTRY';
          throw error;
        }

        const id = nextLibraryId++;

        libraries.set(id, {
          id,
          user_id: userId,
          name,
          is_public: isPublic
        });

        return [{ insertId: id, affectedRows: 1 }];
      }

      // List libraries belonging to a user.
      if (q.startsWith(
        'SELECT l.id, l.name, l.is_public, COUNT(li.id)'
      )) {
        const rows = [...libraries.values()]
          .filter(l => l.user_id === values[0])
          .map(l => ({
            ...l,
            item_count: [...items.values()].filter(
              i => i.library_id === l.id
            ).length
          }));

        return [rows];
      }

      // Verify library ownership.
      if (q.startsWith(
        'SELECT id, name, is_public FROM libraries'
      )) {
        const library = libraries.get(values[0]);

        return [
          library && library.user_id === values[1]
            ? [library]
            : []
        ];
      }

      // Rename or change visibility.
      if (q.startsWith('UPDATE libraries SET')) {
        const [name, isPublic, id, userId] = values;
        const library = libraries.get(id);

        if (!library || library.user_id !== userId) {
          return [{ affectedRows: 0 }];
        }

        library.name = name;
        library.is_public = isPublic;

        return [{ affectedRows: 1 }];
      }

      // Delete an owned library.
      if (q.startsWith('DELETE FROM libraries')) {
        const [id, userId] = values;
        const library = libraries.get(id);

        if (!library || library.user_id !== userId) {
          return [{ affectedRows: 0 }];
        }

        libraries.delete(id);

        for (const item of items.values()) {
          if (item.library_id === id) {
            items.delete(item.id);
          }
        }

        return [{ affectedRows: 1 }];
      }

      // Add catalog media to a library.
      if (q.startsWith('INSERT INTO library_items')) {
        const [status, mediaId, libraryId, userId] = values;
        const library = libraries.get(libraryId);

        if (
          !library ||
          library.user_id !== userId ||
          !media.has(mediaId)
        ) {
          return [{ affectedRows: 0 }];
        }

        if ([...items.values()].some(
          i => i.library_id === libraryId &&
               i.media_id === mediaId
        )) {
          const error = new Error('Duplicate item');
          error.code = 'ER_DUP_ENTRY';
          throw error;
        }

        const id = nextItemId++;

        items.set(id, {
          id,
          library_id: libraryId,
          media_id: mediaId,
          progress_status: status
        });

        return [{ insertId: id, affectedRows: 1 }];
      }

      // Locate an owned library entry.
      if (q.startsWith(
        'SELECT li.id FROM library_items AS li'
      )) {
        const [userId, libraryId, mediaId] = values;
        const library = libraries.get(libraryId);

        const item = [...items.values()].find(
          i => i.library_id === libraryId &&
               i.media_id === mediaId
        );

        return [
          library &&
          library.user_id === userId &&
          item
            ? [{ id: item.id }]
            : []
        ];
      }

      // Update the specific library entry's progress.
      if (q.startsWith('UPDATE library_items SET')) {
        const [status, itemId] = values;
        const item = items.get(itemId);

        if (!item) {
          return [{ affectedRows: 0 }];
        }

        item.progress_status = status;

        return [{ affectedRows: 1 }];
      }

      // Remove an item from an owned library.
      if (q.startsWith('DELETE li FROM library_items')) {
        const [userId, libraryId, mediaId] = values;
        const library = libraries.get(libraryId);

        const item = [...items.values()].find(
          i => i.library_id === libraryId &&
               i.media_id === mediaId
        );

        if (
          !library ||
          library.user_id !== userId ||
          !item
        ) {
          return [{ affectedRows: 0 }];
        }

        items.delete(item.id);
        return [{ affectedRows: 1 }];
      }

      // Read media in a particular library.
      if (q.startsWith(
        'SELECT li.id AS library_item_id'
      )) {
        const libraryId = values[0];

        return [
          [...items.values()]
            .filter(i => i.library_id === libraryId)
            .map(itemRow)
        ];
      }

      // List public libraries.
      if (q.startsWith(
        'SELECT l.id, l.name, l.is_public, u.username, COUNT(li.id)'
      )) {
        assert.match(q, /l\.is_public = 1/);

        return [
          publicLibraries().map(l => ({
            ...l,
            username: users.get(l.user_id).username,
            item_count: [...items.values()].filter(
              i => i.library_id === l.id
            ).length
          }))
        ];
      }

      // View one public library.
      if (q.startsWith(
        'SELECT l.id, l.name, l.is_public, u.username FROM libraries AS l'
      )) {
        assert.match(q, /l\.is_public = 1/);

        const library = libraries.get(values[0]);

        if (!library || !library.is_public) {
          return [[]];
        }

        return [[{
          ...library,
          username: users.get(library.user_id).username
        }]];
      }

      // Browse public library media.
      if (q.startsWith('SELECT l.id AS library_id')) {
        assert.match(q, /l\.is_public = 1/);

        return [
          [...items.values()]
            .filter(
              i => libraries.get(i.library_id)?.is_public === 1
            )
            .map(i => ({
              library_id: i.library_id,
              library_name: libraries.get(i.library_id).name,
              username: users.get(
                libraries.get(i.library_id).user_id
              ).username,
              ...itemRow(i)
            }))
        ];
      }

      throw new Error(`Unexpected SQL in mock: ${q}`);
    },

    end: async () => {}
  }));

  return { libraries, items, media, queries };
}

async function withServer(callback) {
  const server = await new Promise(resolve => {
    const running = app.listen(
      0,
      '127.0.0.1',
      () => resolve(running)
    );
  });

  try {
    await callback(
      `http://127.0.0.1:${server.address().port}`
    );
  } finally {
    await new Promise((resolve, reject) => {
      server.close(
        error => error ? reject(error) : resolve()
      );
    });
  }
}

async function request(
  base,
  route,
  { method = 'GET', cookie, body, origin } = {}
) {
  const headers = {};

  if (cookie) headers.Cookie = cookie;
  if (origin) headers.Origin = origin;

  if (body !== undefined) {
    headers['Content-Type'] = 'application/json';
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
    data: await response.json()
  };
}

// Test multiple libraries and default privacy.
test('Users create multiple libraries, private by default', async t => {
  testEnvironment(t);
  const db = mockDatabase(t);

  const games = await libraryService.createLibrary(
    1,
    { name: ' My Games ' }
  );

  const favorites = await libraryService.createLibrary(
    1,
    { name: 'Favorites', is_public: true }
  );

  assert.equal(games.name, 'My Games');
  assert.equal(games.is_public, false);
  assert.equal(favorites.is_public, true);

  assert.equal(
    (await libraryService.listMyLibraries(1)).length,
    2
  );

  assert.equal(
    (await libraryService.listMyLibraries(2)).length,
    0
  );

  assert.deepEqual(
    db.queries.find(
      q => q.sql.startsWith('INSERT INTO libraries')
    ).values,
    [1, 'My Games', 0]
  );

  await assert.rejects(
    libraryService.createLibrary(
      1,
      { name: 'My Games' }
    ),
    { status: 409 }
  );
});

// Test GitHub Issue #5 directly.
test('The same media keeps separate progress in different libraries', async t => {
  testEnvironment(t);
  const db = mockDatabase(t);

  const first = await libraryService.createLibrary(
    1,
    { name: 'Games' }
  );

  const second = await libraryService.createLibrary(
    1,
    { name: 'Favorites' }
  );

  await libraryService.addLibraryItem(
    1,
    first.id,
    { media_id: 5, progress_status: 'Planned' }
  );

  await libraryService.addLibraryItem(
    1,
    second.id,
    { media_id: 5, progress_status: 'In Progress' }
  );

  await libraryService.updateLibraryItemStatus(
    1,
    first.id,
    5,
    { progress_status: 'Completed' }
  );

  const a = await libraryService.getMyLibrary(
    1,
    first.id
  );

  const b = await libraryService.getMyLibrary(
    1,
    second.id
  );

  assert.equal(
    a.items[0].progress_status,
    'Completed'
  );

  assert.equal(
    b.items[0].progress_status,
    'In Progress'
  );

  assert.equal(
    a.items[0].media_id,
    b.items[0].media_id
  );

  assert.ok(
    db.queries.some(
      q => q.sql.startsWith('UPDATE library_items SET')
    )
  );

  assert.ok(
    !db.queries.some(
      q => /UPDATE media_items SET/.test(q.sql)
    )
  );

  assert.equal(
    db.media.get(5).progress_status,
    undefined
  );
});

// Test protection against another registered user.
test('A different account cannot access or modify an owned library', async t => {
  testEnvironment(t);
  const db = mockDatabase(t);

  const library = await libraryService.createLibrary(
    1,
    { name: 'Private Games' }
  );

  await libraryService.addLibraryItem(
    1,
    library.id,
    { media_id: 5 }
  );

  await assert.rejects(
    libraryService.getMyLibrary(2, library.id),
    { status: 404 }
  );

  await assert.rejects(
    libraryService.updateLibrary(
      2,
      library.id,
      { name: 'Stolen' }
    ),
    { status: 404 }
  );

  await assert.rejects(
    libraryService.deleteLibrary(2, library.id),
    { status: 404 }
  );

  await assert.rejects(
    libraryService.addLibraryItem(
      2,
      library.id,
      { media_id: 6 }
    ),
    { status: 404 }
  );

  await assert.rejects(
    libraryService.updateLibraryItemStatus(
      2,
      library.id,
      5,
      { progress_status: 'Completed' }
    ),
    { status: 404 }
  );

  await assert.rejects(
    libraryService.removeLibraryItem(
      2,
      library.id,
      5
    ),
    { status: 404 }
  );

  assert.equal(
    db.libraries.get(library.id).name,
    'Private Games'
  );

  assert.equal(
    [...db.items.values()][0].progress_status,
    'Planned'
  );
});

// Test public visibility, search filters, and sorting SQL.
test('Public browsing hides private libraries and uses safe filters', async t => {
  testEnvironment(t);
  const db = mockDatabase(t);

  const visible = await libraryService.createLibrary(
    1,
    { name: 'Public Games', is_public: true }
  );

  const hidden = await libraryService.createLibrary(
    1,
    { name: 'Private Games' }
  );

  await libraryService.addLibraryItem(
    1,
    visible.id,
    { media_id: 5, progress_status: 'Completed' }
  );

  await libraryService.addLibraryItem(
    1,
    hidden.id,
    { media_id: 6 }
  );

  const list = await libraryService.listPublicLibraries();

  assert.deepEqual(
    list.map(l => l.name),
    ['Public Games']
  );

  await assert.rejects(
    libraryService.getPublicLibrary(hidden.id),
    { status: 404 }
  );

  const detail = await libraryService.getPublicLibrary(
    visible.id
  );

  assert.equal(
    detail.items[0].title,
    'Helldivers 2'
  );

  await libraryService.browsePublicLibraryItems({
    search: 'Helldivers',
    category: 'Games',
    status: 'Completed',
    year: '2024',
    sort: 'year',
    order: 'desc'
  });

  const browse = db.queries.find(
    q => q.sql.startsWith('SELECT l.id AS library_id')
  );

  assert.match(browse.sql, /l\.is_public = 1/);
  assert.match(browse.sql, /li\.progress_status = \?/);
  assert.match(browse.sql, /m\.release_year = \?/);
  assert.match(
    browse.sql,
    /ORDER BY m\.release_year DESC/
  );

  assert.deepEqual(
    browse.values,
    [
      '%Helldivers%',
      '%Helldivers%',
      'Games',
      'Completed',
      2024
    ]
  );

  await assert.rejects(
    libraryService.browsePublicLibraryItems({
      year: '2024 OR 1=1'
    }),
    { status: 400 }
  );
});

// Test actual Express routes, with a mocked database.
test('Library API denies anonymous writes and cross-site requests', async t => {
  testEnvironment(t);
  mockDatabase(t);

  const owned = await libraryService.createLibrary(
    1,
    { name: 'Mine' }
  );

  const privateLibrary = await libraryService.createLibrary(
    2,
    { name: 'Secret' }
  );

  const cookie = makeUserLoginCookie(1).split(';')[0];

  await withServer(async base => {
    const anonymous = await request(
      base,
      '/api/libraries'
    );

    assert.equal(anonymous.status, 401);

    const own = await request(
      base,
      '/api/libraries',
      { cookie }
    );

    assert.equal(own.status, 200);

    assert.deepEqual(
      own.data.map(l => l.id),
      [owned.id]
    );

    const other = await request(
      base,
      `/api/libraries/${privateLibrary.id}`,
      { cookie }
    );

    assert.equal(other.status, 404);

    const publicPrivate = await request(
      base,
      `/api/public/libraries/${privateLibrary.id}`
    );

    assert.equal(publicPrivate.status, 404);

    const crossSite = await request(
      base,
      '/api/libraries',
      {
        method: 'POST',
        cookie,
        origin: 'https://untrusted.example',
        body: { name: 'Unauthorized' }
      }
    );

    assert.equal(crossSite.status, 403);
  });
});
