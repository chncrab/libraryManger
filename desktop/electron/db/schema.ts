/**
 * 数据库结构。每个版本一段 SQL，按 schema_migrations 里没跑过的顺序执行。
 * 改结构一律新增一段，不要改已发布的段落。
 */

import { rebuildAllFts } from "./fts";
import { mirrorReadingSummary, MONOTONIC_READING_ENTRIES_SCHEMA, READING_FEATURES_SCHEMA } from "./readingEntriesSchema";
import type { DB } from "./index";
import { SHIPPING_COLOR, SHIPPING_STATE } from "../../shared/ownershipStates";

export type Migration = {
  version: number;
  name: string;
  sql: string;
  /** 建表之后的补算，比如换了全文索引的列就得整库重灌一遍 */
  after?: (db: DB) => void;
};

const V1 = `
CREATE TABLE IF NOT EXISTS series (
  id           INTEGER PRIMARY KEY AUTOINCREMENT,
  media_type   TEXT NOT NULL DEFAULT '小说',
  name         TEXT NOT NULL,
  display_name TEXT NOT NULL DEFAULT '',
  total_volumes INTEGER,
  note         TEXT NOT NULL DEFAULT '',
  UNIQUE (media_type, name)
);

CREATE TABLE IF NOT EXISTS authors (
  id        INTEGER PRIMARY KEY AUTOINCREMENT,
  name      TEXT NOT NULL UNIQUE,
  name_norm TEXT NOT NULL DEFAULT '',
  country   TEXT NOT NULL DEFAULT '',
  note      TEXT NOT NULL DEFAULT ''
);

CREATE TABLE IF NOT EXISTS categories (
  id   INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL UNIQUE,
  tier INTEGER NOT NULL DEFAULT 0,
  ord  INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS books (
  id                TEXT PRIMARY KEY,
  title             TEXT NOT NULL,
  subtitle          TEXT NOT NULL DEFAULT '',
  original_title    TEXT NOT NULL DEFAULT '',
  original_subtitle TEXT NOT NULL DEFAULT '',
  media_type        TEXT NOT NULL DEFAULT '小说',
  series_id         INTEGER REFERENCES series(id),
  series_index      INTEGER,
  country           TEXT NOT NULL DEFAULT '',
  is_mystery        INTEGER NOT NULL DEFAULT 0,
  publish_date      TEXT NOT NULL DEFAULT '',
  publish_year      INTEGER,
  is_read           INTEGER NOT NULL DEFAULT 0,
  read_date         TEXT NOT NULL DEFAULT '',
  rating            REAL,
  ebook_state       TEXT NOT NULL DEFAULT '',
  note              TEXT NOT NULL DEFAULT '',
  cover_file        TEXT NOT NULL DEFAULT '',
  source            TEXT NOT NULL DEFAULT '',
  created_at        TEXT NOT NULL,
  updated_at        TEXT NOT NULL,
  deleted_at        TEXT
);
CREATE INDEX IF NOT EXISTS idx_books_media   ON books(media_type, deleted_at);
CREATE INDEX IF NOT EXISTS idx_books_series  ON books(series_id, series_index);
CREATE INDEX IF NOT EXISTS idx_books_read    ON books(is_read);
CREATE INDEX IF NOT EXISTS idx_books_title   ON books(title);

CREATE TABLE IF NOT EXISTS book_authors (
  book_id   TEXT NOT NULL REFERENCES books(id) ON DELETE CASCADE,
  author_id INTEGER NOT NULL REFERENCES authors(id),
  role      TEXT NOT NULL DEFAULT '著',
  ord       INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (book_id, author_id, role)
);

CREATE TABLE IF NOT EXISTS book_categories (
  book_id     TEXT NOT NULL REFERENCES books(id) ON DELETE CASCADE,
  category_id INTEGER NOT NULL REFERENCES categories(id),
  PRIMARY KEY (book_id, category_id)
);

CREATE TABLE IF NOT EXISTS book_states (
  book_id TEXT NOT NULL REFERENCES books(id) ON DELETE CASCADE,
  state   TEXT NOT NULL,
  PRIMARY KEY (book_id, state)
);

CREATE TABLE IF NOT EXISTS tags (
  id   INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL UNIQUE
);

CREATE TABLE IF NOT EXISTS book_tags (
  book_id TEXT NOT NULL REFERENCES books(id) ON DELETE CASCADE,
  tag_id  INTEGER NOT NULL REFERENCES tags(id),
  PRIMARY KEY (book_id, tag_id)
);

CREATE TABLE IF NOT EXISTS reviews (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  book_id    TEXT REFERENCES books(id) ON DELETE CASCADE,
  series_id  INTEGER REFERENCES series(id) ON DELETE CASCADE,
  md         TEXT NOT NULL DEFAULT '',
  name       TEXT NOT NULL DEFAULT '',
  grade      TEXT NOT NULL DEFAULT 'normal',
  happened_at TEXT NOT NULL DEFAULT '',
  file_name  TEXT NOT NULL DEFAULT '',
  origin     TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  deleted_at TEXT
);
CREATE UNIQUE INDEX IF NOT EXISTS idx_reviews_book   ON reviews(book_id) WHERE book_id IS NOT NULL AND deleted_at IS NULL;
CREATE UNIQUE INDEX IF NOT EXISTS idx_reviews_series ON reviews(series_id) WHERE series_id IS NOT NULL AND deleted_at IS NULL;

CREATE TABLE IF NOT EXISTS orphan_reviews (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  name       TEXT NOT NULL DEFAULT '',
  title_guess TEXT NOT NULL DEFAULT '',
  md         TEXT NOT NULL DEFAULT '',
  grade      TEXT NOT NULL DEFAULT 'normal',
  happened_at TEXT NOT NULL DEFAULT '',
  file_name  TEXT NOT NULL DEFAULT '',
  path       TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  deleted_at TEXT
);

CREATE TABLE IF NOT EXISTS import_batches (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  file_name  TEXT NOT NULL DEFAULT '',
  file_hash  TEXT NOT NULL DEFAULT '',
  rows_total INTEGER NOT NULL DEFAULT 0,
  rows_ok    INTEGER NOT NULL DEFAULT 0,
  rows_skipped INTEGER NOT NULL DEFAULT 0,
  report     TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL
);

CREATE VIRTUAL TABLE IF NOT EXISTS books_fts USING fts5 (
  title, subtitle, original_title, authors, series, note,
  tokenize = 'trigram'
);
`;

