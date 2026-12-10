import { spawnSync } from "node:child_process";

// Run the targets separately so each build writes the matching package-type marker.
for (const [target, portable] of [["nsis", "0"], ["zip", "1"]]) {
  const built = spawnSync(process.execPath, ["node_modules/electron-builder/cli.js", "--win", target, "--x64"], {
    env: { ...process.env, BOOKLIB_PORTABLE_ARTIFACT: portable }, stdio: "inherit"
  });
  if (built.error) throw built.error;
  if (built.status !== 0) process.exit(built.status ?? 1);
}
