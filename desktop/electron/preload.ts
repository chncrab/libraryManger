import { contextBridge, ipcRenderer, webUtils } from "electron";
import type { CategoryDraftResult } from "../shared/categoryDraft";
import type { NasApi } from "../shared/nas";
import type { BookAiApi } from "../shared/bookAi";
import type {
  BooklibApi,
  BookPatch,
  BookQuery,
  CoverBatchState,
  CoverCandidate,
  FieldInput,
  FieldPatch,
  FieldType,
  LibraryView,
  ReviewInput,
  ReviewPatch,
  SeriesPatch,
  SeriesQuery,
  StartupProgress
} from "../shared/types";

let saveDetailBeforeClose: (() => Promise<boolean>) | undefined;
ipcRenderer.on("window:saveDetailBeforeClose", async (event) => {
  const port = event.ports[0];
  if (!port) return;
  let saved = false;
  try { saved = await (saveDetailBeforeClose?.() ?? true); }
  catch { /* leave the window open if saving fails */ }
  try { port.postMessage(saved); }
  catch { /* the main process may have timed out */ }
  finally { port.close(); }
});

const api: BooklibApi = {
  onSaveDetailBeforeClose: (cb) => {
    saveDetailBeforeClose = cb;
    return () => { if (saveDetailBeforeClose === cb) saveDetailBeforeClose = undefined; };
  },
  startLibrary: () => ipcRenderer.invoke("startup:open"),
  checkUpdates: (refresh) => ipcRenderer.invoke("updates:check", refresh),
  installUpdate: () => ipcRenderer.invoke("updates:install"),
  cancelUpdate: () => ipcRenderer.invoke("updates:cancel"),
  onUpdateDownload: (cb) => {
    const listener: Parameters<typeof ipcRenderer.on>[1] = (_event, value) => cb(value);
    ipcRenderer.on("updates:progress", listener);
    return () => ipcRenderer.removeListener("updates:progress", listener);
  },
  startupPresented: () => ipcRenderer.send("startup:presented"),
  openUpdateReleases: () => ipcRenderer.invoke("updates:releases"),
  loadViewPreferences: (legacy) => ipcRenderer.invoke("viewPrefs:load", legacy),
  setViewPreference: (key, value) => ipcRenderer.invoke("viewPrefs:set", key, value),
  onStartupProgress: (cb) => {
    const listener = (_event: unknown, progress: StartupProgress) => cb(progress);
    ipcRenderer.on("startup:progress", listener);
    return () => ipcRenderer.removeListener("startup:progress", listener);
  },
  info: () => ipcRenderer.invoke("app:info"),
  setWindowTheme: (theme) => ipcRenderer.invoke("app:windowTheme", theme),
  setTitleBarSymbol: (symbolColor) => ipcRenderer.invoke("app:titleBarSymbol", symbolColor),
  isWindowMaximized: () => ipcRenderer.invoke("app:isMaximized"),
  onWindowMaximized: (cb) => {
    const fn = (_event: unknown, maximized: boolean) => cb(maximized);
    ipcRenderer.on("app:maximized", fn);
    return () => ipcRenderer.removeListener("app:maximized", fn);
  },

  libraryRecent: () => ipcRenderer.invoke("library:recent"),
  chooseLibrary: () => ipcRenderer.invoke("library:choose"),
  openLibrary: (root: string) => ipcRenderer.invoke("library:open", root),
  defaultLibrary: () => ipcRenderer.invoke("library:default"),
  defaultLibraryPath: () => ipcRenderer.invoke("library:defaultPath"),
  forgetRecentLibrary: (root: string) => ipcRenderer.invoke("library:forgetRecent", root),
  revealLibrary: () => ipcRenderer.invoke("library:reveal"),
  copyLibraryTo: (includeConfig) => ipcRenderer.invoke("library:copyTo", includeConfig),
  migrateLibrary: () => ipcRenderer.invoke("library:migrate"),
  onReviewsChanged: (cb: () => void) => {
    const fn = () => cb();
    ipcRenderer.on("library:reviews-changed", fn);
    return () => ipcRenderer.removeListener("library:reviews-changed", fn);
  },
  readReview: (kind: string, id: number) => ipcRenderer.invoke("reviews:read", kind, id),
  searchReviewText: (q: string) => ipcRenderer.invoke("reviews:search", q),
  stageReview: (kind: string, id: number, p: ReviewPatch, immediate?: boolean) =>
    ipcRenderer.invoke("reviews:stage", kind, id, p, immediate),
  flushReviews: () => ipcRenderer.invoke("reviews:flush"),
  onReviewSaveState: (cb: (kind: string, id: number, result: any) => void) => {
    const fn = (_e: unknown, kind: string, id: number, result: any) => cb(kind, id, result);
    ipcRenderer.on("reviews:saveState", fn);
    return () => ipcRenderer.removeListener("reviews:saveState", fn);
  },

  listBooks: (q: BookQuery) => ipcRenderer.invoke("books:list", q),
  suggestBookField: (q, field, prefix, seriesMode) => ipcRenderer.invoke("books:fieldSuggestions", q, field, prefix, seriesMode),
  getBook: (id: string) => ipcRenderer.invoke("books:get", id),
  facets: (media, query, unit) => query === undefined
    ? ipcRenderer.invoke("books:facets", media)
    : ipcRenderer.invoke("books:facets", media, query, unit),
  bookCountries: () => ipcRenderer.invoke("books:countries"),
  seriesAvg: (id: number) => ipcRenderer.invoke("series:avg", id),
  seriesList: (query?: string | SeriesQuery) => ipcRenderer.invoke("series:list", query),
  seriesBooks: (id: number) => ipcRenderer.invoke("series:books", id),
  seriesReview: (id: number) => ipcRenderer.invoke("series:review", id),
  seriesUpdate: (id: number, patch: SeriesPatch) => ipcRenderer.invoke("series:update", id, patch),
  readTimeline: (media, history) => ipcRenderer.invoke("read:timeline", ...(history ? [media, true] : [media])),
  readStats: (media, history) => ipcRenderer.invoke("read:stats", ...(history ? [media, true] : [media])),
  readingHistory: (id) => ipcRenderer.invoke("read:history", id),
  applyReadingEntries: (id, versions, ops) => ipcRenderer.invoke("read:applyEntries", id, versions, ops),
  startReadingEntry: (id, day) => ipcRenderer.invoke("read:startEntry", id, day),
  saveReadingWish: (id, day) => ipcRenderer.invoke("read:saveWish", id, day),
  saveReadingEntry: (id, entry, patch) => ipcRenderer.invoke("read:saveEntry", id, entry, patch),
  deleteReadingReread: (id, entry, revision) => ipcRenderer.invoke("read:deleteReread", id, entry, revision),
  readingRecommendations: () => ipcRenderer.invoke("read:recommendations"),
  readingAnnual: () => ipcRenderer.invoke("read:annual"),
  readingHome: (today) => today ? ipcRenderer.invoke("read:home", today) : ipcRenderer.invoke("read:home"),
  readingAnalytics: (filter) => ipcRenderer.invoke("read:analytics", filter),
  readingAnalyticsDetails: (filter, detailKey, offset, limit) =>
    ipcRenderer.invoke("read:analyticsDetails", filter, detailKey, offset, limit),
  notesList: (query) => ipcRenderer.invoke("notes:list", query),
  notesGet: (id) => ipcRenderer.invoke("notes:get", id),
  notesForBook: (bookId) => ipcRenderer.invoke("notes:forBook", bookId),
  notesByReview: (reviewId) => ipcRenderer.invoke("notes:byReview", reviewId),
  notesForReading: (entryId) => ipcRenderer.invoke("notes:forReading", entryId),
  notesSave: (input) => ipcRenderer.invoke("notes:save", input),
  notesDelete: (id) => ipcRenderer.invoke("notes:delete", id),
  notesSetLinks: (noteId, links) => ipcRenderer.invoke("notes:setLinks", noteId, links),
  notesReassignReading: (fromEntryId, toEntryId) => ipcRenderer.invoke("notes:reassignReading", fromEntryId, toEntryId),
  authorWorks: (author) => ipcRenderer.invoke("authors:works", author),
  listAuthors: (bookId) => bookId ? ipcRenderer.invoke("authors:list", bookId) : ipcRenderer.invoke("authors:list"),
  authorProfile: (id) => ipcRenderer.invoke("authors:profile", id),
  setAuthorFavorite: (id, favorite) => ipcRenderer.invoke("authors:setFavorite", id, favorite),
  updateAuthorProfile: (id, patch) => ipcRenderer.invoke("authors:updateProfile", id, patch),
  setAuthorAvatar: (id, image) => ipcRenderer.invoke("authors:setAvatar", id, image),
  clearAuthorAvatar: (id) => ipcRenderer.invoke("authors:clearAvatar", id),
  previewAuthorMerge: (source, target) => ipcRenderer.invoke("authors:previewMerge", source, target),
  mergeAuthors: (source, target, expected) => ipcRenderer.invoke("authors:merge", source, target, expected),
  saveAuthorWish: (author, wish) => ipcRenderer.invoke("authors:saveWish", author, wish),
  changeAuthorWish: (author, id, book) => ipcRenderer.invoke("authors:changeWish", author, id, book),
  saveAuthorPick: (author, book, note) => ipcRenderer.invoke("authors:savePick", author, book, note),
  seriesReadingOrder: (id) => ipcRenderer.invoke("series:readingOrder", id),
  saveSeriesReadingOrder: (id, order, expected) => ipcRenderer.invoke("series:saveReadingOrder", id, order, expected),
  saveAnnualPng: (year, bytes) => ipcRenderer.invoke("app:saveAnnualPng", year, bytes),
  reviews: () => ipcRenderer.invoke("reviews:list"),
  reviewFileName: (kind: string, id: number) => ipcRenderer.invoke("reviews:fileName", kind, id),
  setRead: (id: string, read: boolean) => ipcRenderer.invoke("books:setRead", id, read),
  setRating: (id: string, rating: number | null) => ipcRenderer.invoke("books:setRating", id, rating),
  updateBook: (id: string, patch: BookPatch, expected, batch, tableEdit) =>
    ipcRenderer.invoke("books:update", id, patch, expected, batch, tableEdit),
  isbnMatches: (isbns, id) => ipcRenderer.invoke("books:isbnMatches", isbns, id),
  legacyIsbns: (id) => ipcRenderer.invoke("books:legacyIsbns", id),
  lookupIsbn: (query, requestId) => ipcRenderer.invoke("isbn:lookup", query, requestId),
  cancelIsbnLookup: (requestId) => ipcRenderer.invoke("isbn:cancel", requestId),
  openIsbnSource: (url) => ipcRenderer.invoke("isbn:openSource", url),
  isbnReview: (update) => ipcRenderer.invoke("isbn:review", update),
  deleteBook: (id: string, batch) => ipcRenderer.invoke("books:delete", id, ...(batch ? [batch] : [])),
  activity: () => ipcRenderer.invoke("books:activity"),
  replay: (redo, seq) => ipcRenderer.invoke("books:replay", redo, seq),
  trash: () => ipcRenderer.invoke("books:trash"),
  purge: (id, time) => ipcRenderer.invoke("books:purge", id, time),
  restoreBook: (id: string) => ipcRenderer.invoke("books:restore", id),
  copyBook: (id: string) => ipcRenderer.invoke("books:copy", id),
  copyBooks: (ids: string[]) => ipcRenderer.invoke("books:copyMany", ids),
  newBookOptions: () => ipcRenderer.invoke("books:newOptions"),
  createBooks: (p) => ipcRenderer.invoke("books:create", p),
  createDraftBook: (p,batch) => ipcRenderer.invoke("books:createDraft", p, ...(batch ? [batch] : [])),
  categoryTree: () => ipcRenderer.invoke("cats:tree"),
  saveCategoryDraft: (input) => ipcRenderer.invoke("cats:saveDraft", input),
  createCategory: (name, parentId, color) => ipcRenderer.invoke("cats:create", name, parentId, color),
  setCategoryColor: (id, color) => ipcRenderer.invoke("cats:color", id, color),
  onCategoriesChanged: (callback) => {
    const fn = (_event: unknown, changes: NonNullable<CategoryDraftResult["changes"]>) => callback(changes);
    ipcRenderer.on("cats:changed", fn);
    return () => ipcRenderer.removeListener("cats:changed", fn);
  },
  renameCategory: (id: number, name: string, color?: string) => ipcRenderer.invoke("cats:rename", id, name, color),
  setCategoryParent: (id: number, parentId: number | null) => ipcRenderer.invoke("cats:parent", id, parentId),
  removeCategory: (id: number) => ipcRenderer.invoke("cats:remove", id),
  moveCategory: (id: number, dir: -1 | 1) => ipcRenderer.invoke("cats:move", id, dir),
  createReview: (p: ReviewInput) => ipcRenderer.invoke("reviews:create", p),
  prepareFinishedReview: (bookId: string, entryId: number, day: string, reread: boolean,
    selected?: { fileName: string; version: string }) =>
    ipcRenderer.invoke("reviews:finish", bookId, entryId, day, { reread, ...(selected ? { selected } : {}) }),
  updateReview: (kind: string, id: number, p: ReviewPatch) => ipcRenderer.invoke("reviews:update", kind, id, p),
  deleteReview: (kind: string, id: number) => ipcRenderer.invoke("reviews:delete", kind, id),
  associateOrphan: (oid: number, bookId: string) => ipcRenderer.invoke("reviews:associateOrphan", oid, bookId),
  moveReview: (kind: string, id: number, bookId: string) => ipcRenderer.invoke("reviews:move", kind, id, bookId),
  moveReviewToSeries: (kind: string, id: number, seriesId: number) =>
    ipcRenderer.invoke("reviews:moveToSeries", kind, id, seriesId),
  moveReviewToBook: (kind: string, id: number, bookId: string) =>
    ipcRenderer.invoke("reviews:moveToBook", kind, id, bookId),

  pickCover: (bookId: string, editionId?: string) => ipcRenderer.invoke("covers:pick", bookId, editionId),
  resetCover: (bookId: string, editionId?: string) => ipcRenderer.invoke("covers:reset", bookId, editionId),
  setDefaultEditionCover: (bookId: string, editionId: string) =>
    ipcRenderer.invoke("covers:setDefaultEdition", bookId, editionId),
  fetchEditionCover: (bookId: string, editionId: string) =>
    ipcRenderer.invoke("covers:fetchEdition", bookId, editionId),

  searchCovers: (q: string) => ipcRenderer.invoke("covers:search", q),
  coverDetail: (id: string) => ipcRenderer.invoke("covers:detail", id),
  coverThumb: (url: string) => ipcRenderer.invoke("covers:thumb", url),
  applyCover: (bookId: string, hit: CoverCandidate, backfill: boolean, editionId?: string) =>
    ipcRenderer.invoke("covers:apply", bookId, hit, !!backfill, editionId),
  startCoverBatch: (backfill: boolean) => ipcRenderer.invoke("covers:batchStart", !!backfill),
  stopCoverBatch: () => ipcRenderer.invoke("covers:batchStop"),
  coverBatchState: () => ipcRenderer.invoke("covers:batchState"),
  onCoverProgress: (cb: (s: CoverBatchState) => void) => {
    const fn = (_e: unknown, s: CoverBatchState) => cb(s);
    ipcRenderer.on("covers:batchProgress", fn);
    return () => ipcRenderer.removeListener("covers:batchProgress", fn);
  },
  coverQueue: () => ipcRenderer.invoke("covers:queue"),
  acceptQueuedCover: (bookId: string, backfill: boolean) =>
    ipcRenderer.invoke("covers:queueAccept", bookId, !!backfill),
  skipQueuedCover: (bookId: string) => ipcRenderer.invoke("covers:queueSkip", bookId),

  importReviewFiles: () => ipcRenderer.invoke("reviews:importFiles"),
  importReviewFolder: () => ipcRenderer.invoke("reviews:importFolder"),
  exportReviews: () => ipcRenderer.invoke("reviews:export"),
  reviewDirInfo: () => ipcRenderer.invoke("reviews:dirInfo"),
  syncReviewDir: () => ipcRenderer.invoke("reviews:sync"),
  renameReviewFiles: () => ipcRenderer.invoke("reviews:rename"),
  fillReviewFront: () => ipcRenderer.invoke("reviews:fillFront"),
  stripReviewFront: () => ipcRenderer.invoke("reviews:stripFront"),
  openReviewDir: () => ipcRenderer.invoke("reviews:openDir"),

  backupDb: () => ipcRenderer.invoke("backup:now"),
  openBackupDir: () => ipcRenderer.invoke("backup:openDir"),
  restoreDb: (filePath?: string) => ipcRenderer.invoke("backup:restore", filePath),
  autoBackups: () => ipcRenderer.invoke("backup:list"),
  getAutoBackupConfig: () => ipcRenderer.invoke("backup:getConfig"),
  setAutoBackupConfig: (patch: { enabled?: boolean; keep?: number }) => ipcRenderer.invoke("backup:setConfig", patch),

  dataInfo: () => ipcRenderer.invoke("data:info"),

  getSetting: (key: string) => ipcRenderer.invoke("settings:get", key),
  setSetting: (key: string, value: string) => ipcRenderer.invoke("settings:set", key, value),
  views: () => ipcRenderer.invoke("views:list"),
  saveViews: (views: LibraryView[], expectedRoot?: string) => ipcRenderer.invoke("views:save", views, expectedRoot),

  listFields: (includeDeleted?: boolean) => ipcRenderer.invoke("fields:list", !!includeDeleted),
  createField: (p: FieldInput) => ipcRenderer.invoke("fields:create", p),
  updateField: (id: number, p: FieldPatch) => ipcRenderer.invoke("fields:update", id, p),
  changeFieldType: (id: number, type: FieldType) => ipcRenderer.invoke("fields:type", id, type),
  removeField: (id: number) => ipcRenderer.invoke("fields:remove", id),
  restoreField: (id: number) => ipcRenderer.invoke("fields:restore", id),
  moveField: (id: number, dir: -1 | 1) => ipcRenderer.invoke("fields:move", id, dir),
  addFieldOption: (fieldId: number, name: string) => ipcRenderer.invoke("fields:addOption", fieldId, name),
  renameFieldOption: (id: number, name: string) => ipcRenderer.invoke("fields:renameOption", id, name),
  removeFieldOption: (id: number) => ipcRenderer.invoke("fields:removeOption", id),
  pickFieldImage: (fieldKey: string, bookId: string) => ipcRenderer.invoke("fields:pickImage", fieldKey, bookId),

  pathForFile: (file: File) => {
    try {
      return webUtils.getPathForFile(file) || "";
    } catch {
      return "";
    }
  },
  listSkins: () => ipcRenderer.invoke("skins:list"),
  installSkinZip: () => ipcRenderer.invoke("skins:installZip"),
  installSkinDir: () => ipcRenderer.invoke("skins:installDir"),
  installSkinPath: (sourcePath: string, overwrite?: boolean) =>
    ipcRenderer.invoke("skins:installPath", sourcePath, !!overwrite),
  uninstallSkin: (id: string) => ipcRenderer.invoke("skins:uninstall", id),
  openSkinsDir: () => ipcRenderer.invoke("skins:openDir"),
  exportSkinTemplate: () => ipcRenderer.invoke("skins:exportTemplate")
};

