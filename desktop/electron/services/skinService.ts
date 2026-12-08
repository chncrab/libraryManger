import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import zlib from "node:zlib";
import {
  isValidSkinPackId,
  parseSkinManifest,
  type InstalledSkinPack,
  type SkinInstallResult,
  type SkinListResult
} from "../../shared/skins";

const MAX_ZIP_BYTES = 8 * 1024 * 1024;
const MAX_UNPACK_BYTES = 4 * 1024 * 1024;
const MAX_ENTRIES = 64;
const ALLOWED_EXTS = new Set([".json", ".css", ".md", ".txt", ".png", ".jpg", ".jpeg", ".webp", ".woff2"]);

interface PackMetaRecord {
  sourceKind: "zip" | "dir";
  installedAt: string;
}

interface ParsedFileEntry {
  relPath: string;
  data: Buffer;
}

interface SkinUploadEntry { path: string; data: string }

export function skinsRootOf(userDataDir: string): string {
  return path.join(userDataDir, "skins");
}

function normalizeEntryPath(raw: string): string | null {
  const s = raw.replace(/\\/g, "/").replace(/^\.\//, "");
  if (!s || s.startsWith("/") || /^[a-z]:/i.test(s)) return null;
  if (/[\x00-\x1f\x7f]/.test(s)) return null;
  const parts = s.split("/").filter(Boolean);
  if (parts.some((p) => p === "." || p === "..")) return null;
  return parts.join("/");
}

function isAllowedSkinFile(relPath: string): boolean {
  const base = path.posix.basename(relPath);
  if (!base || base === ".bookskin-meta.json") return false;
  const ext = path.posix.extname(base).toLowerCase();
  return ALLOWED_EXTS.has(ext);
}

/**
 * 纯 Node 内置 zlib 的轻量 ZIP 读取器（无外部依赖，兼容 asar 打包环境）。
 * 只支持 Store (0) 与 Deflate (8)，严格拦截加密包、超大体积与路径穿越。
 */
export function readZipEntries(buf: Buffer): ParsedFileEntry[] {
  if (buf.length > MAX_ZIP_BYTES) {
    throw new Error("压缩包体积过大（上限 8 MB）");
  }
  const minEocd = Math.max(0, buf.length - (65535 + 22));
  let eocdOffset = -1;
  for (let i = buf.length - 22; i >= minEocd; i--) {
    if (buf.readUInt32LE(i) === 0x06054b50) {
      const commentLen = buf.readUInt16LE(i + 20);
      if (i + 22 + commentLen === buf.length) {
        eocdOffset = i;
        break;
      }
    }
  }
  if (eocdOffset < 0) {
    throw new Error("无效的 ZIP 文件（未找到目录尾标记）");
  }

  const totalEntries = buf.readUInt16LE(eocdOffset + 10);
  const cdSize = buf.readUInt32LE(eocdOffset + 12);
  const cdOffset = buf.readUInt32LE(eocdOffset + 16);
  if (totalEntries > MAX_ENTRIES) {
    throw new Error(`皮肤包内文件数过多（最多允许 ${MAX_ENTRIES} 个）`);
  }
  if (cdOffset + cdSize > eocdOffset) {
    throw new Error("ZIP 中央目录边界异常");
  }

  const out: ParsedFileEntry[] = [];
  let cursor = cdOffset;
  let totalUncompressed = 0;

  for (let idx = 0; idx < totalEntries; idx++) {
    if (cursor + 46 > cdOffset + cdSize || buf.readUInt32LE(cursor) !== 0x02014b50) {
      throw new Error("ZIP 中央目录结构损坏");
    }
    const flags = buf.readUInt16LE(cursor + 8);
    if (flags & 0x0001) {
      throw new Error("不支持加密的 ZIP 皮肤包");
    }
    const method = buf.readUInt16LE(cursor + 10);
    const compSize = buf.readUInt32LE(cursor + 20);
    const uncompSize = buf.readUInt32LE(cursor + 24);
    const nameLen = buf.readUInt16LE(cursor + 28);
    const extraLen = buf.readUInt16LE(cursor + 30);
    const commentLen = buf.readUInt16LE(cursor + 32);
    const localOffset = buf.readUInt32LE(cursor + 42);

    const nameEnd = cursor + 46 + nameLen;
    if (nameEnd > cdOffset + cdSize) {
      throw new Error("ZIP 文件名越界");
    }
    const rawName = buf.subarray(cursor + 46, nameEnd).toString("utf8");
    cursor = nameEnd + extraLen + commentLen;

    if (rawName.endsWith("/") || rawName.endsWith("\\")) continue;
    const relPath = normalizeEntryPath(rawName);
    if (!relPath) {
      throw new Error(`检测到不安全的压缩包路径：${rawName}`);
    }
    if (uncompSize > MAX_UNPACK_BYTES || totalUncompressed + uncompSize > MAX_UNPACK_BYTES) {
      throw new Error("皮肤包解压后体积超出安全上限（4 MB）");
    }

    if (localOffset + 30 > buf.length || buf.readUInt32LE(localOffset) !== 0x04034b50) {
      throw new Error(`本地文件头损坏：${relPath}`);
    }
    const lNameLen = buf.readUInt16LE(localOffset + 26);
    const lExtraLen = buf.readUInt16LE(localOffset + 28);
    const dataStart = localOffset + 30 + lNameLen + lExtraLen;
    const dataEnd = dataStart + compSize;
    if (dataEnd > buf.length) {
      throw new Error(`压缩数据越界：${relPath}`);
    }

    const compressed = buf.subarray(dataStart, dataEnd);
    let data: Buffer;
    if (method === 0) {
      data = Buffer.from(compressed);
    } else if (method === 8) {
      data = zlib.inflateRawSync(compressed, { maxOutputLength: MAX_UNPACK_BYTES });
    } else {
      throw new Error(`不支持的 ZIP 压缩方式（${method}）：${relPath}`);
    }
    totalUncompressed += data.length;
    if (totalUncompressed > MAX_UNPACK_BYTES) {
      throw new Error("皮肤包解压后体积超出安全上限（4 MB）");
    }
    out.push({ relPath, data });
  }

  return out;
}

function stripCommonWrapperDir(entries: ParsedFileEntry[]): ParsedFileEntry[] {
  const hasRootManifest = entries.some((e) => e.relPath === "manifest.json");
  if (hasRootManifest) return entries;

  const topSegments = new Set(entries.map((e) => e.relPath.split("/")[0]).filter(Boolean));
  if (topSegments.size === 1) {
    const [prefix] = Array.from(topSegments);
    const stripped = entries
      .map((e) => ({
        relPath: e.relPath.startsWith(prefix + "/") ? e.relPath.slice(prefix.length + 1) : e.relPath,
        data: e.data
      }))
      .filter((e) => Boolean(e.relPath));
    if (stripped.some((e) => e.relPath === "manifest.json")) {
      return stripped;
    }
  }
  return entries;
}

function collectDirEntries(rootDir: string, prefix = "", acc: ParsedFileEntry[] = [], total = { bytes: 0 }): ParsedFileEntry[] {
  const items = fs.readdirSync(rootDir, { withFileTypes: true });
  for (const item of items) {
    if (item.name.startsWith(".") && item.name !== ".well-known") continue;
    const full = path.join(rootDir, item.name);
    const rel = prefix ? `${prefix}/${item.name}` : item.name;
    const lst = fs.lstatSync(full);
    if (lst.isSymbolicLink()) continue;
    if (lst.isDirectory()) {
      if (item.name === "node_modules" || item.name === ".git") continue;
      collectDirEntries(full, rel, acc, total);
    } else if (lst.isFile()) {
      if (acc.length >= MAX_ENTRIES) {
        throw new Error(`文件夹内文件数量超过上限（${MAX_ENTRIES}）`);
      }
      total.bytes += lst.size;
      if (total.bytes > MAX_UNPACK_BYTES) {
        throw new Error("皮肤文件夹总大小超过上限（4 MB）");
      }
      const normalized = normalizeEntryPath(rel);
      if (!normalized) throw new Error(`不安全的路径：${rel}`);
      acc.push({ relPath: normalized, data: fs.readFileSync(full) });
    }
  }
  return acc;
}

function readExistingMeta(packDir: string): PackMetaRecord | null {
  try {
    const raw = JSON.parse(fs.readFileSync(path.join(packDir, ".bookskin-meta.json"), "utf8")) as Partial<PackMetaRecord>;
    return {
      sourceKind: raw.sourceKind === "dir" ? "dir" : "zip",
      installedAt: typeof raw.installedAt === "string" ? raw.installedAt : new Date().toISOString()
    };
  } catch {
    return null;
  }
}

export function listInstalledSkins(userDataDir: string, safeMode = false): SkinListResult {
  const dir = skinsRootOf(userDataDir);
  const packs: InstalledSkinPack[] = [];
  const warnings: string[] = [];

  if (!fs.existsSync(dir)) {
    return { packs, warnings, safeMode, dir };
  }

  let entries: fs.Dirent[];
  try {
    entries = fs.readdirSync(dir, { withFileTypes: true });
  } catch (e) {
    return { packs, warnings: [`读取皮肤目录失败：${e instanceof Error ? e.message : String(e)}`], safeMode, dir };
  }

  for (const ent of entries) {
    if (!ent.isDirectory() || ent.name.startsWith(".tmp-")) continue;
    if (!isValidSkinPackId(ent.name)) {
      warnings.push(`已跳过非法皮肤目录名：${ent.name}`);
      continue;
    }
    const packDir = path.join(dir, ent.name);
    const manifestPath = path.join(packDir, "manifest.json");
    if (!fs.existsSync(manifestPath)) {
      warnings.push(`皮肤目录「${ent.name}」缺少 manifest.json，已跳过`);
      continue;
    }
    const meta = readExistingMeta(packDir);
    let statMtime = new Date().toISOString();
    try {
      statMtime = fs.statSync(manifestPath).mtime.toISOString();
    } catch {
      /* 使用当前时间兜底 */
    }
    const raw = fs.readFileSync(manifestPath, "utf8");
    const parsed = parseSkinManifest(raw, {
      sourceKind: meta?.sourceKind || "zip",
      installedAt: meta?.installedAt || statMtime
    });
    if (!parsed.ok) {
      warnings.push(`皮肤「${ent.name}」无效：${parsed.msg}`);
      continue;
    }
    if (parsed.pack.id !== ent.name) {
      warnings.push(`皮肤目录「${ent.name}」与清单 id「${parsed.pack.id}」不一致，已跳过`);
      continue;
    }
    packs.push(parsed.pack);
  }

  packs.sort((a, b) => a.name.localeCompare(b.name, "zh-CN") || a.id.localeCompare(b.id));
  return { packs, warnings, safeMode, dir };
}

export function installSkinFromPath(
  userDataDir: string,
  sourcePath: string,
  overwrite = false
): SkinInstallResult {
  const abs = path.resolve(sourcePath);
  if (!fs.existsSync(abs)) {
    return { ok: false, msg: "所选皮肤路径不存在" };
  }
  const st = fs.lstatSync(abs);
  let sourceKind: "zip" | "dir";
  let entries: ParsedFileEntry[];

  try {
    if (st.isFile()) {
      if (!/\.zip$/i.test(abs)) {
        return { ok: false, msg: "仅支持导入 .zip 压缩包或未压缩皮肤文件夹" };
      }
      sourceKind = "zip";
      const buf = fs.readFileSync(abs);
      entries = stripCommonWrapperDir(readZipEntries(buf));
    } else if (st.isDirectory()) {
      sourceKind = "dir";
      entries = stripCommonWrapperDir(collectDirEntries(abs));
    } else {
      return { ok: false, msg: "无法识别的选择项，请选择 .zip 文件或文件夹" };
    }
  } catch (e) {
    return { ok: false, msg: e instanceof Error ? e.message : String(e) };
  }

  const manifestEntry = entries.find((e) => e.relPath === "manifest.json");
  if (!manifestEntry) {
    return { ok: false, msg: "皮肤包根目录缺少 manifest.json" };
  }

  const installedAt = new Date().toISOString();
  const parsed = parseSkinManifest(manifestEntry.data.toString("utf8"), { sourceKind, installedAt });
  if (!parsed.ok) {
    return { ok: false, msg: parsed.msg };
  }

  const pack = parsed.pack;
  const skinsDir = skinsRootOf(userDataDir);
  fs.mkdirSync(skinsDir, { recursive: true });
  const targetDir = path.join(skinsDir, pack.id);
  if (path.dirname(path.resolve(targetDir)) !== path.resolve(skinsDir)) {
    return { ok: false, msg: "皮肤目标路径校验失败" };
  }

  if (fs.existsSync(targetDir) && !overwrite) {
    const existingManifest = path.join(targetDir, "manifest.json");
    let existingName = pack.id;
    let existingVersion = "";
    if (fs.existsSync(existingManifest)) {
      const prev = parseSkinManifest(fs.readFileSync(existingManifest, "utf8"), { sourceKind: "zip" });
      if (prev.ok) {
        existingName = prev.pack.name;
        existingVersion = prev.pack.version;
      }
    }
    return {
      ok: false,
      conflict: true,
      existingName,
      existingVersion,
      incomingName: pack.name,
      incomingVersion: pack.version,
      sourcePath: abs,
      msg: `已安装同名皮肤包「${existingName}」`
    };
  }

  const stageDir = path.join(skinsDir, `.tmp-${pack.id}-${Date.now()}`);
  try {
    fs.mkdirSync(stageDir, { recursive: true });
    const safeFiles = entries.filter((e) => isAllowedSkinFile(e.relPath));
    for (const file of safeFiles) {
      const outPath = path.resolve(stageDir, file.relPath);
      if (!outPath.startsWith(path.resolve(stageDir) + path.sep)) continue;
      fs.mkdirSync(path.dirname(outPath), { recursive: true });
      fs.writeFileSync(outPath, file.data);
    }
    const meta: PackMetaRecord = { sourceKind, installedAt };
    fs.writeFileSync(path.join(stageDir, ".bookskin-meta.json"), JSON.stringify(meta, null, 2), "utf8");

    if (fs.existsSync(targetDir)) {
      fs.rmSync(targetDir, { recursive: true, force: true });
    }
    fs.renameSync(stageDir, targetDir);
  } catch (e) {
    fs.rmSync(stageDir, { recursive: true, force: true });
    return { ok: false, msg: `写入皮肤包失败：${e instanceof Error ? e.message : String(e)}` };
  }

  return { ok: true, pack };
}

export function skinPackageFiles(sourcePath: string): SkinUploadEntry[] {
  const source = path.resolve(sourcePath);
  const files = fs.lstatSync(source).isDirectory() ? collectDirEntries(source) : readZipEntries(fs.readFileSync(source));
  return stripCommonWrapperDir(files).filter((file) => isAllowedSkinFile(file.relPath))
    .map((file) => ({ path: file.relPath, data: file.data.toString("base64") }));
}

export function installSkinUpload(userDataDir: string, upload: unknown, overwrite: boolean): SkinInstallResult {
  if (!Array.isArray(upload) || !upload.length || upload.length > MAX_ENTRIES) return { ok: false, msg: "皮肤文件数量无效" };
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "booklib-skin-"));
  try {
    let total = 0;
    for (const file of upload as Partial<SkinUploadEntry>[]) {
      if (typeof file?.path !== "string" || typeof file.data !== "string" ||
          normalizeEntryPath(file.path) !== file.path || !isAllowedSkinFile(file.path) || file.path.includes(":")) {
        return { ok: false, msg: "皮肤文件格式无效" };
      }
      const bytes = Buffer.from(file.data, "base64");
      total += bytes.length;
      if (total > MAX_UNPACK_BYTES || bytes.toString("base64") !== file.data) return { ok: false, msg: "皮肤文件无效或超过 4 MB" };
      const target = path.resolve(root, file.path);
      if (!target.startsWith(root + path.sep)) return { ok: false, msg: "皮肤文件路径无效" };
      fs.mkdirSync(path.dirname(target), { recursive: true });
      fs.writeFileSync(target, bytes, { flag: "wx" });
    }
    const result = installSkinFromPath(userDataDir, root, overwrite);
    return !result.ok && result.conflict ? { ...result, sourcePath: "" } : result;
  } catch {
    return { ok: false, msg: "无法写入皮肤包" };
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
}

