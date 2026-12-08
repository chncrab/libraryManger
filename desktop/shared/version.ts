export type Version = [number, number, number];

/**
 * Matches stable versions only: an optional lowercase "v" followed by three
 * dot-separated numbers. Leading zeros are rejected unless the number is "0".
 */
const STABLE_VERSION_PATTERN = /^v?(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/;

function parsePart(value: string): number | null {
  const part = Number(value);
  return Number.isSafeInteger(part) ? part : null;
}

export function parseVersion(value: unknown): Version | null {
  if (typeof value !== "string") {
    return null;
  }

  const match = STABLE_VERSION_PATTERN.exec(value);
  if (match === null) {
    return null;
  }

  const major = parsePart(match[1]);
  const minor = parsePart(match[2]);
  const patch = parsePart(match[3]);
  if (major === null || minor === null || patch === null) {
    return null;
  }

  return [major, minor, patch];
}

export function compareVersion(left: Version, right: Version): number {
  for (let index = 0; index < 3; index += 1) {
    if (left[index] !== right[index]) {
      return left[index] < right[index] ? -1 : 1;
    }
  }

  return 0;
}

export function releaseVersion(value: unknown): string | undefined {
  const version = parseVersion(value);
  return version === null ? undefined : version.join(".");
}
