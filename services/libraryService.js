
require('dotenv').config();

const mysql = require('mysql2/promise');

const STATUSES = [
  'Planned',
  'In Progress',
  'Completed',
  'On Hold'
];

function failure(status, message) {
  const error = new Error(message);
  error.status = status;
  return error;
}

function positiveId(value, label) {
  const text = String(value);
  const id = Number(text);

  if (
    !/^\d+$/.test(text) ||
    !Number.isSafeInteger(id) ||
    id < 1 ||
    id > 4294967295
  ) {
    throw failure(400, `Invalid ${label}.`);
  }

  return id;
}

function libraryDetails(input) {
  if (
    !input ||
    typeof input !== 'object' ||
    Array.isArray(input)
  ) {
    throw failure(400, 'Invalid library information.');
  }

  if (typeof input.name !== 'string') {
    throw failure(400, 'Library name is required.');
  }

  const name = input.name.trim();

  if (!name || name.length > 120) {
    throw failure(
      400,
      'Library name must contain 1 to 120 characters.'
    );
  }

  let isPublic;

  if (
    input.is_public === true ||
    input.is_public === 1
  ) {
    isPublic = 1;
  } else if (
    input.is_public === false ||
    input.is_public === 0 ||
    input.is_public === undefined
  ) {
    isPublic = 0;
  } else {
    throw failure(
      400,
      'Library visibility must be true or false.'
    );
  }

  return { name, isPublic };
}

function statusFrom(input, useDefault = false) {
  const value = input && input.progress_status;

  const status =
    value === undefined && useDefault
      ? 'Planned'
      : value;

  if (!STATUSES.includes(status)) {
    throw failure(400, 'Invalid progress status.');
  }

  return status;
}

function queryOptions(input = {}) {
  const {
    search = '',
    category = '',
    status = '',
    year = '',
    sort = 'title',
    order = 'asc'
  } = input;

  for (const [name, value, max] of [
    ['Search', search, 200],
    ['Category', category, 50],
    ['Status', status, 30]
  ]) {
    if (
      typeof value !== 'string' ||
      value.length > max
    ) {
      throw failure(400, `${name} filter is invalid.`);
    }
  }

  const cleanSearch = search.trim();
  const cleanCategory = category.trim();
  const cleanStatus = status.trim();

  if (
    cleanStatus &&
    !STATUSES.includes(cleanStatus)
  ) {
    throw failure(
      400,
      'Invalid progress status filter.'
    );
  }

  let releaseYear = null;

  if (
    year !== '' &&
    year !== undefined &&
    year !== null
  ) {
    const value = Number(year);

    if (
      !/^\d{4}$/.test(String(year)) ||
      !Number.isInteger(value) ||
      value < 1800 ||
      value > 2100
    ) {
      throw failure(
        400,
        'Release year must be between 1800 and 2100.'
      );
    }

    releaseYear = value;
  }

  return {
    search: cleanSearch,
    category: cleanCategory,
    status: cleanStatus,
    year: releaseYear,

    sortColumn:
      sort === 'year' || sort === 'release_year'
        ? 'm.release_year'
        : 'm.title',

    direction:
      String(order).toLowerCase() === 'desc'
        ? 'DESC'
        : 'ASC'
  };
}

async function usingDatabase(callback) {
  const url =
    process.env.DATABASE_URL ||
    process.env.MYSQL_URL;

  if (!url) {
    throw new Error('MySQL connection URL is missing.');
  }

  const connection = await mysql.createConnection(url);

  try {
    return await callback(connection);
  } finally {
    await connection.end();
  }
}

function toLibrary(row) {
  return {
    id: row.id,
    name: row.name,
    is_public: Boolean(row.is_public),

    ...(row.username === undefined
      ? {}
      : { username: row.username }),

    ...(row.item_count === undefined
      ? {}
      : { item_count: Number(row.item_count) })
  };
}

