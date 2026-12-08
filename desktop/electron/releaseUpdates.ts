import { createHash } from "node:crypto";
import { createWriteStream } from "node:fs";
import { pipeline } from "node:stream/promises";
import { compareVersion, parseVersion, type Version } from "../shared/version";

const REPOSITORY = "chncrab/libraryManger";
export const RELEASES_PAGE = "https://github.com/" + REPOSITORY + "/releases";
const RELEASES_API = "https://api.github.com/repos/" + REPOSITORY + "/releases?per_page=30";
const DOWNLOAD_HOSTS = new Set(["github.com", "release-assets.githubusercontent.com", "objects.githubusercontent.com"]);

type GithubAsset = { name?: unknown; size?: unknown; state?: unknown; digest?: unknown; browser_download_url?: unknown };
type GithubRelease = { tag_name?: unknown; draft?: unknown; prerelease?: unknown; assets?: unknown };
type Fetcher = (url: string, init?: RequestInit) => Promise<Response>;

export interface InstallerAsset {
  url: string;
  sha256: string;
  size: number;
}

export interface PublishedVersions {
  latestClient?: string;
  latestServer?: string;
  installer?: InstallerAsset;
}

function uploadedAssets(value: unknown): GithubAsset[] {
  return Array.isArray(value)
    ? value.filter((asset) => asset && typeof asset === "object" && asset.state === "uploaded")
    : [];
}

export function publishedVersions(input: unknown): PublishedVersions {
  if (!Array.isArray(input)) throw new Error("GitHub 返回的发布列表格式有误");
  const releases: { parts: Version; tag: string; assets: GithubAsset[] }[] = [];
  for (const release of input as GithubRelease[]) {
    if (!release || release.draft !== false || release.prerelease !== false || typeof release.tag_name !== "string") continue;
    const parts = parseVersion(release.tag_name);
    if (parts) releases.push({ parts, tag: release.tag_name, assets: uploadedAssets(release.assets) });
  }
  releases.sort((a, b) => compareVersion(b.parts, a.parts));
  const versions: PublishedVersions = {};
  for (const { parts, tag, assets } of releases) {
    const version = parts.join(".");
    const clientName = `booklib-${version}-windows-x64-setup.exe`;
    const client = assets.find(({ name }) => name === clientName);
    if (!versions.latestClient && client) {
      versions.latestClient = version;
      const url = `${RELEASES_PAGE}/download/${tag}/${clientName}`;
      if (typeof client.size === "number" && Number.isSafeInteger(client.size) && client.size > 0 &&
          typeof client.digest === "string" && /^sha256:[a-f\d]{64}$/i.test(client.digest) &&
          client.browser_download_url === url) {
        versions.installer = { url, sha256: client.digest.slice(7).toLowerCase(), size: client.size };
      }
    }
    if (!versions.latestServer && assets.some(({ name }) => name === `booklib-server-${version}-linux-amd64.tar.gz`
      || name === `booklib-server-${version}-linux-arm64.tar.gz`)) {
      versions.latestServer = version;
    }
    if (versions.latestClient && versions.latestServer) break;
  }
  return versions;
}

export function newerVersion(latest: string | undefined, current: string): boolean {
  const a = parseVersion(latest);
  const b = parseVersion(current);
  return !!a && !!b && compareVersion(a, b) > 0;
}

export async function fetchPublishedVersions(fetcher: Fetcher): Promise<PublishedVersions> {
  const response = await fetcher(RELEASES_API, {
    headers: { Accept: "application/vnd.github+json", "User-Agent": "BookLib-Desktop" },
    redirect: "error",
    signal: AbortSignal.timeout(10_000)
  });
  if (!response.ok) {
    if (response.status === 403 || response.status === 429) throw new Error("GitHub 暂时限制了查询，请稍后再试");
    throw new Error(`GitHub 发布列表读取失败（HTTP ${response.status}）`);
  }
  return publishedVersions(await response.json());
}

async function installerResponse(url: string, fetcher: Fetcher): Promise<Response> {
  let address = new URL(url);
  const signal = AbortSignal.timeout(15 * 60_000);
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

export async function downloadVerifiedInstaller(asset: InstallerAsset, destination: string, fetcher: Fetcher): Promise<void> {
  const response = await installerResponse(asset.url, fetcher);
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
  await pipeline(verifiedBytes(), createWriteStream(destination, { flags: "wx" }));
}
