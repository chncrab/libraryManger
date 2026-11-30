import type { DB } from "../db";
import type { CatNode, CatResult } from "../../shared/types";
import type { CategoryDraftInput, CategoryDraftResult, CategoryDraftRow } from "../../shared/categoryDraft";

/** 分类树：一次查全量，带每个分类被多少本在架书引用。前端自己按 parentId 分组 */
export function categoryTree(db: DB): CatNode[] {
  const rows = db
    .prepare(
      `SELECT c.id, c.name, c.color, c.parent_id AS parentId, c.tier, c.ord,
              (SELECT COUNT(DISTINCT bc.book_id)
                 FROM book_categories bc JOIN books b ON b.id = bc.book_id AND b.deleted_at IS NULL
                WHERE bc.category_id IN (
                  WITH RECURSIVE sub(id) AS (
                    SELECT c.id
                    UNION ALL
                    SELECT cc.id FROM categories cc JOIN sub ON cc.parent_id = sub.id
                  ) SELECT id FROM sub
                )) AS n
         FROM categories c`
    )
    .all() as CatNode[];
  /* ord 全靠手工调，历史数据一堆并列，同 ord 时按名字兜底才稳定 */
  return rows.sort((a, b) => a.tier - b.tier || a.ord - b.ord || a.name.localeCompare(b.name, "zh"));
}

function depthOf(db: DB, id: number | null): number {
  if (!id) return 0;
  const r = db.prepare("SELECT tier FROM categories WHERE id = ?").get(id) as any;
  return r ? Number(r.tier) + 1 : 0;
}

function nameTaken(db: DB, name: string, selfId = 0): boolean {
  const r = db.prepare("SELECT id FROM categories WHERE name = ? AND id <> ?").get(name.trim(), selfId) as any;
  return !!r;
}

/** 颜色只收空串（不设色）或严格的 #RRGGBB，其余一律算格式错 */
function checkColor(color: string | undefined): string | null {
  if (!color) return "";
  return /^#[0-9A-Fa-f]{6}$/.test(color) ? color : null;
}

function nextOrd(db: DB, parentId: number | null): number {
  const r = db
    .prepare("SELECT COALESCE(MAX(ord), 0) AS m FROM categories WHERE " + (parentId ? "parent_id = ?" : "parent_id IS NULL"))
    .get(...(parentId ? [parentId] : [])) as any;
  return Number(r.m) + 1;
}

export function createCategory(db: DB, name: string, parentId: number | null, color = ""): CatResult {
  const n = name.trim();
  if (!n) return { ok: false, msg: "名字不能为空" };
  const col = checkColor(color);
  if (col === null) return { ok: false, msg: "颜色格式应为 #RRGGBB" };
  if (nameTaken(db, n)) return { ok: false, msg: "已经有叫「" + n + "」的分类" };
  if (parentId) {
    const p = db.prepare("SELECT tier FROM categories WHERE id = ?").get(parentId) as any;
    if (!p) return { ok: false, msg: "上级分类不存在" };
    /* 最多两级，第三级在左栏和参数里都放不下 */
    if (Number(p.tier) >= 1) return { ok: false, msg: "分类只做两级，小标签下面不能再挂" };
  }
  const id = Number(
    db
      .prepare("INSERT INTO categories (name, tier, ord, parent_id, color) VALUES (?, ?, ?, ?, ?)")
      .run(n, depthOf(db, parentId), nextOrd(db, parentId), parentId || null, col).lastInsertRowid
  );
  return { ok: true, id };
}

export function setCategoryColor(db: DB, id: number, color: string): CatResult {
  const col = checkColor(color);
  if (col === null) return { ok: false, msg: "颜色格式应为 #RRGGBB" };
  const info = db.prepare("UPDATE categories SET color = ? WHERE id = ?").run(col, id);
  return info.changes ? { ok: true, id } : { ok: false, msg: "分类不存在" };
}