// Check library ownership before accessing private data.
async function ownedLibrary(
  connection,
  userId,
  libraryId
) {
  const [rows] = await connection.execute(
    `SELECT id, name, is_public
     FROM libraries
     WHERE id = ? AND user_id = ?
     LIMIT 1`,
    [libraryId, userId]
  );

  if (!rows.length) {
    throw failure(404, 'Library not found.');
  }

  return rows[0];
}

// List all libraries belonging to the signed-in user.
async function listMyLibraries(userId) {
  const ownerId = positiveId(userId, 'user ID');

  return usingDatabase(async db => {
    const [rows] = await db.execute(
      `SELECT
         l.id,
         l.name,
         l.is_public,
         COUNT(li.id) AS item_count
       FROM libraries AS l
       LEFT JOIN library_items AS li
         ON li.library_id = l.id
       WHERE l.user_id = ?
       GROUP BY l.id, l.name, l.is_public
       ORDER BY l.name ASC, l.id ASC`,
      [ownerId]
    );

    return rows.map(toLibrary);
  });
}

// Create a named library owned by the current user.
async function createLibrary(userId, input) {
  const ownerId = positiveId(userId, 'user ID');
  const { name, isPublic } = libraryDetails(input);

  return usingDatabase(async db => {
    try {
      const [result] = await db.execute(
        `INSERT INTO libraries (
           user_id,
           name,
           is_public
         ) VALUES (?, ?, ?)`,
        [ownerId, name, isPublic]
      );

      return {
        id: result.insertId,
        name,
        is_public: Boolean(isPublic)
      };
    } catch (error) {
      if (error.code === 'ER_DUP_ENTRY') {
        throw failure(
          409,
          'You already have a library with that name.'
        );
      }

      throw error;
    }
  });
}

// Rename a library or change its visibility.
// The client sends both name and is_public.
async function updateLibrary(userId, libraryId, input) {
  const ownerId = positiveId(userId, 'user ID');
  const id = positiveId(libraryId, 'library ID');
  const { name, isPublic } = libraryDetails(input);

  return usingDatabase(async db => {
    await ownedLibrary(db, ownerId, id);

    try {
      await db.execute(
        `UPDATE libraries
         SET name = ?, is_public = ?
         WHERE id = ? AND user_id = ?`,
        [name, isPublic, id, ownerId]
      );

      return {
        id,
        name,
        is_public: Boolean(isPublic)
      };
    } catch (error) {
      if (error.code === 'ER_DUP_ENTRY') {
        throw failure(
          409,
          'You already have a library with that name.'
        );
      }

      throw error;
    }
  });
}

// Delete an owned library.
// Its library_items are removed by the database cascade.
async function deleteLibrary(userId, libraryId) {
  const ownerId = positiveId(userId, 'user ID');
  const id = positiveId(libraryId, 'library ID');

  return usingDatabase(async db => {
    const [result] = await db.execute(
      `DELETE FROM libraries
       WHERE id = ? AND user_id = ?`,
      [id, ownerId]
    );

    if (!result.affectedRows) {
      throw failure(404, 'Library not found.');
    }

    return { deleted: true };
  });
}

// Retrieve media within one library.
// Individual progress always comes from library_items.
async function readItems(db, libraryId, options) {
  const filter = queryOptions(options);
  const conditions = ['li.library_id = ?'];
  const values = [libraryId];

  if (filter.search) {
    conditions.push('m.title LIKE ?');
    values.push(`%${filter.search}%`);
  }

  if (filter.category) {
    conditions.push('t.name = ?');
    values.push(filter.category);
  }

  if (filter.status) {
    conditions.push('li.progress_status = ?');
    values.push(filter.status);
  }

  if (filter.year !== null) {
    conditions.push('m.release_year = ?');
    values.push(filter.year);
  }

  const [rows] = await db.execute(
    `SELECT
       li.id AS library_item_id,
       m.id AS media_id,
       m.title,
       m.creator,
       m.release_year,
       t.name AS category,
       m.platform,
       li.progress_status
     FROM library_items AS li
     JOIN media_items AS m
       ON m.id = li.media_id
     JOIN media_types AS t
       ON t.id = m.type_id
     WHERE ${conditions.join(' AND ')}
     ORDER BY
       ${filter.sortColumn} ${filter.direction},
       m.id ASC
     LIMIT 200`,
    values
  );

  return rows;
}

