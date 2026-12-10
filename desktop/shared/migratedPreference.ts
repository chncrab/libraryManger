/**
 * Resolves a preference value, preferring the current (new) source and falling
 * back to a legacy source, persisting the legacy value when it is adopted.
 *
 * The legacy value stays the effective result regardless of whether `persist`
 * succeeds, so a failed write leaves the legacy data readable on disk and the
 * caller can keep using it until a later migration succeeds.
 *
 * Inputs are never mutated and nothing is deleted.
 */
export function migratedPreference<T>(
  current: T | undefined,
  readLegacy: () => T | undefined,
  persist: (value: T) => boolean
): T | undefined {
  if (current !== undefined) {
    return current;
  }

  const legacy = readLegacy();
  if (legacy === undefined) {
    return undefined;
  }

  persist(legacy);
  return legacy;
}