export function renameCategory(db: DB, id: number, name: string, color?: string): CatResult {
  const n = name.trim();
  if (!n) return { ok: false, msg: "名字不能为空" };
  if (nameTaken(db, n, id)) return { ok: false, msg: "已经有叫「" + n + "」的分类" };
  /* 带颜色时一起校验，任一不合法都不落库，避免只改一半 */
  let col: string | null = null;
  if (color !== undefined) {
    col = checkColor(color);
    if (col === null) return { ok: false, msg: "颜色格式应为 #RRGGBB" };
  }
  const info =
    col === null
      ? db.prepare("UPDATE categories SET name = ? WHERE id = ?").run(n, id)
      : db.prepare("UPDATE categories SET name = ?, color = ? WHERE id = ?").run(n, col, id);
  return info.changes ? { ok: true, id } : { ok: false, msg: "分类不存在" };
}

/** 收集一个分类的所有后代，防止把它挂到自己子孙下面成环 */
function descendants(db: DB, id: number): number[] {
  const out: number[] = [];
  const walk = (pid: number) => {
    const kids = db.prepare("SELECT id FROM categories WHERE parent_id = ?").all(pid) as any[];
    for (const k of kids) {
      out.push(k.id);
      walk(k.id);
    }
  };
  walk(id);
  return out;
}

export function setCategoryParent(db: DB, id: number, parentId: number | null): CatResult {
  if (parentId === id) return { ok: false, msg: "不能挂到自己下面" };
  if (parentId && descendants(db, id).includes(parentId)) return { ok: false, msg: "不能挂到自己的子分类下面" };
  if (parentId) {
    const p = db.prepare("SELECT tier FROM categories WHERE id = ?").get(parentId) as any;
    if (!p) return { ok: false, msg: "上级分类不存在" };
    if (Number(p.tier) >= 1) return { ok: false, msg: "分类只做两级" };
  }
  /* 换了父级，整枝的 tier 都要跟着变 */
  const tier = depthOf(db, parentId);
  const run = db.transaction(() => {
    db.prepare("UPDATE categories SET parent_id = ?, tier = ?, ord = ? WHERE id = ?").run(parentId || null, tier, nextOrd(db, parentId), id);
    for (const k of db.prepare("SELECT id FROM categories WHERE parent_id = ?").all(id) as any[]) {
      db.prepare("UPDATE categories SET tier = ? WHERE id = ?").run(tier + 1, k.id);
    }
  });
  run();
  return { ok: true, id };
}

export function removeCategory(db: DB, id: number): CatResult {
  const used = (
    db
      .prepare(
        "SELECT COUNT(*) AS n FROM book_categories bc JOIN books b ON b.id = bc.book_id WHERE bc.category_id = ? AND b.deleted_at IS NULL"
      )
      .get(id) as any
  ).n as number;
  const kids = (db.prepare("SELECT COUNT(*) AS n FROM categories WHERE parent_id = ?").get(id) as any).n as number;
  if (kids > 0) return { ok: false, msg: "下面还挂着 " + kids + " 个小标签，先挪走或删掉" };
  if (used > 0) return { ok: false, msg: "有 " + used + " 本书在用这个分类，先去书里摘掉" };
  db.prepare("DELETE FROM book_categories WHERE category_id = ?").run(id);
  const info = db.prepare("DELETE FROM categories WHERE id = ?").run(id);
  return info.changes ? { ok: true, id } : { ok: false, msg: "分类不存在" };
}

/** dir 为 -1 上移、1 下移。先按当前显示顺序把同父兄弟压成连续序号，再和邻居换位，
    否则历史数据里一堆并列的 ord 会让换位后位置乱跳 */
export function moveCategory(db: DB, id: number, dir: -1 | 1): CatResult {
  const cur = db.prepare("SELECT id, parent_id, ord, tier FROM categories WHERE id = ?").get(id) as any;
  if (!cur) return { ok: false, msg: "分类不存在" };
  /* 老数据只带 tier 没有 parent_id，同一 tier 才算同类兄弟，否则三层分类的 ord 会互相插队。
     SQL 的 ORDER BY name 对中文按字节序，界面用 localeCompare 的拼音序，两边不一致会换错对象，
     所以统一用 JS 再排一次 */
  const sibs = (
    cur.parent_id
      ? db.prepare("SELECT id, ord, name, tier FROM categories WHERE parent_id = ?").all(cur.parent_id)
      : db.prepare("SELECT id, ord, name, tier FROM categories WHERE parent_id IS NULL AND tier = ?").all(cur.tier)
  ) as any[];
  sibs.sort((x, y) => x.ord - y.ord || String(x.name).localeCompare(String(y.name), "zh"));
  const i = sibs.findIndex((s) => s.id === id);
  const j = i + dir;
  if (i < 0 || j < 0 || j >= sibs.length) return { ok: false, msg: "已经到头了" };
  const run = db.transaction(() => {
    const setOrd = db.prepare("UPDATE categories SET ord = ? WHERE id = ?");
    sibs.forEach((s, k) => setOrd.run(k + 1, s.id));
    setOrd.run(j + 1, sibs[i].id);
    setOrd.run(i + 1, sibs[j].id);
  });
  run();
  return { ok: true, id };
}

