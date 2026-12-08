
const { getMedia } = require('./mediaService');

// Columns exported from the shared media catalog.
//
// Progress status is excluded because progress belongs
// to individual entries in personal user libraries.
const CSV_COLUMNS = [
  ['id', 'ID'],
  ['title', 'Title'],
  ['category', 'Category'],
  ['creator', 'Creator'],
  ['release_year', 'Release Year'],
  ['platform', 'Platform'],
  ['rating', 'Rating'],
  ['notes', 'Notes']
];

// Convert a database value into a safe CSV cell.
function escapeCsvValue(value) {
  if (value === null || value === undefined) {
    return '""';
  }

  let text = String(value);

  // Prevent spreadsheet applications from treating
  // user-entered text as a formula.
  if (
    /^\s*[=+\-@]/.test(text) ||
    /^[\t\r\n]/.test(text)
  ) {
    text = "'" + text;
  }

  // Escape quotation marks according to CSV rules.
  text = text.replace(/"/g, '""');

  // Quoting every cell also protects commas and
  // line breaks in titles, creators and notes.
  return `"${text}"`;
}

// Format shared media records into a CSV document.
function formatMediaCsv(records) {
  if (!Array.isArray(records)) {
    throw new TypeError(
      'Media records must be an array.'
    );
  }

  const header = CSV_COLUMNS
    .map(([, label]) => escapeCsvValue(label))
    .join(',');

  const rows = records.map(record => {
    return CSV_COLUMNS
      .map(([key]) => escapeCsvValue(record[key]))
      .join(',');
  });

  return [header, ...rows].join('\r\n') + '\r\n';
}

// Retrieve shared catalog records from MySQL
// and generate the CSV download.
async function exportMediaCsv() {
  const records = await getMedia({
    sort: 'title',
    order: 'asc'
  });

  return formatMediaCsv(records);
}

module.exports = {
  escapeCsvValue,
  formatMediaCsv,
  exportMediaCsv
};
