import { app, safeStorage } from "electron";
import { randomUUID } from "node:crypto";
import fs from "node:fs";
import path from "node:path";

interface SavedNasLogin {
  address: string;
  username: string;
  encrypted: string;
  resume: boolean;
  nickname?: string;
}

const loginFile = () => path.join(app.getPath("userData"), "nas-login.json");

function valid(saved: Partial<SavedNasLogin> | null): saved is SavedNasLogin {
  return typeof saved?.address === "string" && !!saved.address && saved.address.length <= 512 &&
    typeof saved.username === "string" && !!saved.username && saved.username.length <= 100 &&
    typeof saved.encrypted === "string" && /^[A-Za-z0-9+/]{8,4096}={0,2}$/.test(saved.encrypted) &&
    typeof saved.resume === "boolean";
}

function readLogins(): SavedNasLogin[] {
  try {
    const saved = JSON.parse(fs.readFileSync(loginFile(), "utf8")) as (Partial<SavedNasLogin> & { others?: unknown }) | null;
    const history = saved?.others;
    if (!valid(saved)) return [];
    return [saved, ...(Array.isArray(history) ? history.filter(valid) : [])].slice(0, 30);
  } catch {
    return [];
  }
}

export function readNasLogin(address?: string, username?: string): SavedNasLogin | undefined {
  const logins = readLogins();
  return address ? logins.find((saved) => saved.address === address && saved.username === username) : logins[0];
}

export function savedNasAccounts() {
  return readLogins().map(({ address, username, nickname }) => ({ address, username, nickname }));
}

function store(saved: SavedNasLogin, others: SavedNasLogin[]): void {
  const file = loginFile();
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const temporary = path.join(path.dirname(file), ".nas-login-" + randomUUID() + ".tmp");
  try {
    const first = { address: saved.address, username: saved.username, nickname: saved.nickname, encrypted: saved.encrypted, resume: saved.resume };
    const history = others.slice(0, 29).map(({ address, username, nickname, encrypted }) => ({ address, username, nickname, encrypted, resume: false }));
    fs.writeFileSync(temporary, JSON.stringify({ ...first, others: history }) + "\n", { flag: "wx", mode: 0o600 });
    fs.renameSync(temporary, file);
  } finally {
    fs.rmSync(temporary, { force: true });
  }
}

function canEncrypt(): boolean {
  return process.platform === "win32" && safeStorage.isEncryptionAvailable();
}

export function rememberNasLogin(address: string, username: string, password: string, nickname?: string): void {
  if (!canEncrypt()) throw new Error("Windows 加密存储不可用");
  const encrypted = safeStorage.encryptString(JSON.stringify({ address, username, password })).toString("base64");
  const others = readLogins().filter((saved) => saved.address !== address || saved.username !== username);
  store({ address, username, nickname, encrypted, resume: true }, others);
}

export function rememberNasNickname(address: string, username: string, nickname: string): void {
  const matches = (saved: SavedNasLogin) => saved.address === address && saved.username === username;
  const logins = readLogins();
  if (!logins.some(matches)) return;
  const [top, ...others] = logins.map((saved) => matches(saved) ? { ...saved, nickname } : saved);
  store(top, others);
}

export function nasLoginPassword(saved: SavedNasLogin): string {
  if (!canEncrypt()) throw new Error("Windows 加密存储不可用");
  const secret = JSON.parse(safeStorage.decryptString(Buffer.from(saved.encrypted, "base64"))) as {
    address?: string; username?: string; password?: string;
  } | null;
  if (secret?.address !== saved.address || secret.username !== saved.username ||
      typeof secret.password !== "string" || !secret.password || secret.password.length > 512) {
    throw new Error("保存的密码与此 NAS 登录不匹配");
  }
  return secret.password;
}

export function disableNasResume(): void {
  const [saved, ...others] = readLogins();
  if (saved?.resume) store({ ...saved, resume: false }, others);
}
