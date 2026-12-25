import { useEffect, useRef, useState } from "react";
import api from "../api";
import type { RecentItem, RecentStore, RecentTab } from "../recentStore";
import ModalDialog from "./ModalDialog";
import Confirm from "./Confirm";
import "./activity.css";

export type Panel = "recent" | "history" | "trash";
const titles = { recent: "最近访问", history: "操作历史", trash: "回收站" };
const types = { book: "书目", series: "系列", author: "作者", review: "书评" };
function elapsed(time: number) {
  const minutes = Math.floor((Date.now() - time) / 60000);
  if (minutes < 1) return "刚刚";
  if (minutes < 60) return minutes + " 分钟前";
  if (minutes < 1440) return Math.floor(minutes / 60) + " 小时前";
  return new Date(time).toLocaleDateString();
}

export function ActivityPanel({ panel, store, close, open, changed, reviewIds }: {
  panel: Panel; store: RecentStore; close: () => void;
  open: (item: RecentItem) => Promise<void>; changed: () => void; reviewIds: Set<string>;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const [tab, setTab] = useState<RecentTab>("browse");
  const [kind, setKind] = useState("");
  const [paused, setPaused] = useState(store.paused);
  const [items, setItems] = useState(() => store.list(tab));
  const [history, setHistory] = useState<Awaited<ReturnType<typeof api.activity>>>([]);
  const [trash, setTrash] = useState<Awaited<ReturnType<typeof api.trash>>>([]);
  const [error,setError] = useState("");
  const [busy,setBusy] = useState(false);
  const [confirmState, setConfirmState] = useState<{ text: string; okText: string; danger?: boolean; onOk: () => void } | null>(null);
  const visible = items.filter(item => (!kind || item.kind === kind) && (item.kind !== "review" || reviewIds.has(item.id)));
  async function load() {
    if (panel === "history") setHistory(await api.activity());
    if (panel === "trash") setTrash(await api.trash());
  }
  async function run(action: () => Promise<unknown>, refresh = true) {
    if (busy) return;
    setBusy(true);
    setError("");
    try {
      await action();
      if (refresh) {
        changed();
        await load();
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally { setBusy(false); }
  }
  useEffect(() => {
    void run(load,false);
  }, []);
  const undo = history.find(row => !row.undone);
  const redo = history.filter(row => row.undone).at(-1);
  const empty = panel === "history" ? !history.length : panel === "trash" ? !trash.length : !visible.length;
  return <>
    <ModalDialog ref={ref} className="activity-panel" aria-label={titles[panel]} dismissible={!busy && !confirmState} onClose={close}>
    <section>
      <header onPointerDown={event => {
        const dialog = ref.current;
        if (!dialog || event.button !== 0 || (event.target as HTMLElement).closest("button")) return;
        const header = event.currentTarget;
        const {left, top, width, height} = dialog.getBoundingClientRect();
        const dx = event.clientX - left;
        const dy = event.clientY - top;
        header.setPointerCapture(event.pointerId);
        header.onpointermove = move => {
          dialog.style.margin = "0";
          dialog.style.left = Math.max(0, Math.min(innerWidth - width, move.clientX - dx)) + "px";
          dialog.style.top = Math.max(0, Math.min(innerHeight - height, move.clientY - dy)) + "px";
        };
        header.onlostpointercapture = () => { header.onpointermove = null; };
      }}><strong>{titles[panel]}</strong><button className="mini" disabled={busy} onClick={close} aria-label="关闭">×</button></header>
      {panel === "recent" && <nav>
        {(["browse","edit"] as const).map(value => <button key={value} className={"mini" + (tab===value ? " primary" : "")}
          onClick={() => {setTab(value); setItems(store.list(value));}}>{value==="browse" ? "最近浏览" : "最近修改"}</button>)}
        <select value={kind} aria-label="类型" onChange={e => setKind(e.target.value)}>
          <option value="">全部</option>{Object.entries(types).map(([key,name]) => <option key={key} value={key}>{name}</option>)}
        </select>
        <button className="mini" onClick={() => {store.pause(!paused);setPaused(!paused);}}>{paused ? "恢复记录" : "暂停记录"}</button>
        <button className="mini" disabled={!items.length} onClick={() => {
          setConfirmState({
            text: "清空本栏全部记录？",
            okText: "清空",
            onOk: () => { store.clear(tab); setItems([]); }
          });
        }}>清空本栏</button>
      </nav>}
      <main>
        {panel === "recent" && visible.map(item => <div key={item.kind+item.id}>
          <button className="activity-link" disabled={busy} onClick={() => run(() => open(item),false)}>
            {item.title}<small>{types[item.kind]}　{item.detail}</small>
          </button>
          <time>{elapsed(item.time)}</time>
          <button className="mini" title="移除记录" onClick={() => {store.remove(tab,item.kind,item.id);setItems(store.list(tab));}}>×</button>
        </div>)}
        {panel === "history" && history.map(row => <div key={row.seq}>
          <span>{row.action} · {row.books.length} 本{row.undone ? "（已撤销）" : ""}
            <small>{row.books.map(book => book.title).join("、")}</small></span>
          <time>{elapsed(row.time)}</time>
          {(row===undo || row===redo) && <button className="mini" disabled={busy} onClick={() => run(() => api.replay(row.undone,row.seq))}>{row.undone ? "重做" : "撤销"}</button>}
        </div>)}
        {panel === "trash" && trash.map(row => <div key={row.id}>
          <span>{row.title}<small>{new Date(row.time).toLocaleString()} {row.cover ? " · 封面" : ""}{row.review ? " · 书评" : ""}{row.duplicate ? " · 库中有同名书" : ""}</small></span>
          <button className="mini" disabled={busy} onClick={() => {
            if (!row.duplicate) {
              void run(() => api.restoreBook(row.id));
              return;
            }
            setConfirmState({
              text: "库中有同名书，仍按原标识恢复为独立书目？",
              okText: "继续恢复",
              danger: false,
              onOk: () => { void run(() => api.restoreBook(row.id)); }
            });
          }}>恢复</button>
          <button className="mini danger" disabled={busy} onClick={() => {
            setConfirmState({
              text: "彻底删除《" + row.title + "》及所有账号的相关阅读数据？原始封面和 Markdown 文件将保留。",
              okText: "继续删除",
              onOk: () => {
                setConfirmState({
                  text: "删除后无法撤销，确认继续？",
                  okText: "彻底删除",
                  onOk: () => { void run(() => api.purge(row.id, row.time)); }
                });
              }
            });
          }}>彻底删除</button>
        </div>)}
        {empty && !error && <p className="dim">{busy ? "读取中…" : "暂无记录"}</p>}
      </main>
      {error && <p role="alert">{error}</p>}
    </section>
  </ModalDialog>
    {confirmState ? (
      <Confirm
        topLayer
        text={confirmState.text}
        okText={confirmState.okText}
        danger={confirmState.danger}
        onCancel={() => setConfirmState(null)}
        onOk={() => {
          const action = confirmState.onOk;
          setConfirmState(null);
          action();
        }}
      />
    ) : null}
  </>;
}
