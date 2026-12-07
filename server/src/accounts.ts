import { randomBytes, randomUUID, scrypt, timingSafeEqual } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { CommandError } from "./requestError";

export type AccountRole = "admin" | "member";
export type AccountPermissions = { role: AccountRole; enabled: boolean };

interface Account extends AccountPermissions {
  id: string;
  username: string;
  salt: string;
  digest: string;
  libraryId?: string;
}

const OWNER = "owner";
const dummy = { salt: "4d582ae8fc64de18e230dfa433068aec3", digest: "0".repeat(64) };

function derive(password: string, salt: string): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    scrypt(password, Buffer.from(salt, "hex"), 32, (error, key) => error ? reject(error) : resolve(key));
  });
}

async function newSecret(password: string) {
  if (password.length < 12 || password.length > 512) throw new CommandError(400, "密码须为 12 至 512 个字符");
  const salt = randomBytes(16).toString("hex");
  return { salt, digest: (await derive(password, salt)).toString("hex") };
}

export async function openAccounts(root: string, ownerName: string, initialPassword: string) {
  const directory = path.join(root, ".accounts");
  fs.mkdirSync(directory, { recursive: true, mode: 0o700 });
  const file = path.join(directory, "accounts.json");
  let records: Account[] = [];
  let legacy = false;
  if (fs.existsSync(file)) {
    const stored = JSON.parse(fs.readFileSync(file, "utf8")) as (Omit<Account, keyof AccountPermissions> & Partial<AccountPermissions>)[];
    if (!Array.isArray(stored) || stored.some((entry) => !entry || typeof entry.username !== "string" ||
        !/^(?:owner|[a-f0-9-]{36})$/.test(entry.id) || !/^[a-f0-9]{32}$/.test(entry.salt) ||
        !/^[a-f0-9]{64}$/.test(entry.digest) || (entry.role !== undefined && !["admin", "member"].includes(entry.role)) ||
        (entry.enabled !== undefined && typeof entry.enabled !== "boolean")) || stored.filter((entry) => entry.id === OWNER).length !== 1 ||
        new Set(stored.map((entry) => entry.id)).size !== stored.length ||
        new Set(stored.map((entry) => entry.username)).size !== stored.length) {
      throw new Error("账号配置文件无效");
    }
    legacy = stored.some((entry) => entry.role === undefined || entry.enabled === undefined);
    records = stored.map((entry) => entry.id === OWNER
      ? { ...entry, role: "admin", enabled: true }
      : { ...entry, role: entry.role ?? "member", enabled: entry.enabled ?? true });
  }

  function save(next: Account[]): void {
    const temp = path.join(directory, randomUUID() + ".tmp");
    try {
      fs.writeFileSync(temp, JSON.stringify(next) + "\n", { mode: 0o600, flag: "wx" });
      fs.renameSync(temp, file);
      records = next;
    } finally { fs.rmSync(temp, { force: true }); }
  }

  if (!records.length) save([{
    id: OWNER, username: ownerName, libraryId: randomUUID(), role: "admin", enabled: true, ...await newSecret(initialPassword)
  }]);
  const owner = records.find((entry) => entry.id === OWNER)!;
  if (legacy || !owner.libraryId) save(records.map((entry) => entry === owner ? { ...owner, libraryId: owner.libraryId || randomUUID() } : entry));

  const find = (id: string) => records.find((entry) => entry.id === id);
  const view = ({ id, username, role, enabled }: Account) => ({ id, username, role, enabled, owner: id === OWNER });

  function editable(actorId: string, targetId: string): Account {
    const actor = find(actorId);
    if (!actor?.enabled || actor.role !== "admin") throw new CommandError(403, "需要管理员权限");
    if (targetId === OWNER || targetId === actorId) throw new CommandError(403, "无法修改初始管理员或当前账号");
    const target = find(targetId);
    if (!target) throw new CommandError(404, "找不到该账号");
    return target;
  }

  async function matches(account: Account | undefined, password: string): Promise<boolean> {
    const secret = account ?? dummy;
    const valid = timingSafeEqual(Buffer.from(secret.digest, "hex"), await derive(password, secret.salt));
    return !!account?.enabled && valid && records.includes(account);
  }

  return {
    owner: () => find(OWNER)!,
    get: find,
    view,
    list: () => records.map(view),
    isCurrent: (account: Account) => records.includes(account),
    libraryId: (account: Account) => account.libraryId || account.id,
    root: (account: Account) => account.id === OWNER ? root : path.join(directory, account.id),
    async authenticate(username: string, password: string): Promise<Account | undefined> {
      const account = records.find((entry) => entry.username === username);
      return await matches(account, password) ? account : undefined;
    },
    async register(username: string, password: string): Promise<void> {
      if (!/^[\p{L}\p{N}][\p{L}\p{N}_.-]{0,39}$/u.test(username)) {
        throw new CommandError(400, "账号须为 1 至 40 个字母、数字、汉字或 . _ -，并以字母、数字或汉字开头");
      }
      const secret = await newSecret(password);
      if (records.some((entry) => entry.username === username)) throw new CommandError(409, "这个账号已存在");
      if (records.length >= 128) throw new CommandError(429, "账户数量已达上限");
      save([...records, { id: randomUUID(), username, role: "member", enabled: true, ...secret }]);
    },
    async changePassword(id: string, current: string, next: string): Promise<void> {
      const account = records.find((entry) => entry.id === id);
      if (!account || !await matches(account, current)) throw new CommandError(403, "当前密码错误");
      const secret = await newSecret(next);
      if (!records.includes(account)) throw new CommandError(409, "密码已更新，请重试");
      save(records.map((entry) => entry === account ? { ...account, ...secret } : entry));
    },
    setPermissions(actorId: string, targetId: string, permissions: AccountPermissions, expected: AccountPermissions): boolean {
      const target = editable(actorId, targetId);
      if (target.role !== expected.role || target.enabled !== expected.enabled) {
        throw new CommandError(409, "该账号的权限已变化，请刷新列表后再编辑");
      }
      if (target.role === permissions.role && target.enabled === permissions.enabled) return false;
      save(records.map((entry) => entry === target ? { ...target, ...permissions } : entry));
      return true;
    },
    remove(actorId: string, targetId: string): void {
      const target = editable(actorId, targetId);
      save(records.filter((entry) => entry !== target));
    }
  };
}