/* v2 分类改成真正的两级树：大分类挂小标签，去掉原来靠 tier 猜层级的做法。
   分类管理还需要记录被软删的书引用过哪些分类，所以 book_categories 不动，
   删分类前用引用计数拦一道 */
const V2 = `
ALTER TABLE categories ADD COLUMN parent_id INTEGER REFERENCES categories(id);
CREATE INDEX IF NOT EXISTS idx_categories_parent ON categories(parent_id, ord);
UPDATE categories SET tier = 0 WHERE tier IS NULL;
`;

/* v3 预置三个大分类，把原来的 28 个标签按层级挂进去。
   大分类只作分组，书仍然只挂叶子标签；筛选点大分类时在查询里展开子树。
   ord 保留标签原有顺序，父子两级的排序各看各的 */
const V3 = `
INSERT OR IGNORE INTO categories (name, tier, ord) VALUES ('地区', 0, 0);
INSERT OR IGNORE INTO categories (name, tier, ord) VALUES ('题材', 0, 1);
INSERT OR IGNORE INTO categories (name, tier, ord) VALUES ('细分题材', 0, 2);

UPDATE categories SET parent_id = (SELECT id FROM categories WHERE name = '地区')
 WHERE name IN ('日本', '中国', '欧美');

UPDATE categories SET parent_id = (SELECT id FROM categories WHERE name = '题材')
 WHERE name IN ('推理', '悬疑', '科幻', '奇幻', '轻小说', '网络文学', '恋爱',
                '爱情', '历史', '经典', '武侠', '私小说', '童话');

UPDATE categories SET parent_id = (SELECT id FROM categories WHERE name = '细分题材')
 WHERE name IN ('校园', '体育', '喜剧', '励志', '职场', '家庭', '青春',
                '恐怖', '摇滚', '科普', '画集', '官能');

-- 挂了父级的就是第二层，tier 统一成 1，免得老数据的 0/1/2 与新层级打架
UPDATE categories SET tier = 1 WHERE parent_id IS NOT NULL;
`;

/* v4 键值设置与封面替换历史。
   settings 存书评同步目录、上次备份时间这类跟随数据库走的状态，换机器一起迁走；
   cover_history 记第一次换封面之前用的是哪张图。这张表后来不用了，见 v9 */
