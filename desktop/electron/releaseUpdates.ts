import { createHash } from "node:crypto";
import { createWriteStream } from "node:fs";
import { pipeline } from "node:stream/promises";
import { compareReleaseVersions, formatReleaseVersion, parseReleaseVersion, type ReleaseVersion } from "../shared/version";
import type { UpdateChannel, UpdatePackage } from "../shared/updates";

const REPOSITORY = "chncrab/libraryManger";
export const RELEASES_PAGE = "https://github.com/" + REPOSITORY + "/releases";
const DOWNLOAD_HOSTS = new Set(["github.com", "release-assets.githubusercontent.com", "objects.githubusercontent.com"]);

type GithubAsset = { name?: unknown; size?: unknown; state?: unknown; digest?: unknown; browser_download_url?: unknown };
type GithubRelease = { tag_name?: unknown; draft?: unknown; prerelease?: unknown; assets?: unknown };
type Fetcher = (url: string, init?: RequestInit) => Promise<Response>;

export interface InstallerAsset {
  url: string;
  sha256: string;
  size: number;
}

interface ClientRelease {
  version: string;
  installer?: InstallerAsset;
  portable?: InstallerAsset;
}

export interface PublishedVersions {
  clients: Partial<Record<UpdateChannel, ClientRelease>>;
  latestServer?: string;
}

export interface UpdateManifest extends PublishedVersions {
  schemaVersion: 1;
}

function record(value: unknown): Record<string, unknown> | undefined {
  return value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : undefined;
}

function uploadedAssets(value: unknown): GithubAsset[] {
  return Array.isArray(value)
    ? value.filter((asset) => asset && typeof asset === "object" && asset.state === "uploaded")
    : [];
}

function channelOf(version: ReleaseVersion | null): UpdateChannel {
  return version?.development === undefined ? "stable" : "development";
}

function assetName(version: string, kind: UpdatePackage): string {
  return `booklib-${version}-windows-x64${kind === "installer" ? "-setup.exe" : ".zip"}`;
}

function assetUrl(tag: string, version: string, kind: UpdatePackage): string {
  return `${RELEASES_PAGE}/download/${tag}/${assetName(version, kind)}`;
}

function installerAsset(asset: GithubAsset, url: string): InstallerAsset | undefined {
  if (typeof asset.size !== "number" || !Number.isSafeInteger(asset.size) || asset.size <= 0 ||
      typeof asset.digest !== "string" || !/^sha256:[a-f\d]{64}$/i.test(asset.digest) ||
      asset.browser_download_url !== url) return undefined;
  return { url, sha256: asset.digest.slice(7).toLowerCase(), size: asset.size };
}

export function publishedVersions(input: unknown): PublishedVersions {
  if (!Array.isArray(input)) throw new Error("GitHub 返回的发布列表格式有误");
  const releases: { parts: ReleaseVersion; tag: string; assets: GithubAsset[] }[] = [];
  for (const release of input as GithubRelease[]) {
    if (!release || release.draft !== false || typeof release.tag_name !== "string") continue;
    const parts = parseReleaseVersion(release.tag_name);
    if (parts && release.prerelease === (channelOf(parts) === "development")) {
      releases.push({ parts, tag: release.tag_name, assets: uploadedAssets(release.assets) });
    }
  }
  releases.sort((a, b) => compareReleaseVersions(b.parts, a.parts));
  const versions: PublishedVersions = { clients: {} };
  for (const { parts, tag, assets } of releases) {
    const version = formatReleaseVersion(parts);
    const channel = channelOf(parts);
    const findPackage = (kind: UpdatePackage) => {
      const asset = assets.find(({ name }) => name === assetName(version, kind));
      return asset && installerAsset(asset, assetUrl(tag, version, kind));
    };
    const installer = findPackage("installer");
    const portable = findPackage("portable");
    if (!versions.clients[channel] && assets.some(({ name }) =>
      name === assetName(version, "installer") || name === assetName(version, "portable"))) {
      versions.clients[channel] = { version, ...(installer && { installer }), ...(portable && { portable }) };
    }
    if (channel === "stable" && !versions.latestServer && assets.some(({ name }) =>
      name === `booklib-server-${version}-linux-amd64.tar.gz` || name === `booklib-server-${version}-linux-arm64.tar.gz`)) {
      versions.latestServer = version;
    }
    if (versions.clients.stable && versions.clients.development && versions.latestServer) break;
  }
  return versions;
}

export function selectClientUpdate(versions: PublishedVersions, current: string): { channel: UpdateChannel; update?: ClientRelease } {
  const installed = parseReleaseVersion(current);
  const channel = channelOf(installed);
  const candidate = versions.clients[channel];
  const latest = parseReleaseVersion(candidate?.version);
  return { channel, update: latest && installed && compareReleaseVersions(latest, installed) > 0 ? candidate : undefined };
}

