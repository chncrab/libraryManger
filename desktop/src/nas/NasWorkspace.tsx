import { useEffect, useRef, useState, type FormEvent } from "react";
import type { NasConnection, NasSavedLogin } from "../../shared/nas";
import { loadStr, saveStr } from "../store";
import "./nas.css";

const ADDRESS_KEY = "nasAddress";

function Connect({ notice, onConnect, onBack, switchingAccount, beforeLogin }: {
  notice: string;
  onConnect: (connection: NasConnection) => void;
  onBack: () => Promise<void>;
  switchingAccount?: boolean;
  beforeLogin?: (address: string, username: string) => boolean | Promise<boolean>;
}) {
  const [address, setAddress] = useState(() => loadStr(ADDRESS_KEY, ""));
  const [username, setUsername] = useState("booklib");
  const [password, setPassword] = useState("");
  const [saved, setSaved] = useState<NasSavedLogin[]>([]);
  const editedLogin = useRef(false);
  const [busy, setBusy] = useState("");
  const [message, setMessage] = useState<{ text: string; error: boolean } | null>(
    notice ? { text: notice, error: true } : null
  );
  useEffect(() => {
    let active = true;
    void window.nasApi.savedAccounts().then((accounts) => {
      if (!active) return;
      setSaved(accounts);
      const [login] = accounts;
      if (!login) return;
      if (!editedLogin.current) {
        setAddress(login.address);
        setUsername(login.username);
      }
    }).catch(() => undefined);
    return () => { active = false; };
  }, []);

  let normalized = "";
  try {
    const input = address.trim();
    const lan = /^(?:localhost|\[[\da-f:]+\]|\d{1,3}(?:\.\d{1,3}){3}):\d+$/i.test(input);
    normalized = new URL(lan ? "http://" + input : input).origin;
  } catch { /* 地址尚未输完整 */ }
  const current = saved.findIndex((login) => login.username === username.trim() && login.address === normalized);
  const useSaved = current >= 0;

  async function login(event: FormEvent): Promise<void> {
    event.preventDefault();
    if (beforeLogin && !(await beforeLogin(normalized, username.trim()))) return;
    setBusy("正在登录…");
    setMessage(null);
    try {
      const result = await window.nasApi.login(address, username.trim(), password);
      if (!result.ok) {
        setMessage({ text: result.message, error: true });
        return;
      }
      saveStr(ADDRESS_KEY, result.value.address);
      onConnect(result.value);
    } catch {
      setMessage({ text: "无法登录，请检查连接后重试", error: true });
    } finally {
      setPassword("");
      setBusy("");
    }
  }

  async function probe(): Promise<void> {
    setBusy("正在测试连接…");
    setMessage(null);
    try {
      const result = await window.nasApi.probe(address);
      setMessage(result.ok
        ? { text: "服务可连接，可以登录", error: false }
        : { text: result.message, error: true });
    } catch {
      setMessage({ text: "服务连接失败", error: true });
    } finally {
      setBusy("");
    }
  }

  async function back(): Promise<void> {
    setBusy("正在返回…");
    try {
      await onBack();
    } catch {
      setMessage({ text: "无法更新 NAS 登录设置，请稍后再试", error: true });
    } finally {
      setBusy("");
    }
  }

  return (
    <div className="gate nas-connect">
      <form className="gate-in nas-connect-form" onSubmit={(event) => { void login(event); }}>
        <h1 className="gate-brand">{switchingAccount ? "切换 NAS 账号" : "连接 NAS"}</h1>
        {saved.length > 0 ? <label>已保存的账号
          <select value={useSaved ? current : ""} disabled={!!busy} onChange={(event) => {
            editedLogin.current = true;
            const value = event.target.value;
            const account = value === "" ? undefined : saved[Number(value)];
            if (account) setAddress(account.address);
            setUsername(account?.username || "");
            setPassword("");
          }}>
            <option value="">使用其他账号</option>
            {saved.map((login, index) => <option key={login.address + "\n" + login.username} value={index}>
              {login.nickname && login.nickname !== login.username ? `${login.nickname} (${login.username})` : login.username} · {login.address}
            </option>)}
          </select>
        </label> : null}
        <label>服务地址
          <input name="address" placeholder="192.168.1.10:18080 或 https://books.example.com" autoComplete="url"
            value={address} onChange={(event) => { editedLogin.current = true; setAddress(event.target.value); }}
            required disabled={!!busy} />
        </label>
        <label>账号
          <input name="username" autoComplete="username" value={username}
            onChange={(event) => { editedLogin.current = true; setUsername(event.target.value); }} required disabled={!!busy} />
        </label>
        <label>密码
          <input type="password" name="password" autoComplete="current-password" value={password}
            placeholder={useSaved ? "已保存，可直接登录" : undefined}
            onChange={(event) => setPassword(event.target.value)} required={!useSaved} disabled={!!busy} />
        </label>
        {busy || message ? <p className="gate-hint" role={message?.error ? "alert" : "status"}>{busy || message?.text}</p> : null}
        <div className="gate-acts">
          <button className="mini primary" disabled={!!busy} type="submit">登录</button>
          <button className="mini" disabled={!!busy || !address.trim()} type="button" onClick={() => { void probe(); }}>
            测试连接
          </button>
          <button className="mini" disabled={!!busy} type="button" onClick={() => { void back(); }}>
            {switchingAccount ? "返回当前账号" : "返回本地书库"}
          </button>
        </div>
      </form>
    </div>
  );
}


export default function NasWorkspace(props: Parameters<typeof Connect>[0]) {
  return <div className="app nas-app">
    <div className="window-titlebar-placeholder" aria-hidden="true" />
    <Connect {...props} />
  </div>;
}