/* ---- 分类管理整树保存 ---- */

type DraftRow = CategoryDraftRow & { ord: number };

function sameDraftRow(a: CategoryDraftRow, b: CategoryDraftRow): boolean {
  return a.id === b.id && a.name === b.name && a.parentId === b.parentId && a.color === b.color;
}

/** 祖先链的层数，删除时让子类先走，父类后面才能过外键 */
function depthIn(records: Map<number, CategoryDraftRow>, id: number): number {
  let depth = 0;
  const seen = new Set<number>();
  let cur = records.get(id);
  while (cur && cur.parentId !== null && !seen.has(cur.id)) {
    seen.add(cur.id);
    depth++;
    cur = records.get(cur.parentId);
  }
  return depth;
}

function tempName(id: number, used: Set<string>): string {
  let name = "";
  do {
    name = "__cat_tmp_" + id + "_" + Math.random().toString(36).slice(2, 10);
  } while (used.has(name));
  used.add(name);
  return name;
}

/**
 * 保存分类管理的整树草稿。
 * expected 必须与库里的当前树完全一致，否则视为期间被别处改过，整次拒绝；
 * rows 里的正 ID 是保留项，负 ID 是新建项，没出现在 rows 里的现有分类即删除。
 */
export function saveCategoryDraft(db: DB, input: CategoryDraftInput): CategoryDraftResult {
  if (!input || !Array.isArray(input.expected) || !Array.isArray(input.rows)) {
    return { ok: false, msg: "分类草稿格式不对" };
  }

  const current: CategoryDraftRow[] = categoryTree(db).map(({ id, name, parentId, color }) => ({ id, name, parentId, color: color ?? "" }));
  const curMap = new Map(current.map((r) => [r.id, r]));

  /* 快照同时核对字段和顺序，避免覆盖另一份草稿刚保存的调序。 */
  if (input.expected.length !== current.length ||
      !current.every((row, index) => input.expected[index] && sameDraftRow(input.expected[index], row))) {
    return { ok: false, msg: "分类已经被改动，请刷新后再保存" };
  }

  const rows: DraftRow[] = [];
  const rowIds = new Set<number>();
  const rowNames = new Set<string>();
  for (const raw of input.rows) {
    if (!raw || typeof raw !== "object") return { ok: false, msg: "分类草稿格式不对" };
    const id = Number(raw.id);
    if (!Number.isInteger(id) || id === 0) return { ok: false, msg: "分类行 ID 不合法" };
    if (rowIds.has(id)) return { ok: false, msg: "分类行 ID 重复" };
    rowIds.add(id);
    const name = typeof raw.name === "string" ? raw.name.trim() : "";
    if (!name) return { ok: false, msg: "分类名字不能为空" };
    if (rowNames.has(name)) return { ok: false, msg: "分类名字重复：「" + name + "」" };
    rowNames.add(name);
    const parentId = raw.parentId == null ? null : Number(raw.parentId);
    if (parentId !== null && (!Number.isInteger(parentId) || parentId === 0)) {
      return { ok: false, msg: "上级分类不合法" };
    }
    const color = checkColor(typeof raw.color === "string" ? raw.color : "");
    if (color === null) return { ok: false, msg: "颜色格式应为 #RRGGBB" };
    rows.push({ id, name, parentId, color, ord: 0 });
  }

  /* 正 ID 必须是库里已有的分类，负 ID 才是新建 */
  for (const r of rows) {
    if (r.id > 0 && !curMap.has(r.id)) return { ok: false, msg: "有分类已经不存在，请刷新后再保存" };
  }

  const byId = new Map<number, DraftRow>();
  for (const r of rows) byId.set(r.id, r);
  for (const r of rows) {
    if (r.parentId === null) continue;
    if (r.parentId === r.id) return { ok: false, msg: "不能挂到自己下面" };
    const parent = byId.get(r.parentId);
    if (!parent) return { ok: false, msg: "上级分类不在草稿里" };
    if (parent.parentId !== null) return { ok: false, msg: "分类只做两级，小标签下面不能再挂" };
  }

  /* ord 按 rows 里的出现顺序，在每个父级下各自重新编号 */
  const counters = new Map<number | null, number>();
  for (const r of rows) {
    const ord = (counters.get(r.parentId) ?? 0) + 1;
    counters.set(r.parentId, ord);
    r.ord = ord;
  }

  const deleted = current.filter((c) => !rowIds.has(c.id));
  for (const c of deleted) {
    const used = Number(
      (
        db
          .prepare(
            "SELECT COUNT(*) AS n FROM book_categories bc JOIN books b ON b.id = bc.book_id WHERE bc.category_id = ? AND b.deleted_at IS NULL"
          )
          .get(c.id) as any
      ).n
    );
    if (used > 0) return { ok: false, msg: "「" + c.name + "」还有 " + used + " 本书在用，先去书里摘掉" };
  }

  const changes: NonNullable<CategoryDraftResult["changes"]> = [];
  for (const r of rows) {
    if (r.id <= 0) continue;
    const old = curMap.get(r.id)!;
    if (old.name !== r.name) changes.push({ before: old.name, after: r.name });
  }
  for (const c of deleted) changes.push({ before: c.name, after: null });

  /* 名字有唯一约束，交换或改名先全部换成临时名，最后再落到目标名 */
  const usedNames = new Set<string>([...current.map((c) => c.name), ...rows.map((r) => r.name)]);
  const renamed = rows
    .filter((r) => r.id > 0 && curMap.get(r.id)!.name !== r.name)
    .map((r) => ({ id: r.id, temp: tempName(r.id, usedNames) }));

  const deletedOrder = [...deleted].sort((a, b) => depthIn(curMap, b.id) - depthIn(curMap, a.id));

  try {
    const run = db.transaction(() => {
      const setName = db.prepare("UPDATE categories SET name = ? WHERE id = ?");
      for (const r of renamed) setName.run(r.temp, r.id);

      /* 保留项先摘父级：这样删掉被移空的大类、或连同子类一起删的大类时，
         外键不会被还挂着的小类挡住，最终父级下面再按 rows 挂回去 */
      const detach = db.prepare("UPDATE categories SET parent_id = NULL, tier = 0 WHERE id = ?");
      for (const r of rows) if (r.id > 0) detach.run(r.id);

      const delBooks = db.prepare("DELETE FROM book_categories WHERE category_id = ?");
      const delCat = db.prepare("DELETE FROM categories WHERE id = ?");
      for (const c of deletedOrder) {
        delBooks.run(c.id);
        delCat.run(c.id);
      }

      const insert = db.prepare("INSERT INTO categories (name, tier, ord, parent_id, color) VALUES (?, ?, ?, ?, ?)");
      const newIds = new Map<number, number>();
      for (const r of rows) {
        if (r.id >= 0 || r.parentId !== null) continue;
        const info = insert.run(r.name, 0, r.ord, null, r.color);
        newIds.set(r.id, Number(info.lastInsertRowid));
      }
      for (const r of rows) {
        if (r.id >= 0 || r.parentId === null) continue;
        const parentId = r.parentId < 0 ? newIds.get(r.parentId) : r.parentId;
        if (parentId === undefined) throw new Error("新建分类的上级没有落库");
        insert.run(r.name, 1, r.ord, parentId, r.color);
      }

      const update = db.prepare(
        "UPDATE categories SET name = ?, parent_id = ?, tier = ?, ord = ?, color = ? WHERE id = ?"
      );
      for (const r of rows) {
        if (r.id <= 0) continue;
        let parentId: number | null = null;
        if (r.parentId !== null) {
          const mapped = r.parentId < 0 ? newIds.get(r.parentId) : r.parentId;
          if (mapped === undefined) throw new Error("新建分类的上级没有落库");
          parentId = mapped;
        }
        update.run(r.name, parentId, r.parentId === null ? 0 : 1, r.ord, r.color, r.id);
      }

      return changes;
    });
    return { ok: true, changes: run() };
  } catch (e) {
    return { ok: false, msg: e instanceof Error ? e.message : String(e) };
  }
}
