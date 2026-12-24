export type NasEvent =
  | { type: "library:reviews-changed"; args: [] }
  | { type: "reviews:saveState" | "cats:changed" | "backup:changed" | "covers:batchProgress"; args: unknown[] };

export const NAS_READ_COMMANDS = new Set([
  "books:activity", "books:trash", "books:isbnMatches", "books:legacyIsbns",
  "books:list", "books:fieldSuggestions", "books:get", "books:facets", "books:countries", "books:newOptions",
  "series:avg", "series:list", "series:books", "series:review", "read:timeline", "read:stats",
  "series:readingOrder", "read:history", "read:recommendations", "read:annual", "read:home", "read:analytics", "read:analyticsDetails", "authors:works",
  "notes:list", "notes:get", "notes:byReview", "notes:forBook", "notes:forReading",
  "authors:list", "authors:profile", "authors:previewMerge",
  "reviews:list", "reviews:read", "reviews:search", "reviews:fileName", "reviews:dirInfo",
  "cats:tree", "fields:list", "settings:get", "views:list", "data:info",
  "covers:detail", "covers:thumb", "covers:queue", "covers:batchState",
  "backup:list", "backup:getConfig", "files:chunk"
]);

export const NAS_DEVICE_CHANNELS = new Set([
  "app:windowTheme", "app:isMaximized", "app:saveAnnualPng", "startup:open",
  "library:recent", "library:choose", "library:open", "library:default", "library:defaultPath", "library:forgetRecent"
]);
