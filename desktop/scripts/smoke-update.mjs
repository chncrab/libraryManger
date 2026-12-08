import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import updates from "../dist-electron/electron/releaseUpdates.js";

const { RELEASES_PAGE, downloadVerifiedInstaller, fetchPublishedVersions, newerVersion, publishedVersions } = updates;
const payload = Buffer.from("synthetic installer fixture");
const sha256 = createHash("sha256").update(payload).digest("hex");
const makeAsset = (name, extra = {}) => ({ name, state: "uploaded", ...extra });
const release = (tag, assets, extra = {}) => ({ tag_name: tag, assets, draft: false, prerelease: false, ...extra });
const client = (number, extra = {}) => {
  const name = `booklib-${number}-windows-x64-setup.exe`;
  return makeAsset(name, { size: payload.length, digest: "sha256:" + sha256,
    browser_download_url: `${RELEASES_PAGE}/download/v${number}/${name}`, ...extra });
};

const releases = [
  release("v0.3.9", [client("0.3.9"), makeAsset("booklib-server-0.3.9-linux-amd64.tar.gz")]),
  release("v0.3.11", [client("0.3.11")], { draft: true }),
  release("v0.3.12", [client("0.3.12")], { prerelease: true }),
  release("v0.3.10", [client("0.3.10")])
];
const published = await fetchPublishedVersions(async () => Response.json(releases));
assert.equal(published.latestClient, "0.3.10");
assert.equal(published.latestServer, "0.3.9");
assert.ok(newerVersion(published.latestClient, "0.3.9"));
assert.equal(newerVersion("0.3.9", "0.3.9"), false);
assert.equal(newerVersion("0.3.9", "0.3.10"), false);
assert.equal(publishedVersions([release("v0.3.10", [client("0.3.10", { digest: null })])]).installer, undefined);
assert.equal(publishedVersions([release("v0.3.10", [client("0.3.10", { browser_download_url: "https://example.com/setup.exe" })])]).installer, undefined);
assert.equal(publishedVersions([release("v0.3.10-beta", [client("0.3.10")])]).latestClient, undefined);
await assert.rejects(fetchPublishedVersions(async () => new Response(null, { status: 429 })), /限制/);

const work = await fs.mkdtemp(path.join(os.tmpdir(), "booklib-update-test-"));
try {
  const asset = published.installer;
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
} finally {
  await fs.rm(work, { force: true, recursive: true });
}
console.log("更新冒烟通过：版本排序、客户端和服务端附件识别、安装包校验及下载域名验证");
