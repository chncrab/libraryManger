import type { NasGrants } from "./nas";

export type CommandAccess =
  | "publicRead"
  | "reading"
  | "metadata"
  | "addBooks"
  | "deleteBooks"
  | "bookPatch"
  | "anyAccount"
  | "admin";

export interface CommandMeta {
  kind: "read" | "write";
  access: CommandAccess;
  /** 服务端读取走当前账号的个人阅读视图库（openReadingView） */
  personalRead?: boolean;
  /** 服务端写入修改当前账号个人数据（递增 readingGeneration） */
  personalWrite?: boolean;
  /** 允许桌面客户端在 NAS 模式下写入离线磁盘缓存 */
  cacheable?: boolean;
  /** 服务端将写操作包裹在 DB 事务与 recordActivity 中 */
  dbWrite?: boolean;
  /** 封面命令的 backfill 参数下标；非管理员为真时拒绝 */
  backfillArgIndex?: number;
}

export const NAS_EVENT_NAMES = new Set([
  "library:reviews-changed",
  "reviews:saveState",
  "cats:changed",
  "backup:changed",
  "covers:batchProgress"
]);

export const NAS_DEVICE_CHANNELS = new Set([
  "app:windowTheme",
  "app:isMaximized",
  "app:saveAnnualPng",
  "startup:open",
  "library:recent",
  "library:choose",
  "library:open",
  "library:default",
  "library:defaultPath",
  "library:forgetRecent"
]);

/**
 * 书库命令单一事实来源清单：
 * 同时驱动 NAS 读写判定、离线磁盘缓存白名单、服务端个人视图路由、事务边界与角色权限校验。
 * 新增书库命令时只需在此表登记一次，无需分别修改 nasCommands / nasClient / server/commands。
 */
