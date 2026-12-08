
require('dotenv').config();

const mysql = require('mysql2/promise');

// Retrieve records from the shared media catalog.
//
// Progress status is deliberately excluded.
// Individual progress belongs to library_items,
// not media_items.
async function getMedia({
  search = '',
  category = '',
  sort = 'title',
  order = 'asc'
} = {}) {
  const url =
    process.env.DATABASE_URL ||
    process.env.MYSQL_URL;

  if (!url) {
    throw new Error('MySQL connection URL is missing.');
  }

  const connection = await mysql.createConnection(url);

  try {
    let sql = `
      SELECT
        m.id,
        m.title,
        t.name AS category,
        m.creator,
        m.release_year,
        m.platform,
        m.rating,
        m.notes
      FROM media_items AS m
      JOIN media_types AS t
        ON m.type_id = t.id
    `;

    const conditions = [];
    const values = [];

    // Search the shared catalog by media title.
    if (
      typeof search === 'string' &&
      search.trim()
    ) {
      conditions.push('m.title LIKE ?');
      values.push(`%${search.trim()}%`);
    }

    // Filter by one of the existing media categories.
    if (
      typeof category === 'string' &&
      category.trim()
    ) {
      conditions.push('t.name = ?');
      values.push(category.trim());
    }

    if (conditions.length > 0) {
      sql += ` WHERE ${conditions.join(' AND ')}`;
    }

    // Allow only approved sorting columns.
    const sortColumn =
      sort === 'year' || sort === 'release_year'
        ? 'm.release_year'
        : 'm.title';

    const direction =
      typeof order === 'string' &&
      order.toLowerCase() === 'desc'
        ? 'DESC'
        : 'ASC';

    sql += `
      ORDER BY
        ${sortColumn} ${direction},
        m.id ASC
    `;

    const [rows] = await connection.execute(
      sql,
      values
    );

    return rows;
  } finally {
    await connection.end();
  }
}

module.exports = { getMedia };
