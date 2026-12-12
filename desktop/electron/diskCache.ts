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
  private touches = new Map<string, { scope: string; key: string; at: number }>();
  private touchTimer?: NodeJS.Timeout;

  constructor(private readonly root: string, private readonly capacity: number, private readonly entryLimit: number) {}

  private use<T>(run: (db: Database.Database) => T): T | undefined {
    const file = path.join(this.root, "entries.sqlite");
    try {
      if (!this.db) {
        fs.mkdirSync(this.root, { recursive: true });
        const stat = fs.lstatSync(file, { throwIfNoEntry: false });
        if (fs.lstatSync(this.root).isSymbolicLink() || (stat && !stat.isFile())) return;
        const db = new Database(file, { timeout: 200 });
        try {
          db.pragma("auto_vacuum = FULL");
          // Older clients also use REPLACE, whose implicit delete does not fire a trigger.
          db.pragma("recursive_triggers = OFF");
          db.transaction(() => db.exec(`
            CREATE TABLE IF NOT EXISTS entries (
              scope TEXT NOT NULL, key TEXT NOT NULL, value BLOB NOT NULL, touched INTEGER NOT NULL,
              PRIMARY KEY(scope, key)
            );
            CREATE INDEX IF NOT EXISTS entries_lru ON entries(touched);
            CREATE TABLE IF NOT EXISTS cache_budget (id INTEGER PRIMARY KEY CHECK(id=1), bytes INTEGER NOT NULL);
            INSERT INTO cache_budget(id, bytes)
              SELECT 1, (SELECT COALESCE(SUM(length(value)), 0) FROM entries)
              WHERE NOT EXISTS (SELECT 1 FROM cache_budget WHERE id=1);
            CREATE TRIGGER IF NOT EXISTS entries_budget_insert BEFORE INSERT ON entries BEGIN
              UPDATE cache_budget SET bytes=bytes+length(new.value)-COALESCE(
                (SELECT length(value) FROM entries WHERE scope=new.scope AND key=new.key), 0) WHERE id=1;
            END;
            CREATE TRIGGER IF NOT EXISTS entries_budget_update AFTER UPDATE OF value ON entries BEGIN
              UPDATE cache_budget SET bytes=bytes+length(new.value)-length(old.value) WHERE id=1;
            END;
            CREATE TRIGGER IF NOT EXISTS entries_budget_delete AFTER DELETE ON entries BEGIN
              UPDATE cache_budget SET bytes=bytes-length(old.value) WHERE id=1;
            END;
          `)).immediate();
        } catch (error) {
          db.close();
          throw error;
        }
        this.db = db;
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
      if (row) {
        this.touches.set(args.join(":"), { scope: args[0], key: args[1], at: Date.now() });
        if (this.touches.size >= 256) db.transaction(() => this.flushTouches(db))();
        else if (!this.touchTimer) {
          this.touchTimer = setTimeout(() => {
            this.touchTimer = undefined;
            this.use(connection => connection.transaction(() => this.flushTouches(connection))());
          }, 750);
          this.touchTimer.unref();
        }
      }
      return row?.value;
    });
  }

  private flushTouches(db: Database.Database): void {
    const update = db.prepare("UPDATE entries SET touched=? WHERE scope=? AND key=? AND touched<?");
    for (const { scope, key, at } of this.touches.values()) update.run(at, scope, key, at);
    this.touches.clear();
    clearTimeout(this.touchTimer);
    this.touchTimer = undefined;
  }

  write(scope: string, key: string, value: Buffer): void {
    if (!value.length || value.length > Math.min(this.entryLimit, this.capacity)) return;
    this.use((db) => db.transaction(() => {
      if (this.touches.size) this.flushTouches(db);
      db.prepare("INSERT OR REPLACE INTO entries(scope,key,value,touched) VALUES(?,?,?,?)")
        .run(hash(scope), hash(key), value, Date.now());
      const { bytes } = db.prepare("SELECT bytes FROM cache_budget WHERE id=1").get() as { bytes: number };
      if (bytes <= this.capacity) return;
      const evict = db.prepare(`DELETE FROM entries WHERE rowid=(SELECT rowid FROM entries ORDER BY touched, rowid LIMIT 1)
        RETURNING length(value) AS bytes`);
      let remaining = bytes;
      while (remaining > this.capacity) {
        const removed = evict.get() as { bytes: number } | undefined;
        if (!removed) break;
        remaining -= removed.bytes;
      }
    })());
  }

  size(scope: string): number {
    return this.use((db) => (db.prepare("SELECT COALESCE(SUM(length(value)),0) AS bytes FROM entries WHERE scope=?")
      .get(hash(scope)) as { bytes: number }).bytes) ?? 0;
  }

  clear(scope: string): boolean {
    return this.use((db) => {
      const scopeKey = hash(scope);
      for (const [id, touch] of this.touches) if (touch.scope === scopeKey) this.touches.delete(id);
      db.prepare("DELETE FROM entries WHERE scope=?").run(scopeKey);
      return true;
    }) ?? false;
  }
}
