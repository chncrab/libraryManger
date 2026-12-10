import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import updates from "../dist-electron/electron/releaseUpdates.js";
import catalog from "../dist-electron/electron/updateCatalog.js";

const { RELEASES_PAGE, downloadVerifiedInstaller, selectClientUpdate, publishedVersions, parseUpdateManifest, mergeReleaseIntoManifest } = updates;
const { UPDATE_MANIFEST_URL, createUpdateLookup } = catalog;
const payload = Buffer.from("synthetic installer fixture");
const sha256 = createHash("sha256").update(payload).digest("hex");
const makeAsset = (name, extra = {}) => ({ name, state: "uploaded", ...extra });
const release = (tag, assets, extra = {}) => ({ tag_name: tag, assets, draft: false, prerelease: false, ...extra });
const client = (number, extra = {}) => {
  const name = `booklib-${number}-windows-x64-setup.exe`;
  return makeAsset(name, { size: payload.length, digest: "sha256:" + sha256,
    browser_download_url: `${RELEASES_PAGE}/download/v${number}/${name}`, ...extra });
};
const portable = (number, extra = {}) => {
  const name = `booklib-${number}-windows-x64.zip`;
  return makeAsset(name, { size: payload.length, digest: "sha256:" + sha256,
    browser_download_url: `${RELEASES_PAGE}/download/v${number}/${name}`, ...extra });
};

const releases = [
  release("v0.3.9", [client("0.3.9"), makeAsset("booklib-server-0.3.9-linux-amd64.tar.gz")]),
  release("v0.3.11", [client("0.3.11")], { draft: true }),
  release("v0.3.12", [client("0.3.12")], { prerelease: true }),
  release("v0.3.12-dev.9", [client("0.3.12-dev.9")], { prerelease: true }),
  release("v0.3.12-dev.10", [client("0.3.12-dev.10"), makeAsset("booklib-server-0.3.12-dev.10-linux-amd64.tar.gz")], { prerelease: true }),
  release("v0.3.13-dev.1", [client("0.3.13-dev.1")]),
  release("v0.3.13-dev.2", [makeAsset("booklib-0.3.13-dev.2-windows-arm64-setup.exe")], { prerelease: true }),
  release("v0.3.10", [client("0.3.10")])
];
const published = publishedVersions(releases);
assert.equal(published.clients.stable?.version, "0.3.10");
assert.equal(published.clients.development?.version, "0.3.12-dev.10");
assert.equal(published.latestServer, "0.3.9");
assert.equal(selectClientUpdate(published, "0.3.9").update?.version, "0.3.10");
assert.equal(selectClientUpdate(published, "0.3.10").update, undefined);
assert.equal(selectClientUpdate(published, "0.3.11").update, undefined);
assert.equal(selectClientUpdate(published, "0.3.12-dev.9").update?.version, "0.3.12-dev.10");
assert.equal(selectClientUpdate(publishedVersions([releases[0]]), "0.3.8-dev.1").update, undefined);
assert.equal(selectClientUpdate(published, "0.3.12-dev.10").update, undefined);
for (const invalid of ["0.3.09", "0.3.9\n", "0.3.9-dev.01", "0.3.9-dev.9007199254740993"]) {
  assert.equal(selectClientUpdate(published, invalid).update, undefined);
}
assert.equal(publishedVersions([release("v0.3.10", [client("0.3.10", { digest: null })])]).clients.stable.installer, undefined);
assert.equal(publishedVersions([release("v0.3.10", [client("0.3.10", { browser_download_url: "https://example.com/setup.exe" })])]).clients.stable.installer, undefined);
assert.equal(publishedVersions([release("v0.3.10-beta", [client("0.3.10")])]).clients.stable, undefined);
const zipOnly = publishedVersions([release("v0.3.11", [portable("0.3.11")])]);
assert.equal(selectClientUpdate(zipOnly, "0.3.10").update?.version, "0.3.11");
assert.equal(selectClientUpdate(zipOnly, "0.3.10").update?.installer, undefined);
assert.ok(selectClientUpdate(zipOnly, "0.3.10").update?.portable);
const manifest = parseUpdateManifest({ schemaVersion: 1, ...published });
assert.deepEqual(manifest.clients, published.clients);
assert.throws(() => parseUpdateManifest({ ...manifest, schemaVersion: 2 }), /格式/);
assert.throws(() => parseUpdateManifest({ ...manifest, clients: { stable: published.clients.development } }), /通道/);
assert.throws(() => parseUpdateManifest({ ...manifest, clients: { stable: {
  ...published.clients.stable, installer: { ...published.clients.stable.installer, url: "https://example.org/fake.exe" }
} } }), /地址/);
assert.throws(() => parseUpdateManifest({ ...manifest, clients: { stable: {
  ...published.clients.stable, installer: { ...published.clients.stable.installer, sha256: "invalid" }
} } }), /校验/);
const nextDev = mergeReleaseIntoManifest(manifest, release("v0.3.12-dev.11", [
  client("0.3.12-dev.11"), portable("0.3.12-dev.11")
], { prerelease: true }));
assert.equal(nextDev.clients.development.version, "0.3.12-dev.11");
assert.deepEqual(nextDev.clients.stable, manifest.clients.stable);
assert.match(selectClientUpdate(nextDev, "0.3.12-dev.10").update?.portable.url, /dev\.11-windows-x64\.zip$/);
assert.equal(selectClientUpdate(nextDev, "0.3.9").update?.portable, undefined);
assert.deepEqual(parseUpdateManifest(nextDev), nextDev);
const stableZip = mergeReleaseIntoManifest(nextDev, release("v0.3.11", [client("0.3.11"), portable("0.3.11")]));
assert.match(selectClientUpdate(stableZip, "0.3.10").update?.portable.url, /0\.3\.11-windows-x64\.zip$/);
assert.match(selectClientUpdate(stableZip, "0.3.10").update?.installer.url, /setup\.exe$/);
assert.throws(() => parseUpdateManifest({ ...stableZip, clients: { stable: {
  ...stableZip.clients.stable, portable: stableZip.clients.stable.installer
} } }), /地址/);
assert.equal(nextDev.latestServer, manifest.latestServer);
assert.throws(() => mergeReleaseIntoManifest(nextDev, releases[4]), /早于/);
assert.throws(() => mergeReleaseIntoManifest(manifest, releases[1]), /没有可发布/);