export function uninstallSkin(userDataDir: string, packId: string): { ok: boolean; msg?: string } {
  if (!isValidSkinPackId(packId)) {
    return { ok: false, msg: "无效的皮肤包标识" };
  }
  const skinsDir = path.resolve(skinsRootOf(userDataDir));
  const targetDir = path.resolve(skinsDir, packId);
  if (path.dirname(targetDir) !== skinsDir) {
    return { ok: false, msg: "拒绝卸载目录外路径" };
  }
  if (!fs.existsSync(targetDir)) {
    return { ok: false, msg: "找不到该皮肤包，可能已被移除" };
  }
  fs.rmSync(targetDir, { recursive: true, force: true });
  return { ok: true };
}

const TEMPLATE_MANIFEST = {
  schemaVersion: 1,
  id: "bamboo-mist",
  name: "竹影晴岚（模板）",
  version: "1.0.0",
  author: "你的名字",
  description: "同时包含深浅主题与控件样式的示范包；可按需删去不需要的段，单独做主题或单独做控件",
  minAppVersion: "0.3.5",
  provides: {
    theme: {
      dark: {
        name: "竹影暮色",
        desc: "深青竹炭底配玉青强调色",
        tokens: {
          bg: "#111716",
          bg2: "#17201e",
          surfaceRaised: "#1d2825",
          surfaceSunken: "#0c1110",
          line: "#273733",
          line2: "#39504a",
          fg: "#e8efec",
          fg2: "#9fb2ab",
          fg3: "#6b7f78",
          acc: "#56b593",
          acc2: "#78cca8",
          accSoft: "rgba(86, 181, 147, 0.16)",
          accFg: "#0c1914"
        }
      },
      light: {
        name: "晴岚竹纸",
        desc: "淡青竹笺底配松绿印色",
        tokens: {
          bg: "#eef4f0",
          bg2: "#e3ece6",
          surfaceRaised: "#f6faf7",
          surfaceSunken: "#dde7e0",
          line: "#c7d6cc",
          line2: "#a8bead",
          fg: "#1e2923",
          fg2: "#4d5e55",
          fg3: "#7c8e84",
          acc: "#2c7a5b",
          acc2: "#216147",
          accSoft: "rgba(44, 122, 91, 0.12)",
          accFg: "#f5fbf8",
          paperGrain: false
        }
      }
    },
    controls: {
      name: "青瓷微弧",
      desc: "9px 圆角配温和边框与饱满主按钮",
      tokens: {
        ctrlR: "9px",
        ctrlSegR: "10px",
        ctrlPadX: "13px",
        ctrlChipR: "9px",
        ctrlShadow: "0 1px 2px rgba(0, 0, 0, 0.14)",
        ctrlShadowHover: "0 2px 6px rgba(0, 0, 0, 0.2)"
      }
    }
  }
};

