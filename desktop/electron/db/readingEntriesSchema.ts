export function mirrorReadingSummary(source: "books" | "nas_reading"): string {
  const local = source === "books";
  const scope = local ? "'local'" : "NEW.account_id";
  const book = local ? "NEW.id" : "NEW.book_id";
  const current = `account_id = ${scope} AND book_id = ${book} AND is_current = 1`;
  const fields = "is_read, is_reading, read_start, read_date, rating";
  const newFields = fields.split(", ").map((name) => "NEW." + name).join(", ");
  const sync = `INSERT INTO reading_entries (account_id, book_id, is_current, ${fields})
    SELECT ${scope}, ${book}, 1, ${newFields}
    WHERE NEW.is_read <> 0 OR NEW.is_reading <> 0 OR NEW.read_start <> '' OR NEW.read_date <> ''
       OR NEW.rating IS NOT NULL OR EXISTS (SELECT 1 FROM reading_entries WHERE ${current})
    ON CONFLICT (account_id, book_id) WHERE is_current = 1 DO UPDATE SET
      is_read = excluded.is_read, is_reading = excluded.is_reading, read_start = excluded.read_start,
      read_date = excluded.read_date, rating = excluded.rating, revision = reading_entries.revision + 1
    WHERE ${fields.split(", ").map((name) => `reading_entries.${name} IS NOT excluded.${name}`).join(" OR ")};`;
  return `
    CREATE TRIGGER IF NOT EXISTS reading_entries_${source}_insert AFTER INSERT ON ${source}
    BEGIN ${sync} END;
    CREATE TRIGGER IF NOT EXISTS reading_entries_${source}_update AFTER UPDATE OF ${fields} ON ${source}
    BEGIN ${sync} END;
    ${local ? "" : `
    CREATE TRIGGER IF NOT EXISTS reading_entries_nas_reading_delete AFTER DELETE ON nas_reading
    BEGIN UPDATE reading_entries SET is_read = 0, is_reading = 0, read_start = '', read_date = '', rating = NULL, revision = revision + 1
      WHERE account_id = OLD.account_id AND book_id = OLD.book_id AND is_current = 1; END;`}
  `;
}

const readingEntriesTable = (autoIncrement = "") => `
CREATE TABLE reading_entries (
  id INTEGER PRIMARY KEY${autoIncrement},
  account_id TEXT NOT NULL,
  book_id TEXT NOT NULL REFERENCES books(id) ON DELETE CASCADE,
  is_current INTEGER NOT NULL,
  is_read INTEGER NOT NULL,
  is_reading INTEGER NOT NULL,
  read_start TEXT NOT NULL,
  read_date TEXT NOT NULL,
  rating REAL,
  note TEXT NOT NULL DEFAULT '',
  revision INTEGER NOT NULL DEFAULT 1
);`;
const readingEntriesIndexes = `
CREATE UNIQUE INDEX reading_entries_current ON reading_entries(account_id, book_id) WHERE is_current = 1;
CREATE INDEX reading_entries_personal ON reading_entries(account_id, book_id, id);
CREATE INDEX reading_entries_book ON reading_entries(book_id);
`;

export const READING_FEATURES_SCHEMA = `
${readingEntriesTable()}
${readingEntriesIndexes}

INSERT INTO reading_entries (account_id, book_id, is_current, is_read, is_reading, read_start, read_date, rating)
SELECT 'local', id, 1, is_read, is_reading, read_start, read_date, rating FROM books
WHERE is_read <> 0 OR is_reading <> 0 OR read_start <> '' OR read_date <> '' OR rating IS NOT NULL;

CREATE TABLE author_wishes (
  id INTEGER PRIMARY KEY, account_id TEXT NOT NULL, author TEXT NOT NULL, title TEXT NOT NULL,
  publication TEXT NOT NULL DEFAULT '', book_id TEXT REFERENCES books(id) ON DELETE SET NULL
);
CREATE UNIQUE INDEX author_wishes_title ON author_wishes(account_id, author, title COLLATE NOCASE);
CREATE TABLE author_picks (
  account_id TEXT NOT NULL, author TEXT NOT NULL, book_id TEXT NOT NULL REFERENCES books(id) ON DELETE CASCADE,
  note TEXT NOT NULL, PRIMARY KEY (account_id, author)
);
CREATE TABLE series_reading_order (
  series_id INTEGER PRIMARY KEY REFERENCES series(id) ON DELETE CASCADE,
  books TEXT NOT NULL
);

${mirrorReadingSummary("books")}
`;

export const MONOTONIC_READING_ENTRIES_SCHEMA = `
DROP TRIGGER IF EXISTS reading_entries_books_insert;
DROP TRIGGER IF EXISTS reading_entries_books_update;
DROP TRIGGER IF EXISTS reading_entries_nas_reading_insert;
DROP TRIGGER IF EXISTS reading_entries_nas_reading_update;
DROP TRIGGER IF EXISTS reading_entries_nas_reading_delete;
ALTER TABLE reading_entries RENAME TO reading_entries_previous;
${readingEntriesTable(" AUTOINCREMENT")}
INSERT INTO reading_entries SELECT * FROM reading_entries_previous;
DROP TABLE reading_entries_previous;
${readingEntriesIndexes}
${mirrorReadingSummary("books")}
`;