const work = await fs.mkdtemp(path.join(os.tmpdir(), "booklib-update-test-"));
try {
  const cacheFile = path.join(work, "catalog.json");
  const minute = 60_000;
  let time = 1_800_000_000_000;
  let calls = 0;
  const etag = 'W/"update-meta-1"';
  let fetchManifest = ({ headers }) => {
    assert.equal(headers.has("If-None-Match"), false);
    return Response.json(manifest, { headers: { etag } });
  };
  const fetcher = async (url, init) => {
    calls++;
    assert.equal(url, UPDATE_MANIFEST_URL);
    assert.equal(init.redirect, "error");
    return fetchManifest(init);
  };
  let lookup = createUpdateLookup(cacheFile, fetcher, () => time);
  const results = await Promise.all([lookup(), lookup(true), lookup()]);
  assert.equal(calls, 1);
  assert.ok(results.every((result) => result.versions.clients.development.version === "0.3.12-dev.10" && result.checkedAt === time));
  assert.equal(JSON.parse(await fs.readFile(cacheFile, "utf8")).etag, etag);

  lookup = createUpdateLookup(cacheFile, fetcher, () => time);
  assert.equal((await lookup()).checkedAt, time);
  assert.equal(calls, 1);
  time += 2 * minute;
  fetchManifest = ({ headers }) => {
    assert.equal(headers.get("If-None-Match"), etag);
    return new Response(null, { status: 304 });
  };
  assert.equal((await lookup(true)).checkedAt, time);
  assert.equal(calls, 2);
  const lastCheck = time;

  time += 2 * minute;
  fetchManifest = () => new Response(null, { status: 429, headers: { "retry-after": "120" } });
  const stale = await lookup(true);
  assert.equal(stale.checkedAt, lastCheck);
  assert.equal(stale.versions.clients.stable.version, "0.3.10");
  assert.match(stale.message, /429/);
  time += minute;
  await lookup(true);
  assert.equal(calls, 3);
  time += minute;
  fetchManifest = () => new Response("x".repeat(16_385), { headers: { "content-length": "1" } });
  assert.equal((await lookup(true)).checkedAt, lastCheck);
  assert.equal(calls, 4);
  time += minute;
  fetchManifest = () => Response.json(nextDev);
  assert.equal((await lookup(true)).versions.clients.development.version, "0.3.12-dev.11");
  assert.equal(calls, 5);
  assert.equal(JSON.parse(await fs.readFile(cacheFile, "utf8")).checkedAt, time);

  const firstRun = await createUpdateLookup(path.join(work, "uncached.json"), async () => new Response(null, { status: 404 }))();
  assert.equal(firstRun.versions.clients.stable.version, "0.3.11");
  assert.equal(firstRun.checkedAt, undefined);
  assert.match(firstRun.message, /暂未发布/);

  const asset = selectClientUpdate(published, "0.3.12-dev.9").update?.installer;
  assert.ok(asset);
  const target = path.join(work, "verified.exe");
  const cdn = "https://release-assets.githubusercontent.com/fixture";
  await downloadVerifiedInstaller(asset, target, async (url, init) => {
    assert.equal(init.redirect, "manual");
    if (url === asset.url) return Response.redirect(cdn);
    assert.equal(url, cdn);
    return new Response(payload);
  });
  assert.deepEqual(await fs.readFile(target), payload);
  await assert.rejects(downloadVerifiedInstaller({ ...asset, sha256: "a".repeat(64) }, path.join(work, "wrong-hash.exe"),
    async () => new Response(payload)), /完整性校验失败/);
  await assert.rejects(downloadVerifiedInstaller({ ...asset, size: 1 }, path.join(work, "wrong-size.exe"),
    async () => new Response(payload)), /大小/);
  await assert.rejects(downloadVerifiedInstaller(asset, path.join(work, "wrong-origin.exe"), async (url) => {
    assert.equal(url, asset.url);
    return Response.redirect("https://example.com/untrusted.exe");
  }), /下载地址无效/);
  const stop = new AbortController();
  await assert.rejects(downloadVerifiedInstaller(asset, path.join(work, "cancelled.exe"),
    async () => new Response(payload), { signal: stop.signal, progress: () => stop.abort() }), /abort/i);
} finally {
  await fs.rm(work, { force: true, recursive: true });
}
console.log("更新冒烟通过：静态清单合并、持久缓存、ETag、限流等待、同通道选包及安装包校验");
