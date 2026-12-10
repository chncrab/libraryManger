import Database from "better-sqlite3";
import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";

function hash(value: string): string {
  return createHash("sha256").update(value).digest("hex");
}

/** Disposable app-data storage, with an on-disk LRU shared by all scopes. */
export class DiskCache {
  private db?: Database.Database;

  constructor(private readonly root: string, private readonly capacity: number, private readonly entryLimit: number) {}

  private use<T>(run: (db: Database.Database) => T): T | undefined {
    const file = path.join(this.root, "entries.sqlite");
    try {
      if (!this.db) {
        fs.mkdirSync(this.root, { recursive: true });
        const stat = fs.lstatSync(file, { throwIfNoEntry: false });
        if (fs.lstatSync(this.root).isSymbolicLink() || (stat && !stat.isFile())) return;
        const db = new Database(file, { timeout: 200 });
        this.db = db;
        db.pragma("auto_vacuum = FULL");
        db.exec(`CREATE TABLE IF NOT EXISTS entries (
          scope TEXT NOT NULL, key TEXT NOT NULL, value BLOB NOT NULL, touched INTEGER NOT NULL,
          PRIMARY KEY(scope, key)
        ); CREATE INDEX IF NOT EXISTS entries_lru ON entries(touched);`);
      }
      return run(this.db);
    } catch (error) {
      if (/^SQLITE_(CORRUPT|NOTADB)/.test(String((error as { code?: string }).code))) {
        try {
          this.db?.close();
          this.db = undefined;
          if (!fs.lstatSync(this.root).isSymbolicLink() && fs.lstatSync(file).isFile()) {
            fs.unlinkSync(file);
          }
        } catch { /* The next online fetch can still succeed. */ }
      }
      return undefined;
    }
  }

  read(scope: string, key: string): Buffer | undefined {
    return this.use((db) => {
      const args = [hash(scope), hash(key)];
      const row = db.prepare("SELECT value FROM entries WHERE scope=? AND key=? AND length(value)<=?")
        .get(...args, this.entryLimit) as { value: Buffer } | undefined;
      if (row) db.prepare("UPDATE entries SET touched=? WHERE scope=? AND key=?").run(Date.now(), ...args);
      return row?.value;
    });
  }

  write(scope: string, key: string, value: Buffer): void {
    if (!value.length || value.length > Math.min(this.entryLimit, this.capacity)) return;
    this.use((db) => db.transaction(() => {
      db.prepare("INSERT OR REPLACE INTO entries(scope,key,value,touched) VALUES(?,?,?,?)")
        .run(hash(scope), hash(key), value, Date.now());
      db.prepare(`WITH newest AS (
        SELECT rowid AS id, SUM(length(value)) OVER (ORDER BY touched DESC, rowid DESC) AS bytes FROM entries
      ) DELETE FROM entries WHERE rowid IN (SELECT id FROM newest WHERE bytes > ?)`).run(this.capacity);
    })());
  }

  size(scope: string): number {
    return this.use((db) => (db.prepare("SELECT COALESCE(SUM(length(value)),0) AS bytes FROM entries WHERE scope=?")
      .get(hash(scope)) as { bytes: number }).bytes) ?? 0;
  }

  clear(scope: string): boolean {
    return this.use((db) => {
      db.prepare("DELETE FROM entries WHERE scope=?").run(hash(scope));
      return true;
    }) ?? false;
  }
}
