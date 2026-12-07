import { createHash, randomBytes } from "node:crypto";
import type { IncomingMessage, ServerResponse } from "node:http";
import type { AccountPermissions, openAccounts } from "./accounts";
import { bodyJson, json, SESSION_TTL } from "./http";
import { CommandError } from "./requestError";
import { accountPage, accountScript, accountStyles } from "./webPage";

type Accounts = Awaited<ReturnType<typeof openAccounts>>;
type Account = ReturnType<Accounts["owner"]>;
type Session = { accountId: string; expiry: number };
const digest = (value: string) => createHash("sha256").update(value).digest("hex");

function webOrigin(req: IncomingMessage): URL {
  const origin = req.headers.origin;
  const host = req.headers.host;
  if (origin && host) {
    try {
      const parsed = new URL(origin);
      if (["http:", "https:"].includes(parsed.protocol) && origin === parsed.origin &&
          origin === new URL(parsed.protocol + "//" + host).origin) return parsed;
    } catch { /* Invalid origins are rejected below. */ }
  }
  throw new CommandError(403, "请从当前服务的网页提交请求");
}

function permissions(value: unknown): AccountPermissions {
  const fields = value as Partial<AccountPermissions> | null;
  if ((fields?.role !== "admin" && fields?.role !== "member") || typeof fields.enabled !== "boolean") {
    throw new CommandError(400, "角色或登录状态无效");
  }
  return { role: fields.role, enabled: fields.enabled };
}

export function createWebAccounts(accounts: Accounts, authenticate: (req: IncomingMessage) => Promise<Account>,
  registrationOpen: () => boolean, changed: (accountId: string, removed: boolean) => void) {
  const sessions = new Map<string, Session>();
  const cookie = "booklib_web_" + digest(accounts.libraryId(accounts.owner())).slice(0, 12);
  function sessionKey(req: IncomingMessage): string {
    for (const field of (req.headers.cookie || "").split(";")) {
      const candidate = field.trim();
      if (!candidate.startsWith(cookie + "=")) continue;
      const token = candidate.slice(cookie.length + 1);
      if (/^[A-Za-z0-9_-]{43}$/.test(token)) return digest(token);
    }
    return "";
  }

  function setCookie(res: ServerResponse, value: string, origin: URL, maxAge: number): void {
    res.setHeader("set-cookie", cookie + "=" + value + "; Path=/web; HttpOnly; SameSite=Strict; Max-Age=" + maxAge +
      (origin.protocol === "https:" ? "; Secure" : ""));
  }

  function current(req: IncomingMessage): Account | undefined {
    const key = sessionKey(req);
    const session = sessions.get(key);
    const account = session && accounts.get(session.accountId);
    if (session && session.expiry > Date.now() && account?.enabled) return account;
    if (session) sessions.delete(key);
    return undefined;
  }

  function admin(req: IncomingMessage): Account {
    const account = current(req);
    if (!account) throw new CommandError(401, "请先登录");
    if (account.role !== "admin") throw new CommandError(403, "需要管理员权限");
    return account;
  }

  function revoke(accountId: string): void {
    for (const [key, session] of sessions) if (session.accountId === accountId) sessions.delete(key);
  }

  function prune(): void {
    const now = Date.now();
    for (const [key, session] of sessions) if (session.expiry <= now) sessions.delete(key);
  }

  return {
    revoke,
    prune,
    async handle(req: IncomingMessage, res: ServerResponse, route: string): Promise<boolean> {
      if (req.method === "GET") {
        if (route === "/" || route === "/register" || route === "/admin") {
          res.writeHead(200, {
            "content-type": "text/html; charset=utf-8",
            "content-security-policy": "default-src 'none'; script-src 'self'; style-src 'self'; connect-src 'self'; form-action 'none'; frame-ancestors 'none'; base-uri 'none'",
            "referrer-policy": "same-origin"
          }).end(accountPage);
          return true;
        }
        if (route === "/account.js" || route === "/account.css") {
          const script = route.endsWith(".js");
          res.writeHead(200, { "content-type": script ? "text/javascript; charset=utf-8" : "text/css; charset=utf-8" })
            .end(script ? accountScript : accountStyles);
          return true;
        }
      }
      if (!route.startsWith("/web/")) return false;
      if (route === "/web/session") {
        if (req.method === "GET") {
          const account = current(req);
          json(res, 200, { account: account ? accounts.view(account) : null, registrationOpen: registrationOpen() });
          return true;
        }
        if (req.method === "POST") {
          const origin = webOrigin(req);
          const account = await authenticate(req);
          if (!accounts.isCurrent(account)) throw new CommandError(401, "账号已变化，请重新登录");
          prune();
          sessions.delete(sessionKey(req));
          if (sessions.size >= 128) throw new CommandError(429, "网页会话过多，请稍后重试");
          const token = randomBytes(32).toString("base64url");
          sessions.set(digest(token), { accountId: account.id, expiry: Date.now() + SESSION_TTL });
          setCookie(res, token, origin, SESSION_TTL / 1000);
          json(res, 200, { account: accounts.view(account) });
          return true;
        }
        if (req.method === "DELETE") {
          const origin = webOrigin(req);
          sessions.delete(sessionKey(req));
          setCookie(res, "", origin, 0);
          json(res, 200, { ok: true });
          return true;
        }
        throw new CommandError(405, "不支持这个请求方法");
      }
      if (route === "/web/accounts" && req.method === "GET") {
        admin(req);
        json(res, 200, { accounts: accounts.list() });
        return true;
      }
      const id = /^\/web\/accounts\/(owner|[a-f0-9-]{36})$/.exec(route)?.[1];
      if (!id) throw new CommandError(404, "找不到请求的资源");
      webOrigin(req);
      const actor = admin(req);
      if (req.method === "PATCH") {
        const value = await bodyJson(req) as { permissions?: unknown; expected?: unknown } | null;
        const updated = permissions(value?.permissions);
        const expected = permissions(value?.expected);
        if (admin(req).id !== actor.id) throw new CommandError(401, "请重新登录");
        if (accounts.setPermissions(actor.id, id, updated, expected)) {
          revoke(id);
          changed(id, false);
        }
        json(res, 200, { ok: true });
        return true;
      }
      if (req.method === "DELETE") {
        accounts.remove(actor.id, id);
        revoke(id);
        changed(id, true);
        json(res, 200, { ok: true });
        return true;
      }
      throw new CommandError(405, "不支持这个请求方法");
    }
  };
}