// Read an owned library and its media records.
async function getMyLibrary(
  userId,
  libraryId,
  options = {}
) {
  const ownerId = positiveId(userId, 'user ID');
  const id = positiveId(libraryId, 'library ID');

  return usingDatabase(async db => {
    const library = await ownedLibrary(db, ownerId, id);

    return {
      library: toLibrary(library),
      items: await readItems(db, id, options)
    };
  });
}

// Add an existing catalog record to an owned library.
async function addLibraryItem(
  userId,
  libraryId,
  input
) {
  const ownerId = positiveId(userId, 'user ID');
  const id = positiveId(libraryId, 'library ID');
  const mediaId = positiveId(
    input?.media_id,
    'media ID'
  );

  const status = statusFrom(input, true);

  return usingDatabase(async db => {
    try {
      // Ownership is checked within the INSERT query.
      const [result] = await db.execute(
        `INSERT INTO library_items (
           library_id,
           media_id,
           progress_status
         )
         SELECT l.id, m.id, ?
         FROM libraries AS l
         JOIN media_items AS m
           ON m.id = ?
         WHERE l.id = ?
           AND l.user_id = ?`,
        [status, mediaId, id, ownerId]
      );

      if (!result.affectedRows) {
        throw failure(
          404,
          'Library or media item not found.'
        );
      }

      return {
        media_id: mediaId,
        progress_status: status
      };
    } catch (error) {
      if (error.code === 'ER_DUP_ENTRY') {
        throw failure(
          409,
          'That media item is already in this library.'
        );
      }

      throw error;
    }
  });
}

// Change only the progress belonging to this library.
async function updateLibraryItemStatus(
  userId,
  libraryId,
  mediaId,
  input
) {
  const ownerId = positiveId(userId, 'user ID');
  const id = positiveId(libraryId, 'library ID');
  const itemId = positiveId(mediaId, 'media ID');
  const status = statusFrom(input);

  return usingDatabase(async db => {
    const [rows] = await db.execute(
      `SELECT li.id
       FROM library_items AS li
       JOIN libraries AS l
         ON l.id = li.library_id
       WHERE l.user_id = ?
         AND l.id = ?
         AND li.media_id = ?
       LIMIT 1`,
      [ownerId, id, itemId]
    );

    if (!rows.length) {
      throw failure(
        404,
        'Library item not found.'
      );
    }

    await db.execute(
      `UPDATE library_items
       SET progress_status = ?
       WHERE id = ?`,
      [status, rows[0].id]
    );

    return {
      media_id: itemId,
      progress_status: status
    };
  });
}

// Remove an item from an owned library.
async function removeLibraryItem(
  userId,
  libraryId,
  mediaId
) {
  const ownerId = positiveId(userId, 'user ID');
  const id = positiveId(libraryId, 'library ID');
  const itemId = positiveId(mediaId, 'media ID');

  return usingDatabase(async db => {
    const [result] = await db.execute(
      `DELETE li
       FROM library_items AS li
       JOIN libraries AS l
         ON l.id = li.library_id
       WHERE l.user_id = ?
         AND l.id = ?
         AND li.media_id = ?`,
      [ownerId, id, itemId]
    );

    if (!result.affectedRows) {
      throw failure(
        404,
        'Library item not found.'
      );
    }

    return { deleted: true };
  });
}