export const COMMAND_REGISTRY: Record<string, CommandMeta> = {
  // ---- books ----
  "books:list":             { kind: "read",  access: "publicRead", personalRead: true, cacheable: true },
  "books:get":              { kind: "read",  access: "publicRead", personalRead: true, cacheable: true },
  "books:facets":           { kind: "read",  access: "publicRead", personalRead: true, cacheable: true },
  "books:fieldSuggestions": { kind: "read",  access: "publicRead", personalRead: true },
  "books:countries":        { kind: "read",  access: "publicRead", cacheable: true },
  "books:isbnMatches":      { kind: "read",  access: "publicRead" },
  "books:legacyIsbns":      { kind: "read",  access: "publicRead" },
  "books:newOptions":       { kind: "read",  access: "publicRead" },
  "books:activity":         { kind: "read",  access: "publicRead" },
  "books:trash":            { kind: "read",  access: "admin" },
  "books:setRead":          { kind: "write", access: "reading",    dbWrite: true },
  "books:setRating":        { kind: "write", access: "reading",    dbWrite: true },
  "books:update":           { kind: "write", access: "bookPatch",  dbWrite: true },
  "books:create":           { kind: "write", access: "addBooks",   dbWrite: true },
  "books:createDraft":      { kind: "write", access: "addBooks",   dbWrite: true },
  "books:copy":             { kind: "write", access: "addBooks",   dbWrite: true },
  "books:copyMany":         { kind: "write", access: "addBooks",   dbWrite: true },
  "books:delete":           { kind: "write", access: "deleteBooks", dbWrite: true },
  "books:restore":          { kind: "write", access: "admin",      dbWrite: true },
  "books:replay":           { kind: "write", access: "anyAccount", dbWrite: true },
  "books:purge":            { kind: "write", access: "admin",      dbWrite: true },

  // ---- series ----
  "series:avg":              { kind: "read",  access: "publicRead", personalRead: true, cacheable: true },
  "series:list":             { kind: "read",  access: "publicRead", personalRead: true, cacheable: true },
  "series:books":            { kind: "read",  access: "publicRead", personalRead: true, cacheable: true },
  "series:review":           { kind: "read",  access: "publicRead", personalRead: true, cacheable: true },
  "series:readingOrder":     { kind: "read",  access: "publicRead", cacheable: true },
  "series:update":           { kind: "write", access: "metadata" },
  "series:saveReadingOrder": { kind: "write", access: "metadata",   dbWrite: true },

  // ---- read (timeline / history / home / analytics) ----
  "read:timeline":         { kind: "read",  access: "publicRead", personalRead: true, cacheable: true },
  "read:stats":            { kind: "read",  access: "publicRead", personalRead: true, cacheable: true },
  "read:history":          { kind: "read",  access: "publicRead", personalRead: true, cacheable: true },
  "read:recommendations":  { kind: "read",  access: "publicRead", personalRead: true, cacheable: true },
  "read:annual":           { kind: "read",  access: "publicRead", personalRead: true, cacheable: true },
  "read:home":             { kind: "read",  access: "publicRead", personalRead: true, cacheable: true },
  "read:analytics":        { kind: "read",  access: "publicRead", personalRead: true, cacheable: true },
  "read:analyticsDetails": { kind: "read",  access: "publicRead", personalRead: true, cacheable: true },
  "read:applyEntries":     { kind: "write", access: "reading",    personalWrite: true, dbWrite: true },
  "read:startEntry":       { kind: "write", access: "reading",    personalWrite: true, dbWrite: true },
  "read:saveEntry":        { kind: "write", access: "reading",    personalWrite: true, dbWrite: true },
  "read:saveWish":         { kind: "write", access: "reading",    personalWrite: true, dbWrite: true },
  "read:deleteReread":     { kind: "write", access: "reading",    personalWrite: true, dbWrite: true },

  // ---- notes ----
  "notes:list":            { kind: "read",  access: "publicRead", personalRead: true, cacheable: true },
  "notes:get":             { kind: "read",  access: "publicRead", personalRead: true, cacheable: true },
  "notes:forBook":         { kind: "read",  access: "publicRead", personalRead: true, cacheable: true },
  "notes:byReview":        { kind: "read",  access: "publicRead", personalRead: true, cacheable: true },
  "notes:forReading":      { kind: "read",  access: "publicRead", personalRead: true, cacheable: true },
  "notes:save":            { kind: "write", access: "reading",    personalWrite: true, dbWrite: true },
  "notes:delete":          { kind: "write", access: "reading",    personalWrite: true, dbWrite: true },
  "notes:setLinks":        { kind: "write", access: "reading",    personalWrite: true, dbWrite: true },
  "notes:reassignReading": { kind: "write", access: "reading",    personalWrite: true, dbWrite: true },

  // ---- authors ----
  "authors:works":         { kind: "read",  access: "publicRead", personalRead: true, cacheable: true },
  "authors:list":          { kind: "read",  access: "publicRead", personalRead: true },
  "authors:profile":       { kind: "read",  access: "publicRead", personalRead: true },
  "authors:previewMerge":  { kind: "read",  access: "metadata" },
  "authors:setFavorite":   { kind: "write", access: "anyAccount", personalWrite: true },
  "authors:saveWish":      { kind: "write", access: "reading",    personalWrite: true, dbWrite: true },
  "authors:changeWish":    { kind: "write", access: "reading",    personalWrite: true, dbWrite: true },
  "authors:savePick":      { kind: "write", access: "reading",    personalWrite: true, dbWrite: true },
  "authors:updateProfile": { kind: "write", access: "metadata" },
  "authors:setAvatar":     { kind: "write", access: "metadata" },
  "authors:clearAvatar":   { kind: "write", access: "metadata" },
  "authors:merge":         { kind: "write", access: "metadata" },

  // ---- reviews ----
  "reviews:list":            { kind: "read",  access: "publicRead", personalRead: true, cacheable: true },
  "reviews:read":            { kind: "read",  access: "publicRead", personalRead: true, cacheable: true },
  "reviews:search":          { kind: "read",  access: "publicRead", personalRead: true, cacheable: true },
  "reviews:fileName":        { kind: "read",  access: "publicRead", cacheable: true },
  "reviews:dirInfo":         { kind: "read",  access: "publicRead", cacheable: true },
  "reviews:finish":          { kind: "write", access: "metadata" },
  "reviews:create":          { kind: "write", access: "metadata" },
  "reviews:update":          { kind: "write", access: "metadata" },
  "reviews:delete":          { kind: "write", access: "metadata" },
  "reviews:associateOrphan": { kind: "write", access: "metadata" },
  "reviews:move":            { kind: "write", access: "metadata" },
  "reviews:moveToSeries":    { kind: "write", access: "metadata" },
  "reviews:moveToBook":      { kind: "write", access: "metadata" },
  "reviews:stage":           { kind: "write", access: "metadata" },
  "reviews:flush":           { kind: "write", access: "metadata" },
  "reviews:sync":            { kind: "write", access: "metadata" },
  "reviews:rename":          { kind: "write", access: "metadata" },
  "reviews:importUpload":    { kind: "write", access: "metadata" },
  "reviews:mirrorSync":      { kind: "write", access: "metadata" },
  "reviews:fillFront":       { kind: "write", access: "admin" },
  "reviews:stripFront":      { kind: "write", access: "admin" },

  // ---- categories ----
  "cats:tree":      { kind: "read",  access: "publicRead", cacheable: true },
  "cats:saveDraft": { kind: "write", access: "admin",      dbWrite: true },
  "cats:create":    { kind: "write", access: "admin",      dbWrite: true },
  "cats:color":     { kind: "write", access: "admin",      dbWrite: true },
  "cats:rename":    { kind: "write", access: "admin",      dbWrite: true },
  "cats:parent":    { kind: "write", access: "admin",      dbWrite: true },
  "cats:remove":    { kind: "write", access: "admin",      dbWrite: true },
  "cats:move":      { kind: "write", access: "admin",      dbWrite: true },

  // ---- fields ----
  "fields:list":         { kind: "read",  access: "publicRead", cacheable: true },
  "fields:create":       { kind: "write", access: "admin",      dbWrite: true },
  "fields:update":       { kind: "write", access: "admin",      dbWrite: true },
  "fields:type":         { kind: "write", access: "admin",      dbWrite: true },
  "fields:remove":       { kind: "write", access: "admin",      dbWrite: true },
  "fields:restore":      { kind: "write", access: "admin",      dbWrite: true },
  "fields:move":         { kind: "write", access: "admin",      dbWrite: true },
  "fields:addOption":    { kind: "write", access: "admin",      dbWrite: true },
  "fields:renameOption": { kind: "write", access: "admin",      dbWrite: true },
  "fields:removeOption": { kind: "write", access: "admin",      dbWrite: true },
  "fields:uploadImage":  { kind: "write", access: "admin" },

  // ---- covers ----
  "covers:detail":            { kind: "read",  access: "publicRead", cacheable: true },
  "covers:thumb":             { kind: "read",  access: "publicRead", cacheable: true },
  "covers:queue":             { kind: "read",  access: "publicRead", cacheable: true },
  "covers:batchState":        { kind: "read",  access: "publicRead", cacheable: true },
  "covers:search":            { kind: "write", access: "metadata" },
  "covers:apply":             { kind: "write", access: "metadata",   backfillArgIndex: 2 },
  "covers:fetchEdition":      { kind: "write", access: "metadata" },
  "covers:queueAccept":       { kind: "write", access: "metadata",   backfillArgIndex: 1 },
  "covers:queueSkip":         { kind: "write", access: "metadata" },
  "covers:batchStart":        { kind: "write", access: "metadata",   backfillArgIndex: 0 },
  "covers:batchStop":         { kind: "write", access: "metadata" },
  "covers:reset":             { kind: "write", access: "metadata" },
  "covers:setDefaultEdition": { kind: "write", access: "metadata" },
  "covers:upload":            { kind: "write", access: "metadata" },

  // ---- settings / views / data ----
  "settings:get": { kind: "read",  access: "publicRead" },
  "settings:set": { kind: "write", access: "admin",      dbWrite: true },
  "views:list":   { kind: "read",  access: "publicRead", cacheable: true },
  "views:save":   { kind: "write", access: "admin",      dbWrite: true },
  "data:info":    { kind: "read",  access: "publicRead", cacheable: true },

  // ---- backup / files ----
  "backup:list":      { kind: "read",  access: "admin" },
  "backup:getConfig": { kind: "read",  access: "admin" },
  "backup:setConfig": { kind: "write", access: "admin", dbWrite: true },
  "backup:now":       { kind: "write", access: "admin" },
  "backup:restore":   { kind: "write", access: "admin" },
  "files:chunk":      { kind: "read",  access: "admin" },
  "files:export":     { kind: "write", access: "admin" },
  "files:close":      { kind: "write", access: "admin" }
};

