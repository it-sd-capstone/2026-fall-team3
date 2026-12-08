
-- ShelfSpace Database Schema
-- Shared media catalog and registered user libraries.
--
-- This schema preserves existing media records.
-- The old media_items.progress_status column remains
-- temporarily for compatibility with existing code.
-- New progress statuses belong to library_items.

-- Shared media categories.
CREATE TABLE IF NOT EXISTS media_types (
    id INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
    name VARCHAR(50) NOT NULL UNIQUE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

-- Administrator-managed media catalog.
CREATE TABLE IF NOT EXISTS media_items (
    id INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
    type_id INT UNSIGNED NOT NULL,
    title VARCHAR(200) NOT NULL,
    creator VARCHAR(150) NOT NULL,
    release_year SMALLINT UNSIGNED NOT NULL,

    -- Legacy column retained for compatibility.
    progress_status ENUM(
        'Planned',
        'In Progress',
        'Completed',
        'On Hold'
    ) NOT NULL DEFAULT 'Planned',

    platform VARCHAR(80),
    rating TINYINT UNSIGNED,
    notes TEXT,

    created_at TIMESTAMP NOT NULL
        DEFAULT CURRENT_TIMESTAMP,

    updated_at TIMESTAMP NOT NULL
        DEFAULT CURRENT_TIMESTAMP
        ON UPDATE CURRENT_TIMESTAMP,

    CONSTRAINT fk_media_items_type
        FOREIGN KEY (type_id)
        REFERENCES media_types(id),

    CONSTRAINT chk_media_rating
        CHECK (
            rating IS NULL
            OR rating BETWEEN 1 AND 10
        ),

    INDEX idx_media_title (title),
    INDEX idx_media_type (type_id),
    INDEX idx_media_status (progress_status),
    INDEX idx_media_release_year (release_year)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

-- Registered non-administrator users.
-- Store password hashes, never plaintext passwords.
CREATE TABLE IF NOT EXISTS users (
    id INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
    username VARCHAR(50) NOT NULL UNIQUE,
    password_hash VARCHAR(255) NOT NULL,

    created_at TIMESTAMP NOT NULL
        DEFAULT CURRENT_TIMESTAMP,

    updated_at TIMESTAMP NOT NULL
        DEFAULT CURRENT_TIMESTAMP
        ON UPDATE CURRENT_TIMESTAMP
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

-- Named libraries owned by individual users.
-- Private by default.
CREATE TABLE IF NOT EXISTS libraries (
    id INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
    user_id INT UNSIGNED NOT NULL,
    name VARCHAR(120) NOT NULL,
    is_public TINYINT(1) NOT NULL DEFAULT 0,

    created_at TIMESTAMP NOT NULL
        DEFAULT CURRENT_TIMESTAMP,

    updated_at TIMESTAMP NOT NULL
        DEFAULT CURRENT_TIMESTAMP
        ON UPDATE CURRENT_TIMESTAMP,

    CONSTRAINT fk_libraries_user
        FOREIGN KEY (user_id)
        REFERENCES users(id)
        ON DELETE CASCADE,

    CONSTRAINT uq_libraries_user_name
        UNIQUE (user_id, name),

    CONSTRAINT chk_libraries_visibility
        CHECK (is_public IN (0, 1)),

    INDEX idx_libraries_owner (user_id),
    INDEX idx_libraries_visibility (
        is_public,
        name
    )
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

-- Media records added to individual libraries.
-- Each library has its own progress information.
CREATE TABLE IF NOT EXISTS library_items (
    id INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
    library_id INT UNSIGNED NOT NULL,
    media_id INT UNSIGNED NOT NULL,

    progress_status ENUM(
        'Planned',
        'In Progress',
        'Completed',
        'On Hold'
    ) NOT NULL DEFAULT 'Planned',

    created_at TIMESTAMP NOT NULL
        DEFAULT CURRENT_TIMESTAMP,

    updated_at TIMESTAMP NOT NULL
        DEFAULT CURRENT_TIMESTAMP
        ON UPDATE CURRENT_TIMESTAMP,

    CONSTRAINT fk_library_items_library
        FOREIGN KEY (library_id)
        REFERENCES libraries(id)
        ON DELETE CASCADE,

    CONSTRAINT fk_library_items_media
        FOREIGN KEY (media_id)
        REFERENCES media_items(id)
        ON DELETE CASCADE,

    CONSTRAINT uq_library_media
        UNIQUE (library_id, media_id),

    INDEX idx_library_items_media (media_id),
    INDEX idx_library_items_progress (
        library_id,
        progress_status
    )
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