// List public libraries, including empty ones.
// Private libraries are excluded by SQL.
async function listPublicLibraries({
  search = ''
} = {}) {
  if (
    typeof search !== 'string' ||
    search.length > 200
  ) {
    throw failure(
      400,
      'Invalid library search.'
    );
  }

  return usingDatabase(async db => {
    const conditions = ['l.is_public = 1'];
    const values = [];

    if (search.trim()) {
      conditions.push(
        `(l.name LIKE ? OR EXISTS (
          SELECT 1
          FROM library_items AS li2
          JOIN media_items AS m2
            ON m2.id = li2.media_id
          WHERE li2.library_id = l.id
            AND m2.title LIKE ?
        ))`
      );

      const text = `%${search.trim()}%`;
      values.push(text, text);
    }

    const [rows] = await db.execute(
      `SELECT
         l.id,
         l.name,
         l.is_public,
         u.username,
         COUNT(li.id) AS item_count
       FROM libraries AS l
       JOIN users AS u
         ON u.id = l.user_id
       LEFT JOIN library_items AS li
         ON li.library_id = l.id
       WHERE ${conditions.join(' AND ')}
       GROUP BY
         l.id,
         l.name,
         l.is_public,
         u.username
       ORDER BY l.name ASC, l.id ASC
       LIMIT 100`,
      values
    );

    return rows.map(toLibrary);
  });
}

// Read a public library without requiring login.
async function getPublicLibrary(
  libraryId,
  options = {}
) {
  const id = positiveId(libraryId, 'library ID');

  return usingDatabase(async db => {
    const [rows] = await db.execute(
      `SELECT
         l.id,
         l.name,
         l.is_public,
         u.username
       FROM libraries AS l
       JOIN users AS u
         ON u.id = l.user_id
       WHERE l.id = ?
         AND l.is_public = 1
       LIMIT 1`,
      [id]
    );

    if (!rows.length) {
      throw failure(
        404,
        'Public library not found.'
      );
    }

    return {
      library: toLibrary(rows[0]),
      items: await readItems(db, id, options)
    };
  });
}

// Search across media entries in public libraries.
// Search by media title or library title.
// Filter category, per-library progress, or release year.
async function browsePublicLibraryItems(
  options = {}
) {
  const filter = queryOptions(options);
  const conditions = ['l.is_public = 1'];
  const values = [];

  if (filter.search) {
    conditions.push(
      '(l.name LIKE ? OR m.title LIKE ?)'
    );

    const term = `%${filter.search}%`;
    values.push(term, term);
  }

  if (filter.category) {
    conditions.push('t.name = ?');
    values.push(filter.category);
  }

  if (filter.status) {
    conditions.push('li.progress_status = ?');
    values.push(filter.status);
  }

  if (filter.year !== null) {
    conditions.push('m.release_year = ?');
    values.push(filter.year);
  }

  return usingDatabase(async db => {
    const [rows] = await db.execute(
      `SELECT
         l.id AS library_id,
         l.name AS library_name,
         u.username,
         m.id AS media_id,
         m.title,
         m.creator,
         m.release_year,
         t.name AS category,
         li.progress_status,
         m.platform
       FROM libraries AS l
       JOIN users AS u
         ON u.id = l.user_id
       JOIN library_items AS li
         ON li.library_id = l.id
       JOIN media_items AS m
         ON m.id = li.media_id
       JOIN media_types AS t
         ON t.id = m.type_id
       WHERE ${conditions.join(' AND ')}
       ORDER BY
         ${filter.sortColumn} ${filter.direction},
         l.id ASC,
         m.id ASC
       LIMIT 200`,
      values
    );

    return rows;
  });
}

module.exports = {
  listMyLibraries,
  createLibrary,
  updateLibrary,
  deleteLibrary,
  getMyLibrary,
  addLibraryItem,
  updateLibraryItemStatus,
  removeLibraryItem,
  listPublicLibraries,
  getPublicLibrary,
  browsePublicLibraryItems
};
