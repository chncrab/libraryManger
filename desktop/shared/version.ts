export interface ReleaseVersion {
  major: number;
  minor: number;
  patch: number;
  development?: number;
}

const RELEASE_VERSION =
  /^v?(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)(?:-dev\.(0|[1-9][0-9]*))?$/;

export function parseReleaseVersion(value: unknown): ReleaseVersion | null {
  if (typeof value !== "string") return null;

  const match = RELEASE_VERSION.exec(value);
  if (!match || match[0].length !== value.length) return null;

  const major = Number(match[1]);
  const minor = Number(match[2]);
  const patch = Number(match[3]);
  const development = match[4] === undefined ? undefined : Number(match[4]);

  if (
    !Number.isSafeInteger(major) ||
    !Number.isSafeInteger(minor) ||
    !Number.isSafeInteger(patch) ||
    (development !== undefined && !Number.isSafeInteger(development))
  ) {
    return null;
  }

  return development === undefined
    ? { major, minor, patch }
    : { major, minor, patch, development };
}

export function formatReleaseVersion(version: ReleaseVersion): string {
  const base = `${version.major}.${version.minor}.${version.patch}`;
  return version.development === undefined
    ? base
    : `${base}-dev.${version.development}`;
}

export function compareReleaseVersions(
  a: ReleaseVersion,
  b: ReleaseVersion,
): number {
  const base = a.major - b.major || a.minor - b.minor || a.patch - b.patch;
  if (base !== 0) return base;

  if (a.development === undefined) {
    return b.development === undefined ? 0 : 1;
  }
  if (b.development === undefined) return -1;
  return a.development - b.development;
}
