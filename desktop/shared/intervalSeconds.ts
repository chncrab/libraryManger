export const MIN_INTERVAL_SECONDS = 2;
export const DEFAULT_INTERVAL_SECONDS = 3;
export const MAX_INTERVAL_SECONDS = 3600;

export function parseIntervalSeconds(value: unknown): number | undefined {
  // Backward compatibility: missing value falls back to the default interval.
  if (value === undefined) {
    return DEFAULT_INTERVAL_SECONDS;
  }

  let seconds: number;

  if (typeof value === "number") {
    seconds = value;
  } else if (typeof value === "string") {
    const trimmed = value.trim();
    if (!/^\d+$/.test(trimmed)) {
      return undefined;
    }
    seconds = Number(trimmed);
  } else {
    return undefined;
  }

  if (!Number.isInteger(seconds)) {
    return undefined;
  }

  if (seconds < MIN_INTERVAL_SECONDS || seconds > MAX_INTERVAL_SECONDS) {
    return undefined;
  }

  return seconds;
}
