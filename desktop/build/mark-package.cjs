const fs = require("node:fs");
const path = require("node:path");

module.exports = async ({ appOutDir, packager, arch, electronPlatformName }) => {
  if (electronPlatformName !== "win32" || arch !== 1) return;
  const kind = process.env.BOOKLIB_PORTABLE_ARTIFACT === "1" ? "portable" : "installer";
  const marker = path.join("resources", "booklib-package.json");
  const files = [];
  function visit(directory, prefix = "") {
    for (const entry of fs.readdirSync(directory, { withFileTypes: true })) {
      const relative = prefix + entry.name;
      if (entry.isDirectory()) visit(path.join(directory, entry.name), relative + "/");
      else if (entry.isFile()) files.push(relative);
      else throw new Error("Unexpected link in app package: " + relative);
    }
  }
  if (kind === "portable") visit(appOutDir);
  const manifest = {
    kind, arch: "x64", version: packager.appInfo.version, executable: packager.appInfo.productFilename + ".exe",
    files: kind === "portable" ? [...new Set([...files, marker.replaceAll("\\", "/")])].sort() : undefined
  };
  fs.writeFileSync(path.join(appOutDir, marker), JSON.stringify(manifest) + "\n");
};
