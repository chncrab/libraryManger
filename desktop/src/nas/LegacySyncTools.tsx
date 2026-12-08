import { useEffect, useState } from "react";
import type { NasStatus, NasSyncDirection } from "../../shared/nas";

export interface LegacySyncOptions {
  status: NasStatus;
  admin: boolean;
  canWrite: boolean;
  start: (direction: NasSyncDirection) => Promise<void>;
  openCopy: () => Promise<string>;
}

export default function LegacySyncTools({ status, canWrite, start, openCopy }: LegacySyncOptions) {
  const [hasCopy, setHasCopy] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  useEffect(() => {
    if (!busy) void window.nasApi.hasLegacyCopy().then(setHasCopy).catch(() => undefined);
  }, [busy]);
  const blocked = busy || status === "syncing";
  return <section className="settings-sec">
    <div className="settings-sec-h"><b>旧版同步工具</b>
      <span className="dim">{hasCopy ? "已找到此账号的本地副本。" : "此账号还没有本地副本。运行同步时可从已有本地书库创建。"}</span>
    </div>
    <div className="settings-row">
      {([
        ["auto", "自动同步"],
        ["push", "本地同步到 NAS"],
        ["pull", "NAS 同步到本地"]
      ] as const).map(([direction, label]) => <button type="button" className="mini" key={direction}
        disabled={blocked || status === "offline" || !canWrite} onClick={async () => {
          setBusy(true);
          try { await start(direction); }
          finally { setBusy(false); }
        }}>{label}</button>)}
      {hasCopy ? <button type="button" className="mini" disabled={blocked} onClick={async () => {
        setBusy(true);
        try { setError(await openCopy()); }
        catch { setError("无法打开本地副本"); }
        finally { setBusy(false); }
      }}>打开本地副本</button> : null}
    </div>
    {error ? <p role="alert">{error}</p> : null}
  </section>;
}
