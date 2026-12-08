import { randomBytes, randomUUID, scrypt, timingSafeEqual } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { NAS_GRANTS, type NasAppearance, type NasGrants, type NasProfilePatch } from "../../desktop/shared/nas";
import { imageMime } from "./assets";
import { CommandError } from "./requestError";

export type AccountRole = "admin" | "member";
export type AccountPermissions = { role: AccountRole; enabled: boolean; grants: NasGrants };
export type LibrarySetup = { name: string; layout: "grid" | "table" };

interface Account extends AccountPermissions {
  id: string;
  username: string;
  nickname: string;
  salt: string;
  digest: string;
  libraryId?: string;
  bootstrap?: boolean;
  setup?: LibrarySetup;
  avatar?: string | null;
  appearance?: NasAppearance;
}

const defaultGrants: NasGrants = { reading: true, metadata: false, addBooks: false, deleteBooks: false };
const adminGrants: NasGrants = { reading: true, metadata: true, addBooks: true, deleteBooks: true };
export const AVATAR_LIMIT = 640 * 1024;

function accountName(value: string): string {
  if (typeof value !== "string" || !/^[\p{L}\p{N}][\p{L}\p{N}_.-]{0,39}$/u.test(value.trim())) {
    throw new CommandError(400, "账号须为 1 至 40 个字母、数字、汉字或 . _ -，并以字母、数字或汉字开头");
  }
  return value.trim();
}

function displayName(value: unknown): string {
  if (typeof value !== "string" || !value.trim() || value.trim().length > 48 || /[\u0000-\u001f]/.test(value)) {
    throw new CommandError(400, "昵称须为 1 至 48 个字符");
  }
  return value.trim();
}

function normalizeAvatar(value: unknown): string | null {
  if (value === null) return null;
  const match = typeof value === "string" && value.length <= AVATAR_LIMIT &&
    /^data:image\/(png|jpeg|gif|webp|bmp);base64,([A-Za-z0-9+/]+={0,2})$/.exec(value);
  if (!match) throw new CommandError(400, "请选择小于 480 KB 的 PNG、JPEG、GIF、WebP 或 BMP 图片");
  const bytes = Buffer.from(match[2], "base64");
  if (imageMime(bytes) !== "image/" + match[1] || bytes.toString("base64") !== match[2]) throw new CommandError(400, "头像图片无效");
  return value as string;
}