const V4 = `
CREATE TABLE IF NOT EXISTS settings (
  key   TEXT PRIMARY KEY,
  value TEXT NOT NULL DEFAULT ''
);

CREATE TABLE IF NOT EXISTS cover_history (
  book_id     TEXT PRIMARY KEY REFERENCES books(id) ON DELETE CASCADE,
  orig_file   TEXT NOT NULL DEFAULT '',
  replaced_at TEXT NOT NULL
);
`;

/* v5 字段成为数据。原来十八个字段散写在建表、类型定义、列定义、详情面板、
   表格单元格、更新语句六个地方，加一项要改六处。改成一张字段定义表之后，
   表格列、详情行、排序键、筛选控件全从这里取。
   builtin 0 是自定义字段，值存在 book_field_values；1 对应 books 表某一列，
   值仍在原列；2 是内建的多对多，值在各自的关联表，这里只登记占个位置；
   3 是派生只读，比如书评等级图标。
   选项单独成表不塞 JSON，改选项名才只动一行 */
const V5 = `
CREATE TABLE IF NOT EXISTS fields (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  key        TEXT NOT NULL UNIQUE,
  label      TEXT NOT NULL DEFAULT '',
  type       TEXT NOT NULL DEFAULT 'text',
  builtin    INTEGER NOT NULL DEFAULT 0,
  col        TEXT NOT NULL DEFAULT '',
  patch_key  TEXT NOT NULL DEFAULT '',
  width      INTEGER NOT NULL DEFAULT 0,
  ord        INTEGER NOT NULL DEFAULT 0,
  in_table   INTEGER NOT NULL DEFAULT 1,
  searchable INTEGER NOT NULL DEFAULT 0,
  filterable INTEGER NOT NULL DEFAULT 0,
  deleted_at TEXT
);

CREATE TABLE IF NOT EXISTS field_options (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  field_id   INTEGER NOT NULL REFERENCES fields(id) ON DELETE CASCADE,
  name       TEXT NOT NULL DEFAULT '',
  color      TEXT NOT NULL DEFAULT '',
  ord        INTEGER NOT NULL DEFAULT 0,
  deleted_at TEXT
);
CREATE INDEX IF NOT EXISTS idx_fopts_field ON field_options(field_id, ord);

CREATE TABLE IF NOT EXISTS book_field_values (
  book_id  TEXT NOT NULL REFERENCES books(id) ON DELETE CASCADE,
  field_id INTEGER NOT NULL REFERENCES fields(id) ON DELETE CASCADE,
  ord      INTEGER NOT NULL DEFAULT 0,
  val      TEXT NOT NULL DEFAULT '',
  num      REAL,
  day      TEXT,
  ref      TEXT NOT NULL DEFAULT '',
  PRIMARY KEY (book_id, field_id, ord)
);
CREATE INDEX IF NOT EXISTS idx_bfv_field ON book_field_values(field_id, val);
CREATE INDEX IF NOT EXISTS idx_bfv_book  ON book_field_values(book_id);

/* ord 与宽度照搬升级前的固定列，升上来表格一格不差 */
INSERT OR IGNORE INTO fields (key, label, type, builtin, col, patch_key, width, ord, in_table, searchable, filterable) VALUES
  ('grade',            '书评',       'ref',         3, '',                  '',                44,  1, 1, 0, 0),
  ('title',            '书名',       'text',        1, 'title',             'title',          224,  2, 1, 1, 0),
  ('subtitle',         '副标题',     'text',        1, 'subtitle',          'subtitle',       150,  3, 1, 1, 0),
  ('originalTitle',    '原作名',     'text',        1, 'original_title',    'originalTitle',  200,  4, 1, 1, 0),
  ('originalSubtitle', '原作副标题', 'text',        1, 'original_subtitle', 'originalSubtitle',170, 5, 1, 1, 0),
  ('authors',          '作者',       'multiselect', 2, '',                  'authors',        116,  6, 1, 1, 0),
  ('media',            '媒介',       'select',      1, 'media_type',        'mediaType',       66,  7, 1, 0, 0),
  ('series',           '系列',       'ref',         1, 'series_id',         'seriesName',     168,  8, 1, 1, 0),
  ('index',            '卷',         'number',      1, 'series_index',      'seriesIndex',     54,  9, 1, 0, 0),
  ('country',          '国籍',       'text',        1, 'country',           'country',         70, 10, 1, 0, 0),
  ('publishDate',      '出版日期',   'date',        1, 'publish_date',      'publishDate',    100, 11, 1, 0, 0),
  ('read',             '已读',       'switch',      1, 'is_read',           'isRead',          46, 12, 1, 0, 0),
  ('readDate',         '阅读日期',   'date',        1, 'read_date',         'readDate',       100, 13, 1, 0, 0),
  ('rating',           '评分',       'rating',      1, 'rating',            'rating',          62, 14, 1, 0, 0),
  ('categories',       '分类',       'multiselect', 2, '',                  'categories',     168, 15, 1, 0, 0),
  ('states',           '实体书',     'multiselect', 2, '',                  'states',          80, 16, 1, 0, 0),
  ('ebook',            '电子书',     'select',      1, 'ebook_state',       'ebookState',      72, 17, 1, 0, 0),
  ('note',             '备注',       'longtext',    1, 'note',              'note',             0, 18, 0, 1, 0);

/* 内建字段的筛选在高级筛选中已经有专门控件（评分区间、出版年、书评），
   这里一律关掉可筛标记，免得面板里同一件事出现两次。自定义字段默认开 */

INSERT INTO field_options (field_id, name, ord) SELECT id, '小说', 1 FROM fields WHERE key = 'media';
INSERT INTO field_options (field_id, name, ord) SELECT id, '漫画', 2 FROM fields WHERE key = 'media';
INSERT INTO field_options (field_id, name, ord) SELECT id, '有', 1 FROM fields WHERE key = 'ebook';
INSERT INTO field_options (field_id, name, ord) SELECT id, '无', 2 FROM fields WHERE key = 'ebook';
INSERT INTO field_options (field_id, name, ord) SELECT id, '实体', 1 FROM fields WHERE key = 'states';
INSERT INTO field_options (field_id, name, ord) SELECT id, '私印', 2 FROM fields WHERE key = 'states';
INSERT INTO field_options (field_id, name, ord) SELECT id, '预定中', 3 FROM fields WHERE key = 'states';
INSERT INTO field_options (field_id, name, ord) SELECT id, '购物车', 4 FROM fields WHERE key = 'states';
INSERT INTO field_options (field_id, name, ord) SELECT id, '无', 5 FROM fields WHERE key = 'states';
`;

