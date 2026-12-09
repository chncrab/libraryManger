import fs from "node:fs/promises";
import updates from "../dist-electron/electron/releaseUpdates.js";

const [releaseFile, previousFile, output] = process.argv.slice(2);
if (!releaseFile || !previousFile || !output || process.argv.length !== 5) {
  console.error("用法：node desktop/scripts/prepare-update-manifest.mjs <release.json> <原清单> <输出的 updates.json>");
  process.exit(1);
}

const readJson = async (file) => JSON.parse((await fs.readFile(file, "utf8")).replace(/^\uFEFF/, ""));

try {
  const [release, previous] = await Promise.all([readJson(releaseFile), readJson(previousFile)]);
  const manifest = updates.mergeReleaseIntoManifest(previous, release);
  await fs.writeFile(output, JSON.stringify(manifest, null, 2) + "\n", { flag: "wx" });
  console.log("已生成供审核的版本清单 " + output);
} catch (error) {
  console.error(error instanceof Error ? error.message : "生成版本清单失败");
  process.exitCode = 1;
}