export function accountGrants(account: Account): NasGrants {
  return account.role === "admin" ? adminGrants : account.grants;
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

export async function openAccounts(root: string, configRoot: string, ownerName: string, initialPassword: string) {
  const legacyDirectory = path.join(root, ".accounts");
  const directory = path.join(configRoot, ".accounts");
  fs.mkdirSync(directory, { recursive: true, mode: 0o700 });
  const file = path.join(directory, "accounts.json");
  const legacyFile = path.join(legacyDirectory, "accounts.json");
  const marker = path.join(root, ".booklib-config-separated");
  const imported = file !== legacyFile && !fs.existsSync(file) && fs.existsSync(legacyFile);
  if (file !== legacyFile && !fs.existsSync(file) && fs.existsSync(marker)) {
    throw new Error("已有书库缺少原配置目录，请重新挂载 /config");
  }
  let records: Account[] = [];
  let legacy = false;
  const source = imported ? legacyFile : file;
  if (fs.existsSync(source)) {
    const stored = JSON.parse(fs.readFileSync(source, "utf8")) as (Omit<Account, keyof AccountPermissions> & Partial<AccountPermissions>)[];
    if (!Array.isArray(stored) || stored.some((entry) => !entry || typeof entry.username !== "string" ||
        !/^(?:owner|[a-f0-9-]{36})$/.test(entry.id) || !/^[a-f0-9]{32}$/.test(entry.salt) ||
        !/^[a-f0-9]{64}$/.test(entry.digest) || (entry.role !== undefined && !["admin", "member"].includes(entry.role)) ||
        (entry.enabled !== undefined && typeof entry.enabled !== "boolean")) || stored.filter((entry) => entry.id === OWNER).length !== 1 ||
        new Set(stored.map((entry) => entry.id)).size !== stored.length ||
        new Set(stored.map((entry) => entry.username)).size !== stored.length) {
      throw new Error("账号配置文件无效");
    }
    legacy = stored.some((entry) => entry.role === undefined || entry.enabled === undefined || !entry.nickname || !entry.grants);
    records = stored.map((entry) => ({ ...entry, nickname: entry.nickname || entry.username,
      role: entry.id === OWNER ? "admin" : entry.role ?? "member",
      enabled: entry.id === OWNER || (entry.enabled ?? true), grants: entry.grants || defaultGrants }));
  }

  function save(next: Account[]): void {
    const temp = path.join(directory, randomUUID() + ".tmp");
    try {
      fs.writeFileSync(temp, JSON.stringify(next) + "\n", { mode: 0o600, flag: "wx" });
      fs.renameSync(temp, file);
      records = next;
    } finally { fs.rmSync(temp, { force: true }); }
  }

  if (!records.length) {
    if (initialPassword.length < 12 || initialPassword.length > 512) {
      throw new Error("首次部署请设置至少 12 字符的 BOOKLIB_SETUP_CODE");
    }
    save([{
      id: OWNER, username: ownerName, nickname: ownerName, libraryId: randomUUID(), role: "admin", enabled: true,
      grants: adminGrants, bootstrap: true, ...await newSecret(initialPassword)
    }]);
  }
  const owner = records.find((entry) => entry.id === OWNER)!;
  if (imported || legacy || !owner.libraryId) save(records.map((entry) => entry === owner ? { ...owner, libraryId: owner.libraryId || randomUUID() } : entry));
  if (file !== legacyFile) {
    const identity = findOwnerLibraryId();
    if (!fs.existsSync(marker)) fs.writeFileSync(marker, identity + "\n", { flag: "wx", mode: 0o600 });
    else {
      const mounted = fs.readFileSync(marker, "utf8").trim();
      if (mounted !== identity && mounted !== "booklib configuration separated") {
        throw new Error("当前书库和配置不属于同一实例，请成对挂载 /data 与 /config");
      }
    }
  }

  function findOwnerLibraryId(): string {
    return records.find((entry) => entry.id === OWNER)!.libraryId!;
  }

  const find = (id: string) => records.find((entry) => entry.id === id);
  const profile = ({ nickname, avatar }: Account) => ({ nickname, avatar: avatar ?? null });
  const view = ({ id, username, nickname, avatar, role, enabled, grants }: Account) =>
    ({ id, username, nickname, hasAvatar: !!avatar, role, enabled, grants, owner: id === OWNER });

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
    profile,
    list: () => records.map(view),
    isCurrent: (account: Account) => records.includes(account),
    libraryId: (account: Account) => account.libraryId || account.id,
    async authenticate(username: string, password: string): Promise<Account | undefined> {
      const account = records.find((entry) => entry.username === username);
      return await matches(account, password) ? account : undefined;
    },
    async initialize(current: string, username: string, nickname: string, next: string, settings: LibrarySetup): Promise<void> {
      const owner = find(OWNER)!;
      if (owner.setup) throw new CommandError(409, "首次设置已完成");
      const name = accountName(username);
      const label = displayName(nickname);
      if (!await matches(owner, current)) throw new CommandError(403, owner.bootstrap ? "首次设置码错误" : "原管理员密码错误");
      const secret = !owner.bootstrap && next === "" ? {} : await newSecret(next);
      if (!records.includes(owner)) throw new CommandError(409, "首次设置已变化，请刷新");
      if (records.some((entry) => entry !== owner && entry.username === name)) throw new CommandError(409, "这个账号已存在");
      save(records.map((entry) => entry === owner ? { ...owner, ...secret, username: name, nickname: label, setup: settings, bootstrap: false } : entry));
    },
    async register(username: string, password: string, nickname: string, actorId: string): Promise<void> {
      username = accountName(username);
      nickname = displayName(nickname);
      const secret = await newSecret(password);
      const actor = find(actorId);
      if (!actor?.enabled || actor.role !== "admin") throw new CommandError(403, "需要管理员权限");
      if (records.some((entry) => entry.username === username)) throw new CommandError(409, "这个账号已存在");
      if (records.length >= 128) throw new CommandError(429, "账户数量已达上限");
      save([...records, { id: randomUUID(), username, nickname, role: "member", enabled: true, grants: defaultGrants, ...secret }]);
    },
    updateProfile(id: string, patch: NasProfilePatch) {
      const account = find(id);
      if (!account?.enabled) throw new CommandError(401, "请重新登录");
      if (!patch || typeof patch !== "object" || Array.isArray(patch)) throw new CommandError(400, "资料格式无效");
      const next = { ...account, nickname: patch.nickname === undefined ? account.nickname : displayName(patch.nickname),
        avatar: patch.avatar === undefined ? account.avatar : normalizeAvatar(patch.avatar) };
      save(records.map((entry) => entry === account ? next : entry));
      return profile(next);
    },
    saveAppearance(id: string, value: unknown): void {
      const account = find(id);
      if (!account?.enabled) throw new CommandError(401, "请重新登录");
      const appearance = value as Partial<NasAppearance> | null;
      const valid = (token: unknown) => typeof token === "string" && /^[a-zA-Z0-9:_-]{1,128}$/.test(token);
      if ((appearance?.theme !== "dark" && appearance?.theme !== "light") ||
          !valid(appearance.darkPreset) || !valid(appearance.lightPreset) || !valid(appearance.buttonStyle)) {
        throw new CommandError(400, "外观设置无效");
      }
      const { theme, darkPreset, lightPreset, buttonStyle } = appearance as NasAppearance;
      save(records.map((entry) => entry === account ? { ...account, appearance: { theme, darkPreset, lightPreset, buttonStyle } } : entry));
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
      if (target.role !== expected.role || target.enabled !== expected.enabled ||
          NAS_GRANTS.some((key) => target.grants[key] !== expected.grants[key])) {
        throw new CommandError(409, "该账号的权限已变化，请刷新列表后再编辑");
      }
      if (target.role === permissions.role && target.enabled === permissions.enabled &&
          NAS_GRANTS.every((key) => target.grants[key] === permissions.grants[key])) return false;
      save(records.map((entry) => entry === target ? { ...target, ...permissions } : entry));
      return true;
    },
    remove(actorId: string, targetId: string): void {
      const target = editable(actorId, targetId);
      save(records.filter((entry) => entry !== target));
    }
  };
}