export function parseUpdateManifest(input: unknown): UpdateManifest {
  const document = record(input);
  const clients = record(document?.clients);
  if (document?.schemaVersion !== 1 || !clients) throw new Error("版本清单格式无效");
  const manifest: UpdateManifest = { schemaVersion: 1, clients: {} };
  for (const channel of ["stable", "development"] as const) {
    if (clients[channel] === undefined) continue;
    const entry = record(clients[channel]);
    const parts = parseReleaseVersion(entry?.version);
    if (!parts || channelOf(parts) !== channel) throw new Error("版本清单的客户端通道无效");
    const version = formatReleaseVersion(parts);
    const release: ClientRelease = { version };
    for (const kind of ["installer", "portable"] as const) {
      if (entry?.[kind] === undefined) continue;
      const asset = record(entry[kind]);
      const url = asset?.url;
      if (!asset || (url !== assetUrl(`v${version}`, version, kind) && url !== assetUrl(version, version, kind))) {
        throw new Error("版本清单的更新包地址无效");
      }
      const digest = typeof asset.sha256 === "string" ? `sha256:${asset.sha256}` : undefined;
      release[kind] = installerAsset({ size: asset.size, digest, browser_download_url: url }, url);
      if (!release[kind]) throw new Error("版本清单的更新包校验信息无效");
    }
    manifest.clients[channel] = release;
  }
  if (document.latestServer !== undefined) {
    const parts = parseReleaseVersion(document.latestServer);
    if (!parts || channelOf(parts) !== "stable") throw new Error("版本清单的服务端版本无效");
    manifest.latestServer = formatReleaseVersion(parts);
  }
  if (!manifest.clients.stable && !manifest.clients.development && !manifest.latestServer) throw new Error("版本清单为空");
  return manifest;
}

export function mergeReleaseIntoManifest(previous: unknown, release: unknown): UpdateManifest {
  const manifest = parseUpdateManifest(previous);
  const next = publishedVersions([release]);
  const compare = (current: string | undefined, candidate: string) => {
    const installed = parseReleaseVersion(current);
    const offered = parseReleaseVersion(candidate);
    if (installed && offered && compareReleaseVersions(offered, installed) < 0) throw new Error("发行版本早于清单中的版本");
  };
  if (!next.clients.stable && !next.clients.development && !next.latestServer) throw new Error("该 Release 没有可发布的产物");
  for (const channel of ["stable", "development"] as const) {
    const client = next.clients[channel];
    if (!client) continue;
    if (!client.installer && !client.portable) throw new Error("该 Release 缺少可校验的 Windows 更新包");
    compare(manifest.clients[channel]?.version, client.version);
    const current = manifest.clients[channel];
    manifest.clients[channel] = current?.version === client.version
      ? { ...client, installer: client.installer ?? current.installer, portable: client.portable ?? current.portable }
      : client;
  }
  if (next.latestServer) {
    compare(manifest.latestServer, next.latestServer);
    manifest.latestServer = next.latestServer;
  }
  return manifest;
}

async function installerResponse(url: string, fetcher: Fetcher, signal: AbortSignal): Promise<Response> {
  let address = new URL(url);
  for (let redirects = 0; redirects < 5; redirects++) {
    if (address.protocol !== "https:" || address.username || address.password || address.port ||
        !DOWNLOAD_HOSTS.has(address.hostname)) {
      throw new Error("安装包下载地址无效");
    }
    const response = await fetcher(address.href, { signal, redirect: "manual" });
    if (response.status < 300 || response.status >= 400) return response;
    const location = response.headers.get("location");
    await response.body?.cancel();
    if (!location) throw new Error("安装包下载地址无效");
    address = new URL(location, address);
  }
  throw new Error("安装包重定向次数过多");
}

export async function downloadVerifiedInstaller(asset: InstallerAsset, destination: string, fetcher: Fetcher,
  options: { signal?: AbortSignal; progress?: (received: number) => void } = {}): Promise<void> {
  const timeout = AbortSignal.timeout(15 * 60_000);
  const signal = options.signal ? AbortSignal.any([timeout, options.signal]) : timeout;
  const response = await installerResponse(asset.url, fetcher, signal);
  if (!response.ok || !response.body) throw new Error(`安装包下载失败（HTTP ${response.status}）`);
  const reader = response.body.getReader();
  let length = 0;
  const hash = createHash("sha256");
  async function* verifiedBytes() {
    try {
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        length += value.length;
        if (length > asset.size) throw new Error("安装包大小与 GitHub 发布记录不符");
        hash.update(value);
        options.progress?.(length);
        yield value;
      }
      if (length !== asset.size || hash.digest("hex") !== asset.sha256) {
        throw new Error("安装包完整性校验失败，请重新下载");
      }
    } finally {
      await reader.cancel().catch(() => undefined);
      reader.releaseLock();
    }
  }
  await pipeline(verifiedBytes(), createWriteStream(destination, { flags: "wx" }), { signal });
}
