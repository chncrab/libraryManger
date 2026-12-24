import { useEffect, useRef, useState } from "react";
import type { BookPatch, BookRow, FieldDef } from "../../shared/types";
import type { BookEdition } from "../../shared/isbn";
import api from "../api";
import { setNasDraftDirty } from "./drafts";
import "./nas.css";

type Draft = {
  original: BookRow;
  patch: BookPatch;
  remote?: BookRow;
  busy: boolean;
  error?: string;
};
const editionLabels: Record<string, string> = {
  firstEditionPublisher: "初版出版社",
  firstEditionIsbn: "初版 ISBN",
  currentEditionIsbn: "现在版本 ISBN",
  editions: "库存藏本"
};

function print(value: unknown): string {
  if (typeof value === "string") return value || "—";
  if (value === undefined || value === null) return "—";
  if (typeof value === "object" && "isbn" in value && typeof value.isbn === "string") return value.isbn;
  if (Array.isArray(value) && value.every((item) => item && typeof item === "object" && "publisher" in item && "isbns" in item)) {
    if (!value.length) return "暂无藏本";
    return (value as BookEdition[]).map((ed, idx) => {
      const title = ed.name?.trim() || (value.length <= 1 ? "藏本" : `藏本 ${idx + 1}`);
      const isbns = ed.isbns?.map((x) => (x.label ? `${x.label}：${x.isbn || "-"}` : x.isbn || "-")).join(" / ") || "-";
      return `${title}：${[ed.publishDate || "-", ed.publisher || "-", isbns, ed.boxSet].filter(Boolean).join(" · ")}`;
    }).join("\n");
  }
  return JSON.stringify(value);
}

export function useBookDrafts(enabled: boolean, fields: FieldDef[], onSaved: (book: BookRow) => void) {
  const pending = useRef(new Map<number, Draft>());
  const nextId = useRef(0);
  const active = useRef(true);
  const marker = useRef({});
  const [drafts, setDrafts] = useState<[number, Draft][]>([]);
  const [opened, setOpened] = useState<number | null>(null);

  useEffect(() => {
    const key = marker.current;
    active.current = true;
    return () => {
      active.current = false;
      if (enabled) setNasDraftDirty(key, false);
    };
  }, [enabled]);

  function publish() {
    if (!active.current) return;
    setDrafts([...pending.current]);
    setNasDraftDirty(marker.current, pending.current.size > 0);
  }

  async function submit(key: number, draft: Draft, expected: BookRow, tableEdit = false): Promise<BookRow | null> {
    pending.current.set(key, { ...draft, busy: true, error: undefined });
    publish();
    try {
      const saved = await api.updateBook(expected.id, draft.patch, expected, undefined, tableEdit);
      if (!saved) throw new Error("书目没有保存，请核对 NAS 上的记录");
      pending.current.delete(key);
      if (active.current) onSaved(saved);
      return saved;
    } catch (error) {
      const message = error instanceof Error ? error.message.replace(/^Error invoking remote method '[^']+': Error: /, "") : "保存失败";
      const conflict = message.includes("这本书已被其他设备修改");
      const remote = conflict ? await api.getBook(expected.id).then((data) => data?.book).catch(() => undefined) : undefined;
      pending.current.set(key, { ...draft, busy: false, remote, error: message });
      if (conflict && active.current) setOpened(key);
      return null;
    } finally { publish(); }
  }

  function save(original: BookRow, patch: BookPatch, tableEdit = false) {
    return submit(++nextId.current, { original, patch, busy: false }, original, tableEdit);
  }

  function discard(key: number) {
    pending.current.delete(key);
    setOpened(null);
    publish();
  }

  const selected = opened ? pending.current.get(opened) : undefined;
  const rows = selected ? Object.entries(selected.patch).flatMap(([key, input]) => {
    const remote = selected.remote;
    if (key === "custom") return Object.entries(input).map(([field, value]) => ({
      key: field, label: fields.find((entry) => entry.key === field)?.label || field, input: value, remote: remote?.custom[field]
    }));
    return [{ key, label: editionLabels[key] || fields.find((field) => field.patchKey === key)?.label || key,
      input, remote: remote?.[key as keyof BookRow] }];
  }) : [];
  const items = drafts.map(([key, draft]) => ({
    key,
    title: draft.original.title,
    busy: draft.busy,
    conflict: !!draft.remote,
    error: draft.error
  }));
  const busyCount = drafts.filter(([, draft]) => draft.busy).length;
  async function retryAll(): Promise<void> {
    for (const [key, draft] of [...pending.current]) {
      if (!draft.busy) await submit(key, draft, draft.remote || draft.original);
    }
  }
  return {
    save,
    items,
    busyCount,
    openDraft: (key: number) => setOpened(key),
    retryAll,
    render: enabled && opened && selected ? <>
      <div className="mask on" onClick={() => setOpened(null)} />
      <div className="cfm nas-draft-dialog" role="dialog" aria-label="处理未保存修改">
        <div className="cfm-t">{selected.original.title}</div>
        {selected.error ? <p role="alert">{selected.error}</p> : null}
        <dl>{rows.map((row) => <div key={row.key}>
          <dt>{row.label}</dt>
          <dd>{selected.remote ? <>NAS 已保存 <pre>{print(row.remote)}</pre></> : null}
            当前输入 <pre>{print(row.input)}</pre></dd>
        </div>)}</dl>
        <div className="cfm-b">
          <button type="button" className="mini" onClick={() => setOpened(null)}>保留草稿</button>
          <button type="button" className="mini" disabled={selected.busy} onClick={() => discard(opened)}>丢弃草稿</button>
          <button type="button" className="mini primary" disabled={selected.busy} onClick={() => {
            void submit(opened, selected, selected.remote || selected.original);
          }}>{selected.remote ? "确认提交当前输入" : "重试保存"}</button>
        </div>
      </div>
    </> : null
  };
}