/* v6 全文索引加一列 extra，装自定义字段里勾了可搜索的那些。
   FTS5 加列要重建整张表，重建之后由 db/fts.ts 全库补一遍 */
const V6 = `
DROP TABLE IF EXISTS books_fts;
CREATE VIRTUAL TABLE books_fts USING fts5 (
  title, subtitle, original_title, authors, series, note, extra,
  tokenize = 'trigram'
);
`;

/* 封面识别的两张表。缓存按 kind 与关键词存整份响应，二十四小时内不再打豆瓣；
   队列存打分没过阈值的那些，关了程序也还在，下次接着处理 */
const V7 = `
CREATE TABLE IF NOT EXISTS cover_cache (
  kind       TEXT NOT NULL,
  q          TEXT NOT NULL,
  payload    TEXT NOT NULL DEFAULT '',
  fetched_at TEXT NOT NULL,
  PRIMARY KEY (kind, q)
);

CREATE TABLE IF NOT EXISTS cover_queue (
  book_id    TEXT PRIMARY KEY REFERENCES books(id) ON DELETE CASCADE,
  candidate  TEXT NOT NULL DEFAULT '',
  score      REAL NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL
);
`;

/* v8 系列名拆成原名与译名。
   name 从这一版起只装原作语言的名称，中文译名放 zh_name。
   显示一律用译名，没译名退回原名，见 shared/seriesText.ts 的 seriesDisplay。
   原来那个 display_name 是建表时留下的死字段，代码里一处都没读，正好改名当译名用，
   不必再加第三列。它的旧值是「去掉尾缀的 name」，清空之后由数据脚本按对照表录入，
   没录的系列退回显示原名，与升级前看到的一样 */
const V8 = `
ALTER TABLE series RENAME COLUMN display_name TO zh_name;
UPDATE series SET zh_name = '';
`;

/* v9 换封面不再留原图副本。
   cover_history 记的是「换之前那张」，图不留了就没有可退的东西，
   撤销改成直接移除封面，这张表停用并删掉 */