contextBridge.exposeInMainWorld("api", api);
const nasApi: NasApi = {
  probe: (address) => ipcRenderer.invoke("nas:probe", address),
  login: (address, username, password) => ipcRenderer.invoke("nas:login", address, username, password),
  logout: () => ipcRenderer.invoke("nas:logout"),
  current: () => ipcRenderer.invoke("nas:current"),
  refresh: () => ipcRenderer.invoke("nas:refresh"),
  cacheInfo: () => ipcRenderer.invoke("nas:cacheInfo"),
  clearCache: () => ipcRenderer.invoke("nas:clearCache"),
  onConnection: (cb) => {
    const listener: Parameters<typeof ipcRenderer.on>[1] = (_event, value) => cb(value);
    ipcRenderer.on("nas:connection", listener);
    return () => ipcRenderer.removeListener("nas:connection", listener);
  },
  onActivity: (cb) => {
    const listener = (_event: Electron.IpcRendererEvent, value: Parameters<typeof cb>[0]) => cb(value);
    ipcRenderer.on("nas:activity", listener);
    return () => ipcRenderer.removeListener("nas:activity", listener);
  },
  setUnsaved: (value) => ipcRenderer.send("nas:unsaved", value),
  hasLegacyCopy: () => ipcRenderer.invoke("nas:hasLegacyCopy"),
  savedLogin: () => ipcRenderer.invoke("nas:savedLogin"),
  savedAccounts: () => ipcRenderer.invoke("nas:savedAccounts"),
  changePassword: (current, next) => ipcRenderer.invoke("nas:changePassword", current, next),
  getProfile: () => ipcRenderer.invoke("nas:getProfile"),
  updateProfile: (patch) => ipcRenderer.invoke("nas:updateProfile", patch),
  saveAppearance: (appearance) => ipcRenderer.invoke("nas:saveAppearance", appearance),
  openOffline: () => ipcRenderer.invoke("nas:openOffline"),
  sync: (direction) => ipcRenderer.invoke("nas:sync", direction),
  onStatus: (cb) => {
    const listener: Parameters<typeof ipcRenderer.on>[1] = (_event, value) => cb(value);
    ipcRenderer.on("nas:status", listener);
    return () => ipcRenderer.removeListener("nas:status", listener);
  },
  onRefreshRequired: (cb) => {
    const listener = () => cb();
    ipcRenderer.on("nas:refreshRequired", listener);
    return () => ipcRenderer.removeListener("nas:refreshRequired", listener);
  },
  onExpired: (cb) => {
    const listener = () => cb();
    ipcRenderer.on("nas:expired", listener);
    return () => ipcRenderer.removeListener("nas:expired", listener);
  },
  onNotice: (cb) => {
    const listener = (_event: unknown, message: string) => cb(message);
    ipcRenderer.on("nas:notice", listener);
    return () => ipcRenderer.removeListener("nas:notice", listener);
  },
  read: (operation, args) => ipcRenderer.invoke("nas:read", operation, args)
};
contextBridge.exposeInMainWorld("nasApi", nasApi);

const bookAi: BookAiApi = {
  author: (input) => ipcRenderer.invoke("book-ai:author", input),
  settings: () => ipcRenderer.invoke("book-ai:settings"),
  save: (settings, key) => ipcRenderer.invoke("book-ai:save", settings, key),
  test: (settings, key) => ipcRenderer.invoke("book-ai:test", settings, key),
  fill: (request) => ipcRenderer.invoke("book-ai:fill", request),
  onOutput: (callback) => {
    const listen: Parameters<typeof ipcRenderer.on>[1] = (_event, id, output) => callback(id, output);
    ipcRenderer.on("book-ai:output", listen);
    return () => { ipcRenderer.removeListener("book-ai:output", listen); };
  },
  cancel: (id) => ipcRenderer.send("book-ai:cancel", id)
};
contextBridge.exposeInMainWorld("bookAi", bookAi);
