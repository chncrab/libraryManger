import fs from "node:fs";
import path from "node:path";
import type { BookRow, FieldDef } from "../../desktop/shared/types";

const MAX_IMAGE = 12 * 1024 * 1024;
const PNG = Buffer.from("89504e470d0a1a0a", "hex");

function validName(name: string): boolean {
  return name.length > 0 && Buffer.byteLength(name) <= 255 && name !== "." && name !== ".." &&
    !/[\\/:\u0000-\u001f]/.test(name);
}

function resource(name: string): string {
  return validName(name) ? Buffer.from(name).toString("base64url") : "";
}

export function imageMime(bytes: Buffer): string {
  const head = bytes.subarray(0, 12);
  if (head.subarray(0, 8).equals(PNG)) return "image/png";
  if (head[0] === 0xff && head[1] === 0xd8 && head[2] === 0xff) return "image/jpeg";
  if (/^GIF8[79]a/.test(head.toString("ascii"))) return "image/gif";
  if (head.toString("ascii", 0, 4) === "RIFF" && head.toString("ascii", 8, 12) === "WEBP") return "image/webp";
  if (head.toString("ascii", 0, 2) === "BM") return "image/bmp";
  return "";
}

export function withCover<T extends { cover: string }>(row: T): T {
  return { ...row, cover: resource(row.cover) };
}

export function bookAssets(book: BookRow, fields: FieldDef[]): BookRow {
  const custom = { ...book.custom };
  for (const field of fields) {
    if (field.type === "image" && custom[field.key]) {
      custom[field.key] = custom[field.key].map(resource).filter(Boolean);
    }
  }
  const editions = book.editions?.map((ed) => ({ ...ed, cover: resource(ed.cover || "") }));
  return { ...withCover(book), ...(editions ? { editions } : {}), custom };
}

type CoverContent = { etag: string; bytes: Buffer; type: string };
type CoverAsset = CoverContent | { etag: string; unchanged: true };

export function openAsset(coverDir: string, id: string): CoverContent | undefined;
export function openAsset(coverDir: string, id: string, previousTag: string | undefined): CoverAsset | undefined;
export function openAsset(coverDir: string, id: string, previousTag?: string): CoverAsset | undefined {
  if (!/^[A-Za-z0-9_-]{1,340}$/.test(id)) return;
  const name = Buffer.from(id, "base64url").toString("utf8");
  if (!validName(name) || resource(name) !== id) return;
  const file = path.join(coverDir, name);
  try {
    const root = fs.lstatSync(coverDir);
    const before = fs.lstatSync(file);
    if (!root.isDirectory() || !before.isFile() || before.size > MAX_IMAGE) return;
    const fd = fs.openSync(file, fs.constants.O_RDONLY | (fs.constants.O_NOFOLLOW || 0));
    try {
      const opened = fs.fstatSync(fd);
      const after = fs.lstatSync(coverDir);
      if (!after.isDirectory() || root.ino !== after.ino || root.dev !== after.dev ||
          !opened.isFile() || opened.ino !== before.ino || opened.dev !== before.dev || opened.size > MAX_IMAGE) return;
      // 包含文件身份和修改信息，换封面后即使文件名相同也会得到新标签。
      const etag = 'W/"' + [opened.dev, opened.ino, opened.size, opened.mtimeMs, opened.ctimeMs].join("-") + '"';
      if (previousTag === etag) return { etag, unchanged: true };
      const bytes = Buffer.alloc(opened.size);
      if (fs.readSync(fd, bytes, 0, bytes.length, 0) !== bytes.length) return;
      const type = imageMime(bytes);
      if (type) return { etag, bytes, type };
    } finally {
      fs.closeSync(fd);
    }
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code;
    if (code !== "ENOENT" && code !== "ELOOP") throw error;
  }
}