const V9 = `DROP TABLE IF EXISTS cover_history;`;

/* v10 阅读时间拆成开始与结束两个。
   原来那个字段装的是读完那天，这一版加开始那天，名字也改成结束时间，
   两者并排放在已读后面。开始时间没填的书一律按当天读完处理，
   读取的地方退回落结束那天，见 services/readService.ts。
   已经在用的字段行要跟着改标签、把序号往后让一位，新字段正好落在两者之间 */
const V10 = `
ALTER TABLE books ADD COLUMN read_start TEXT NOT NULL DEFAULT '';
UPDATE fields SET label = '阅读结束时间' WHERE key = 'readDate';
UPDATE fields SET ord = ord + 1 WHERE ord >= 13;
INSERT OR IGNORE INTO fields (key, label, type, builtin, col, patch_key, width, ord, in_table, searchable, filterable)
VALUES ('readStart', '阅读开始时间', 'date', 1, 'read_start', 'readStart', 100, 13, 1, 0, 0);
`;

const V11 = `
ALTER TABLE reviews ADD COLUMN file_hash TEXT NOT NULL DEFAULT '';
ALTER TABLE orphan_reviews ADD COLUMN file_hash TEXT NOT NULL DEFAULT '';
`;

/* v12 分类带一个颜色，空串表示不设色，由界面按层级取默认色 */
const V12 = `ALTER TABLE categories ADD COLUMN color TEXT NOT NULL DEFAULT '';`;

/* v13 实体书与电子书合并成一个多选「拥有」。
   states 还是原来那个字段，id 与 key 都不动，只把标签改成「拥有」，并补一个
   电子书选项；独立的 ebook 字段打删除标记，表格、详情与新高级筛选都不再列出它，
   字段管理里只作为已删除项保留恢复入口。books.ebook_state 列照样保留，
   旧读取与旧筛选条件继续可用。
   旧电子书为「有」的书补一条 book_states=电子书，软删除的书也补，恢复后仍是
   同一个拥有状态；这类书原有冲突的「无」清掉，两者不能并存。
   旧值为「无」或空的不迁移成拥有「无」：电子书「无」只表示没有电子版，
   不能据此断定实体、私印也没有，没点过电子书的书更应保持空白。 */
const V13 = `
UPDATE fields SET label = '拥有' WHERE key = 'states';

UPDATE fields SET deleted_at = COALESCE(deleted_at, strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
 WHERE key = 'ebook';

INSERT INTO field_options (field_id, name, color, ord)
SELECT f.id, '电子书', '#3B6591', 6
  FROM fields f
 WHERE f.key = 'states'
   AND NOT EXISTS (SELECT 1 FROM field_options o WHERE o.field_id = f.id AND o.name = '电子书' AND o.deleted_at IS NULL);

UPDATE field_options SET color = '#3B6591'
 WHERE field_id = (SELECT id FROM fields WHERE key = 'states') AND name = '电子书' AND deleted_at IS NULL;

INSERT OR IGNORE INTO book_states (book_id, state)
SELECT id, '电子书' FROM books WHERE TRIM(ebook_state) = '有';

DELETE FROM book_states
 WHERE state = '无'
   AND book_id IN (SELECT id FROM books WHERE TRIM(ebook_state) = '有');
`;

/* v14 阅读状态拆成「已读」与「正在阅读」两盏灯，系列原名支持单册覆盖。
   is_reading 是独立的一列，与 is_read 互斥，勾一个由服务层清掉另一个；
   旧库升级只加列、挪字段序号，已有的开始与结束日期原样保留。
   作者改用文本、国籍改用单选，控件按字段定义走，服务层不另写分支。
   新字段紧挨已读，read 及其后的字段序号整体后移一位。 */
const V14 = `
ALTER TABLE books ADD COLUMN series_original_override TEXT;
ALTER TABLE books ADD COLUMN is_reading INTEGER NOT NULL DEFAULT 0;

UPDATE fields SET type = 'text' WHERE key = 'authors';
UPDATE fields SET type = 'select' WHERE key = 'country';

INSERT OR IGNORE INTO fields (key, label, type, builtin, col, patch_key, width, ord, in_table, searchable, filterable)
SELECT 'reading', '正在阅读', 'switch', 1, 'is_reading', 'isReading', 60, ord, 1, 0, 0
  FROM fields WHERE key = 'read';
UPDATE fields SET ord = ord + 1
 WHERE key <> 'reading'
   AND (ord > (SELECT ord FROM fields WHERE key = 'reading')
        OR (ord = (SELECT ord FROM fields WHERE key = 'reading')
            AND id >= (SELECT id FROM fields WHERE key = 'read')));
`;

