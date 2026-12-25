export type NasEvent =
  | { type: "library:reviews-changed"; args: [] }
  | { type: "reviews:saveState" | "cats:changed" | "backup:changed" | "covers:batchProgress"; args: unknown[] };

export {
  COMMAND_REGISTRY,
  NAS_CACHEABLE_COMMANDS,
  NAS_DB_WRITE_COMMANDS,
  NAS_DEVICE_CHANNELS,
  NAS_EVENT_NAMES,
  NAS_PERSONAL_READ_COMMANDS,
  NAS_PERSONAL_WRITE_COMMANDS,
  NAS_READ_COMMANDS,
  checkCommandAccess,
  type CommandAccess,
  type CommandMeta
} from "./commandRegistry";
