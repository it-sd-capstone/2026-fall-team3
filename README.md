
# ShelfSpace Media Library

**Version 0.4.0**

ShelfSpace is a web-based media library developed for the
CVTC IT Software Developer Capstone project.

The application provides a shared catalog of games, movies,
TV shows, books, and music albums. Administrators manage
the catalog, while registered users create personal libraries
and track their progress independently.

Visitors can browse the catalog and public user libraries
without creating an account.

## Live Website

**Website:**  
https://2026-fall-team3-production-4e2c.up.railway.app/

**Personal and Public Libraries:**  
https://2026-fall-team3-production-4e2c.up.railway.app/libraries.html

**Administrator Dashboard:**  
https://2026-fall-team3-production-4e2c.up.railway.app/admin.html

## Technology Stack

- Node.js 22 or newer
- Express 5
- MySQL
- HTML, CSS, and JavaScript
- Railway for hosting
- Git and GitHub for version control
- Node.js built-in test runner

## Features

### 1. Shared Media Catalog

Visitors can:

- Browse media records without logging in.
- Search for media by title.
- Filter by media category.
- Sort by title or release year.
- Choose ascending or descending sorting.
- View creator, year, platform, rating, and notes.

Five supported media categories:

1. Games
2. Movies
3. TV Shows
4. Books
5. Music Albums

The initial seed contains 20 media records.

The deployed production database contained 22 media
records during the December 8, 2026 verification.

The shared catalog does not have a global progress status.

### 2. Administrator Management

Administrators can:

- Log in using configured administrator credentials.
- Add new shared media records.
- Edit existing media records.
- Delete media records.
- Refresh the media collection.
- Export the shared catalog to CSV.
- Log out securely.

Administrator actions are protected by authentication.

The CSV export includes catalog information, not private
user-library progress.

### 3. Registered User Accounts

Regular visitors can register accounts with a username
and password.

Registered users can:

- Log in and log out.
- Maintain separate personal-library sessions.
- Create multiple named media libraries.
- Access libraries belonging to their account.

Regular user authentication is separate from administrator
authentication.

Passwords are stored as salted hashes rather than
plaintext.

### 4. Personal Media Libraries

Each registered user can:

- Create one or more named libraries.
- Rename existing libraries.
- Delete owned libraries.
- Choose public or private visibility.
- Add media from the shared catalog.
- Remove media from their libraries.
- Track progress separately for each library entry.

Supported progress statuses:

- Planned
- In Progress
- Completed
- On Hold

The same media record can have different progress statuses
in different personal libraries.

New libraries are private by default.

### 5. Public Library Browsing

Visitors can browse public libraries without logging in.

The public browsing interface supports:

- Searching by library name or media title.
- Filtering by media category.
- Filtering by per-library progress status.
- Filtering by release year.
- Sorting by title or release year.
- Ascending and descending ordering.
- Viewing individual public-library contents.

Private libraries are excluded from public browsing.

## Database Structure

ShelfSpace uses five main MySQL tables.

| Table | Purpose |
|---|---|
| `media_types` | Available media categories |
| `media_items` | Shared catalog records |
| `users` | Registered user accounts |
| `libraries` | Named, user-owned libraries |
| `library_items` | Media entries and individual progress |

Personal progress is stored in:

`library_items.progress_status`

The former global column,
`media_items.progress_status`, was removed from the
production database on December 8, 2026.

Foreign keys connect the tables and enforce their
relationships.

## Installation

1. Install Node.js 22 or newer, Git, and MySQL.
2. Clone the GitHub repository:

```bash
git clone git@github.com:it-sd-capstone/2026-fall-team3.git
```

3. Enter the project directory:

```bash
cd 2026-fall-team3
```

4. Install dependencies:

```bash
npm ci
```

5. Create an empty MySQL database.
6. Copy `.env.example` to `.env`.
7. Configure the database connection and authentication
   secrets in `.env`.

Example environment variables:

```env
DATABASE_URL=mysql://USER:PASSWORD@HOST:3306/DATABASE
PORT=3000
ADMIN_PASSWORD=REPLACE_WITH_PRIVATE_STRONG_PASSWORD
ADMIN_SESSION_SECRET=REPLACE_WITH_PRIVATE_RANDOM_SECRET
USER_SESSION_SECRET=REPLACE_WITH_ANOTHER_PRIVATE_RANDOM_SECRET
```

The administrator password must contain at least 12
characters.

Both session secrets must contain at least 32 characters.

Use different, randomly generated secrets.

Railway deployments can use `MYSQL_URL` instead of
`DATABASE_URL`.

Never commit real database passwords, session secrets,
or `.env` files to GitHub.

## Database Initialization

For a new, empty database, run:

```bash
node db/init.js
```

This executes:

- `db/schema.sql`
- `db/seed.sql`

The schema creates five tables, and the seed file adds
the five media categories and 20 sample records.

Do not use database initialization to reset an existing
production environment.

### Existing Database Migration

To preview the migration configuration:

```bash
node db/migrate.js
```

To apply the table-creation checks:

```bash
node db/migrate.js --apply
```

The migration script uses `CREATE TABLE IF NOT EXISTS`.
It does not automatically remove obsolete columns from
existing tables.

Back up production data before making schema changes.

## Running the Website

Start ShelfSpace:

```bash
npm start
```

Open the following pages locally:

- Homepage: http://localhost:3000/
- Libraries: http://localhost:3000/libraries.html
- Administrator: http://localhost:3000/admin.html

## API Endpoints

### Health Checks

- `GET /health`
- `GET /health/db`

### Shared Media Catalog

- `GET /api/media`
- `POST /api/media` (administrator)
- `PUT /api/media/:id` (administrator)
- `DELETE /api/media/:id` (administrator)

Shared catalog browsing supports:

- `search`
- `category`
- `sort`
- `order`

### Administrator Authentication

- `GET /api/admin/status`
- `POST /api/admin/login`
- `POST /api/admin/logout`
- `GET /api/admin/check`

### CSV Export

- `GET /api/admin/media/export.csv`

CSV export requires administrator authentication.

### Registered User Accounts

- `GET /api/users/status`
- `POST /api/users/register`
- `POST /api/users/login`
- `POST /api/users/logout`
- `GET /api/users/me`

### Personal Library Management

The following routes require registered-user
authentication:

- `GET /api/libraries`
- `POST /api/libraries`
- `GET /api/libraries/:id`
- `PUT /api/libraries/:id`
- `DELETE /api/libraries/:id`
- `POST /api/libraries/:id/items`
- `PATCH /api/libraries/:id/items/:mediaId`
- `DELETE /api/libraries/:id/items/:mediaId`

### Public Library Browsing

These routes do not require login:

- `GET /api/public/libraries`
- `GET /api/public/libraries/:id`
- `GET /api/public/library-items`

The public library item endpoint supports search,
category, progress status, release year, and sorting
filters.

## Automated Testing

Run the complete test suite:

```bash
npm test
```

Other useful commands:

```bash
npm run test:web
npm run test:auth
npm run test:db
```

Individual test files can also be executed using
Node.js's built-in test runner.

### Latest Test Results

December 8, 2026:

| Result | Count |
|---|---:|
| Total | 27 |
| Passed | 26 |
| Failed | 0 |
| Skipped | 1 |

The skipped integration test requires a configured
local MySQL connection.

Automated tests cover:

- Website health and homepage
- Public media browsing
- Safe search and sorting
- Administrator authentication
- Protected media CRUD operations
- CSV export and escaping
- Registered-user authentication
- Personal-library creation and ownership
- Independent progress statuses
- Public and private library visibility
- Cross-site request protections
- Safe database error responses

## Security

ShelfSpace includes:

- Salted password hashing for registered users
- Signed, expiring session cookies
- HTTP-only authentication cookies
- SameSite cookie restrictions
- Same-origin checks for modifying requests
- Login and registration attempt limits
- Server-side input validation
- Parameterized SQL queries
- Administrator-only media modifications
- User ownership checks on personal libraries
- Public and private library access controls

This is an educational capstone application and has
not undergone a comprehensive professional security
audit.

## Development History

### v0.0.0: Initial Technology Stack

- Created the Node.js and Express application.
- Added health-check endpoints.
- Configured MySQL connectivity.
- Established Railway deployment.

### v0.1.0: Shared Media Catalog

- Added the MySQL media schema.
- Created five supported categories.
- Added 20 sample records.
- Implemented public browsing, search, and sorting.

### v0.2.0: Administrator Management

- Added administrator authentication.
- Implemented protected media CRUD operations.
- Created the administrator dashboard.
- Added input validation and automated tests.

### v0.3.0: Export and Improvements

- Added administrator CSV export.
- Improved validation and user feedback.
- Expanded automated tests and application reliability.

### v0.4.0: Registered Users and Personal Libraries

- Added registered-user accounts and sessions.
- Added multiple named libraries per user.
- Implemented public and private library visibility.
- Added independent progress tracking for each entry.
- Added public-library searching and filtering.
- Expanded ownership, privacy, and authentication tests.
- Removed obsolete global progress tracking.
- Updated the schema and sample catalog data.

## Project Status

ShelfSpace v0.4.0 implements the three core capstone
goals:

1. Administrator CRUD for the shared media catalog.
2. Registered-user libraries with individual progress.
3. Public browsing, searching, filtering, and sorting.

The project is deployed on Railway and maintained
through its GitHub repository.