export const MIGRATIONS: Migration[] = [
  { version: 1, name: "init", sql: V1 },
  { version: 2, name: "category_parent", sql: V2 },
  { version: 3, name: "preset_top_categories", sql: V3 },
  { version: 4, name: "settings_and_cover_history", sql: V4 },
  { version: 5, name: "fields_and_values", sql: V5 },
  { version: 6, name: "fts_extra_column", sql: V6 },
  { version: 7, name: "cover_cache_and_queue", sql: V7 },
  /* 系列名有了译名，全文索引的 series 列要同时装两个名字，整库重灌一次 */
  { version: 8, name: "series_zh_name", sql: V8, after: (db) => rebuildAllFts(db) },
  { version: 9, name: "drop_cover_history", sql: V9 },
  { version: 10, name: "read_start", sql: V10 },
  { version: 11, name: "review_file_hash", sql: V11 },
  { version: 12, name: "category_color", sql: V12 },
  { version: 13, name: "merge_ebook_into_states", sql: V13 },
  { version: 14, name: "reading_and_series_original_override", sql: V14 },
  { version: 15, name: "reading_history_and_author_lists", sql: READING_FEATURES_SCHEMA },
  { version: 16, name: "book_reading_wishes", sql: `
    CREATE TABLE reading_wishes (
      account_id TEXT NOT NULL,
      book_id TEXT NOT NULL REFERENCES books(id) ON DELETE CASCADE,
      day TEXT NOT NULL,
      PRIMARY KEY (account_id, book_id)
    );
    INSERT OR IGNORE INTO reading_wishes (account_id, book_id, day)
      SELECT w.account_id, w.book_id, '' FROM author_wishes w JOIN books b ON b.id=w.book_id;
    UPDATE fields SET label='在读' WHERE key='reading' AND label='正在阅读';
  ` },
  { version: 17, name: "prevent_reuse_of_deleted_reading_ids", sql: MONOTONIC_READING_ENTRIES_SCHEMA, after: (db) => {
    if (db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='nas_reading'").get()) {
      db.exec(mirrorReadingSummary("nas_reading"));
    }
  } },
  { version: 18, name: "wish_fields_in_catalog", sql: `
    CREATE VIEW visible_reading_wishes AS SELECT book_id, day FROM reading_wishes WHERE account_id='local';
    UPDATE fields SET ord=ord+1 WHERE ord >= (SELECT ord FROM fields WHERE key='reading');
    INSERT INTO fields (key,label,type,builtin,col,patch_key,width,ord,in_table,searchable,filterable)
      SELECT 'wish','想读','switch',1,'','wishDay',64,ord-1,1,0,0 FROM fields WHERE key='reading';
    UPDATE fields SET ord=ord+1 WHERE ord >= (SELECT ord FROM fields WHERE key='readStart');
    INSERT INTO fields (key,label,type,builtin,col,patch_key,width,ord,in_table,searchable,filterable)
      SELECT 'wishDate','想读时间','date',1,'','wishDay',112,ord-1,1,0,0 FROM fields WHERE key='readStart';
  ` },
  { version: 19, name: "reading_history_catalog_scope", sql: `
    CREATE VIEW visible_reading_entries AS
      SELECT book_id, is_read, is_reading, read_date FROM reading_entries WHERE account_id='local';
  ` },
  { version: 20, name: "independent_cover_revision", sql: `
    ALTER TABLE books ADD COLUMN cover_revision TEXT NOT NULL DEFAULT '';
    UPDATE books SET cover_revision=updated_at WHERE cover_file<>'';
    CREATE TRIGGER books_cover_revision_insert AFTER INSERT ON books
      WHEN new.cover_file<>'' AND new.cover_revision=''
      BEGIN UPDATE books SET cover_revision=lower(hex(randomblob(12))) WHERE id=new.id; END;
    CREATE TRIGGER books_cover_revision_change AFTER UPDATE OF cover_file ON books
      WHEN new.cover_file<>old.cover_file AND new.cover_revision=old.cover_revision
      BEGIN UPDATE books SET cover_revision=lower(hex(randomblob(12))) WHERE id=new.id; END;
  ` },
  { version: 21, name: "archive_wish_on_reading", sql: `
    ALTER TABLE reading_wishes ADD COLUMN archived INTEGER NOT NULL DEFAULT 0;
    DROP VIEW IF EXISTS visible_reading_wishes;
    CREATE VIEW visible_reading_wishes AS
      SELECT book_id, day, archived FROM reading_wishes WHERE account_id='local';
  ` },
  { version: 22, name: "active_wishes_only", sql: `
    DELETE FROM reading_wishes WHERE archived<>0;
  ` },
  { version: 23, name: "edition_isbns", sql: `
    ALTER TABLE books ADD COLUMN first_edition_isbn TEXT;
    ALTER TABLE books ADD COLUMN current_edition_isbn TEXT;
    ALTER TABLE books ADD COLUMN first_edition_isbn_source TEXT;
    ALTER TABLE books ADD COLUMN current_edition_isbn_source TEXT;
    CREATE INDEX idx_books_current_isbn ON books(current_edition_isbn) WHERE deleted_at IS NULL;
  ` },
  { version: 24, name: "inventory_editions", sql: `
    ALTER TABLE books ADD COLUMN first_edition_publisher TEXT NOT NULL DEFAULT '';
    CREATE TABLE IF NOT EXISTS book_editions (
      id             TEXT PRIMARY KEY,
      book_id        TEXT NOT NULL REFERENCES books(id) ON DELETE CASCADE,
      ord            INTEGER NOT NULL DEFAULT 0,
      name           TEXT NOT NULL DEFAULT '',
      publish_date   TEXT NOT NULL DEFAULT '',
      publisher      TEXT NOT NULL DEFAULT '',
      part_count     INTEGER NOT NULL DEFAULT 1,
      isbns_json     TEXT NOT NULL DEFAULT '[]',
      box_set        TEXT NOT NULL DEFAULT '',
      shelf_location TEXT NOT NULL DEFAULT '',
      source_json    TEXT NOT NULL DEFAULT '',
      created_at     TEXT NOT NULL,
      updated_at     TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_book_editions_book ON book_editions(book_id, ord);
  ` },
  { version: 25, name: "edition_covers_and_douban_subject", sql: `
    ALTER TABLE book_editions ADD COLUMN cover_file TEXT NOT NULL DEFAULT '';
    ALTER TABLE book_editions ADD COLUMN douban_subject TEXT NOT NULL DEFAULT '';
    ALTER TABLE books ADD COLUMN default_edition_id TEXT NOT NULL DEFAULT '';
    UPDATE book_editions
       SET cover_file = (
         SELECT b.cover_file FROM books b WHERE b.id = book_editions.book_id
       )
     WHERE TRIM(COALESCE(cover_file, '')) = ''
       AND EXISTS (
         SELECT 1 FROM books b
          WHERE b.id = book_editions.book_id
            AND TRIM(COALESCE(b.cover_file, '')) <> ''
       )
       AND (
         SELECT COUNT(*) FROM book_editions e2 WHERE e2.book_id = book_editions.book_id
       ) = 1;
    UPDATE books
       SET default_edition_id = COALESCE((
         SELECT e.id FROM book_editions e WHERE e.book_id = books.id LIMIT 1
       ), '')
     WHERE TRIM(COALESCE(cover_file, '')) <> ''
       AND (
         SELECT COUNT(*) FROM book_editions e2
          WHERE e2.book_id = books.id AND e2.cover_file = books.cover_file
       ) = 1;
  ` },
  { version: 26, name: "author_original_name", sql: `
    ALTER TABLE authors ADD COLUMN original_name TEXT NOT NULL DEFAULT '';
    UPDATE fields SET ord = ord + 1
     WHERE ord > (SELECT ord FROM fields WHERE key = 'authors');
    INSERT OR IGNORE INTO fields (key, label, type, builtin, col, patch_key, width, ord, in_table, searchable, filterable)
    SELECT 'authorOriginals', '作者原名', 'text', 2, '', 'authorOriginals', 140, ord + 1, 1, 1, 0
      FROM fields WHERE key = 'authors';
  `, after: (db) => rebuildAllFts(db) },
  { version: 27, name: "author_profiles", sql: `
    ALTER TABLE authors ADD COLUMN aliases TEXT NOT NULL DEFAULT '[]';
    ALTER TABLE authors ADD COLUMN bio TEXT NOT NULL DEFAULT '';
    ALTER TABLE authors ADD COLUMN avatar_file TEXT NOT NULL DEFAULT '';
    ALTER TABLE authors ADD COLUMN avatar_revision TEXT NOT NULL DEFAULT '';
    ALTER TABLE authors ADD COLUMN updated_at TEXT NOT NULL DEFAULT '';
    CREATE INDEX IF NOT EXISTS book_authors_author ON book_authors(author_id, book_id);
    CREATE TABLE author_favorites (
      account_id TEXT NOT NULL,
      author_id INTEGER NOT NULL REFERENCES authors(id) ON DELETE CASCADE,
      created_at TEXT NOT NULL,
      PRIMARY KEY (account_id, author_id)
    );
    CREATE TABLE author_review_owners (
      review_id INTEGER PRIMARY KEY REFERENCES reviews(id) ON DELETE CASCADE,
      account_id TEXT NOT NULL
    );
  ` },
  { version: 29, name: "shipping_ownership_state", sql: `
    UPDATE field_options SET ord = ord + 1
     WHERE field_id = (SELECT id FROM fields WHERE key = 'states')
       AND ord > (SELECT MIN(cart.ord) FROM field_options cart
                   WHERE cart.field_id = field_options.field_id AND cart.name = '购物车' AND cart.deleted_at IS NULL)
       AND NOT EXISTS (SELECT 1 FROM field_options shipping WHERE shipping.field_id = field_options.field_id
                         AND shipping.name = '${SHIPPING_STATE}' AND shipping.deleted_at IS NULL);
    INSERT INTO field_options (field_id, name, color, ord)
      SELECT f.id, '${SHIPPING_STATE}', '${SHIPPING_COLOR}', COALESCE(
        (SELECT MIN(cart.ord) + 1 FROM field_options cart
          WHERE cart.field_id = f.id AND cart.name = '购物车' AND cart.deleted_at IS NULL),
        (SELECT COALESCE(MAX(existing.ord), 0) + 1 FROM field_options existing WHERE existing.field_id = f.id))
      FROM fields f WHERE f.key = 'states'
       AND NOT EXISTS (SELECT 1 FROM field_options shipping WHERE shipping.field_id = f.id
                         AND shipping.name = '${SHIPPING_STATE}' AND shipping.deleted_at IS NULL);
  ` },
  { version: 30, name: "reading_notes_and_links", sql: `
    CREATE TABLE IF NOT EXISTS reading_notes (
      id TEXT PRIMARY KEY,
      account_id TEXT NOT NULL,
      book_id TEXT REFERENCES books(id) ON DELETE SET NULL,
      series_id INTEGER REFERENCES series(id) ON DELETE SET NULL,
      reading_entry_id INTEGER REFERENCES reading_entries(id) ON DELETE SET NULL,
      edition_key TEXT NOT NULL DEFAULT 'electronic',
      edition_label TEXT NOT NULL DEFAULT '',
      quote TEXT NOT NULL DEFAULT '',
      thought TEXT NOT NULL DEFAULT '',
      markdown TEXT NOT NULL DEFAULT '',
      location TEXT NOT NULL DEFAULT '',
      recorded_at TEXT NOT NULL,
      tags TEXT NOT NULL DEFAULT '[]',
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_reading_notes_account ON reading_notes(account_id, recorded_at DESC, updated_at DESC);
    CREATE INDEX IF NOT EXISTS idx_reading_notes_book ON reading_notes(account_id, book_id);
    CREATE INDEX IF NOT EXISTS idx_reading_notes_entry ON reading_notes(account_id, reading_entry_id);

    CREATE TABLE IF NOT EXISTS note_review_links (
      note_id TEXT NOT NULL REFERENCES reading_notes(id) ON DELETE CASCADE,
      review_id INTEGER NOT NULL REFERENCES reviews(id) ON DELETE CASCADE,
      quote_snapshot TEXT NOT NULL DEFAULT '',
      block_index INTEGER NOT NULL DEFAULT -1,
      created_at TEXT NOT NULL,
      PRIMARY KEY (note_id, review_id)
    );
    CREATE INDEX IF NOT EXISTS idx_note_review_links_review ON note_review_links(review_id);
  ` }
];