const entries = Object.entries(COMMAND_REGISTRY);

export const NAS_READ_COMMANDS = new Set(
  entries.filter(([, meta]) => meta.kind === "read").map(([name]) => name)
);

export const NAS_CACHEABLE_COMMANDS = new Set(
  entries.filter(([, meta]) => meta.cacheable).map(([name]) => name)
);

export const NAS_PERSONAL_READ_COMMANDS = new Set(
  entries.filter(([, meta]) => meta.personalRead).map(([name]) => name)
);

export const NAS_PERSONAL_WRITE_COMMANDS = new Set(
  entries.filter(([, meta]) => meta.personalWrite).map(([name]) => name)
);

export const NAS_DB_WRITE_COMMANDS = new Set(
  entries.filter(([, meta]) => meta.dbWrite).map(([name]) => name)
);

export function checkCommandAccess(
  access: { admin: boolean; grants: NasGrants },
  name: string,
  args: unknown[],
  allowBookPatch: (patchArg: unknown) => boolean
): boolean {
  if (access.admin) return true;
  const meta = COMMAND_REGISTRY[name];
  if (!meta) return false;
  if (meta.backfillArgIndex !== undefined && args[meta.backfillArgIndex]) return false;
  switch (meta.access) {
    case "publicRead":
    case "anyAccount":
      return true;
    case "reading":
      return access.grants.reading;
    case "metadata":
      return access.grants.metadata;
    case "addBooks":
      return access.grants.addBooks;
    case "deleteBooks":
      return access.grants.deleteBooks;
    case "bookPatch":
      return allowBookPatch(args[1]);
    case "admin":
      return false;
  }
}
