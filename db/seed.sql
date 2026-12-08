
-- ShelfSpace sample catalog data.
-- Run db/schema.sql before this file.
--
-- Shared media records do not have progress statuses.
-- Progress belongs to individual library_items entries.
--
-- Do not use this script to modify production data
-- during the v0.4.0 release cleanup.

-- Ensure all five required categories exist.
INSERT IGNORE INTO media_types (name)
VALUES
    ('Games'),
    ('Movies'),
    ('TV Shows'),
    ('Books'),
    ('Music Albums');

-- Add 20 sample records to a fresh media catalog.
-- Avoid inserting a record again if the same title
-- already exists within its category.

INSERT INTO media_items (
    type_id,
    title,
    creator,
    release_year,
    platform,
    rating,
    notes
)
SELECT
    t.id,
    s.title,
    s.creator,
    s.release_year,
    s.platform,
    s.rating,
    s.notes
FROM (
    -- Games
    SELECT 'Games' AS category,
           'Helldivers 2' AS title,
           'Arrowhead Game Studios' AS creator,
           2024 AS release_year,
           'PC' AS platform,
           9 AS rating,
           'Cooperative action game' AS notes

    UNION ALL SELECT
        'Games', 'No Man''s Sky', 'Hello Games',
        2016, 'PC', 9,
        'Space exploration game'

    UNION ALL SELECT
        'Games', 'Rainbow Six Siege', 'Ubisoft Montreal',
        2015, 'PC', 8,
        'Tactical multiplayer shooter'

    UNION ALL SELECT
        'Games', 'Minecraft', 'Mojang Studios',
        2011, 'PC', NULL,
        'Sandbox building game'

    -- Movies
    UNION ALL SELECT
        'Movies', 'Shrek', 'DreamWorks Animation',
        2001, NULL, 10,
        'Animated fantasy comedy'

    UNION ALL SELECT
        'Movies', 'Moana', 'Walt Disney Animation Studios',
        2016, NULL, 9,
        'Animated musical adventure'

    UNION ALL SELECT
        'Movies', 'The Wild Robot', 'DreamWorks Animation',
        2024, NULL, 9,
        'Animated science fiction adventure'

    UNION ALL SELECT
        'Movies', 'The Super Mario Bros. Movie', 'Illumination',
        2023, NULL, NULL,
        'Animated video game adaptation'

    -- TV Shows
    UNION ALL SELECT
        'TV Shows', 'Stranger Things', 'The Duffer Brothers',
        2016, NULL, 9,
        'Science fiction mystery series'

    UNION ALL SELECT
        'TV Shows', 'Avatar: The Last Airbender',
        'Michael Dante DiMartino and Bryan Konietzko',
        2005, NULL, 10,
        'Animated fantasy adventure'

    UNION ALL SELECT
        'TV Shows', 'Star vs. the Forces of Evil',
        'Daron Nefcy',
        2015, NULL, 8,
        'Animated magical adventure'

    UNION ALL SELECT
        'TV Shows', 'The Mandalorian', 'Jon Favreau',
        2019, NULL, 8,
        'Star Wars television series'

    -- Books
    UNION ALL SELECT
        'Books', 'The Hobbit', 'J. R. R. Tolkien',
        1937, NULL, 9,
        'Fantasy adventure novel'

    UNION ALL SELECT
        'Books', 'Dune', 'Frank Herbert',
        1965, NULL, NULL,
        'Science fiction novel'

    UNION ALL SELECT
        'Books', 'The Hunger Games', 'Suzanne Collins',
        2008, NULL, 9,
        'Dystopian adventure novel'

    UNION ALL SELECT
        'Books', 'Harry Potter and the Philosopher''s Stone',
        'J. K. Rowling',
        1997, NULL, 8,
        'Fantasy novel'

    -- Music Albums
    UNION ALL SELECT
        'Music Albums', 'Thriller', 'Michael Jackson',
        1982, NULL, 10,
        'Pop album'

    UNION ALL SELECT
        'Music Albums', '1989', 'Taylor Swift',
        2014, NULL, 9,
        'Pop album'

    UNION ALL SELECT
        'Music Albums', 'Random Access Memories', 'Daft Punk',
        2013, NULL, NULL,
        'Electronic music album'

    UNION ALL SELECT
        'Music Albums', 'Future Nostalgia', 'Dua Lipa',
        2020, NULL, 9,
        'Dance-pop album'
) AS s
JOIN media_types AS t
    ON t.name = s.category
WHERE NOT EXISTS (
    SELECT 1
    FROM media_items AS existing
    WHERE existing.type_id = t.id
      AND existing.title = s.title
);
