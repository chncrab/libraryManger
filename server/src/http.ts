import type { IncomingMessage, ServerResponse } from "node:http";
import { CommandError } from "./requestError";

export const BODY_LIMIT = 4096;
export const SESSION_TTL = 8 * 60 * 60 * 1000;

export function json(res: ServerResponse, status: number, value: unknown): void {
  res.writeHead(status, { "content-type": "application/json; charset=utf-8" });
  res.end(JSON.stringify(value));
}

export async function bodyJson(req: IncomingMessage, max = BODY_LIMIT): Promise<unknown> {
  if (!/^application\/json(?:\s*;|$)/i.test(req.headers["content-type"] || "")) {
    throw new CommandError(415, "书库请求需要 JSON");
  }
  if (Number(req.headers["content-length"]) > max) throw new CommandError(413, "请求过长");
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of req.iterator({ destroyOnReturn: false })) {
    const data = Buffer.from(chunk);
    size += data.length;
    if (size > max) throw new CommandError(413, "请求过长");
    chunks.push(data);
  }
  try { return JSON.parse(Buffer.concat(chunks).toString("utf8")); }
  catch { throw new CommandError(400, "请求内容无效"); }
}

export async function credentials(req: IncomingMessage): Promise<{ username: string; password: string }> {
  const value = await bodyJson(req) as { username?: unknown; password?: unknown } | null;
  if (typeof value?.username !== "string" || typeof value.password !== "string" ||
      value.username.length > 100 || value.password.length > 512) {
    throw new CommandError(400, "账号或密码格式无效");
  }
  return { username: value.username, password: value.password };
}