const TEMPLATE_README = `# 藏书库皮肤与控件包制作说明

本目录是一份可直接导入测试的「主题 + 控件」组合模板，包含 \`manifest.json\`。
你可以直接修改本目录中的数值后，在「设置 → 皮肤 → 导入文件夹…」直接测试，或把本目录打包成 \`.zip\` 通过「安装皮肤包 (.zip)…」安装。

## 1. 三种制作方式（按需增删 \`provides\` 里的段落即可）

- **单独的主题包**：只保留 \`provides.theme\`（可只写 \`dark\`、只写 \`light\`，或两者都写），删掉 \`provides.controls\`。
- **单独的控件样式包**：只保留 \`provides.controls\`，删掉 \`provides.theme\`；安装后会随当前任意主题自动换色。
- **主题 + 控件组合包**：同时保留 \`provides.theme\` 与 \`provides.controls\`（如当前模板）。

## 2. 必填与常用字段说明

### \`manifest.json\` 顶层
- \`schemaVersion\`：固定填写 \`1\`。
- \`id\`：唯一英文标识（仅支持字母、数字、点、下划线、连字符，1～48 位，不可与内置名称重名）。
- \`name\` / \`version\` / \`author\` / \`description\`：在设置卡片中展示的名称与简介。

### \`provides.theme.dark.tokens\` / \`light.tokens\`
- **必填 4 项**：
  - \`bg\`（主画布背景，#rrggbb）
  - \`bg2\`（侧栏与顶栏背景，#rrggbb）
  - \`fg\`（主文字与窗口控件符号色，#rrggbb）
  - \`acc\`（主题强调色，如 \`#56b593\`）
- **推荐补充**（未填时宿主会自动基于上方 4 色推导兜底）：
  - \`surfaceRaised\`、\`surfaceSunken\`、\`line\`、\`line2\`、\`fg2\`、\`fg3\`、\`bg3\`、\`bg4\`、\`acc2\`、\`accSoft\`、\`accFg\`、\`accGrad\`、\`green\`、\`blue\`、\`red\`、\`maskBg\`
  - 浅色模式额外支持 \`paperGrain: true | false\`（是否保留宣纸细点纹理，默认不启用）。

### \`provides.controls.tokens\`
- \`ctrlR\` / \`ctrlSegR\` / \`ctrlChipR\`：按钮、分段切换器、筛选芯片圆角（如 \`"9px"\`、\`"999px"\`）。
- \`ctrlPadX\`：按钮左右留白（如 \`"13px"\`）。
- \`ctrlBg\` / \`ctrlBgHover\` / \`ctrlBorder\` / \`ctrlBorderHover\`：普通按钮底色与边框（支持 \`color-mix(...)\` 和 \`var(--acc)\`）。
- \`ctrlShadow\` / \`ctrlShadowHover\` / \`ctrlSegShadow\` / \`ctrlSegThumbShadow\`：控件投影。
- \`primaryBg\` / \`primaryBgHover\` / \`primaryBorder\` / \`primaryBorderHover\` / \`primaryFg\` / \`primaryShadow\`：主操作按钮自定义配色与投影。

## 3. 预留扩展接口（\`css\`）
- \`theme.dark\`、\`theme.light\` 与 \`controls\` 内均保留可选的 \`"css": "xxx.css"\` 字段定义；
- 当前版本出于界面稳定性仅生效声明式 JSON Token，暂不注入原始 CSS 文件，待后续版本开放自由 CSS 后即可直接启用。
`;

export function exportSkinTemplate(parentDir: string): { ok: boolean; dir?: string; msg?: string } {
  const base = path.resolve(parentDir);
  if (!fs.existsSync(base) || !fs.lstatSync(base).isDirectory()) {
    return { ok: false, msg: "请选择有效的目标文件夹" };
  }
  let target = path.join(base, "藏书库皮肤模板");
  let suffix = 2;
  while (fs.existsSync(target)) {
    target = path.join(base, `藏书库皮肤模板-${suffix}`);
    suffix++;
  }
  try {
    fs.mkdirSync(target, { recursive: true });
    fs.writeFileSync(path.join(target, "manifest.json"), JSON.stringify(TEMPLATE_MANIFEST, null, 2) + "\n", "utf8");
    fs.writeFileSync(path.join(target, "README.md"), TEMPLATE_README, "utf8");
    return { ok: true, dir: target };
  } catch (e) {
    return { ok: false, msg: `导出模板失败：${e instanceof Error ? e.message : String(e)}` };
  }
}
