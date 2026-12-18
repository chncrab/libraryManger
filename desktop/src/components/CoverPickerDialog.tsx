import { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import api, { coverUrl } from "../api";
import { doubanSubjectUrl, type BookEdition } from "../../shared/isbn";
import type { BookRow } from "../../shared/types";
import "./CoverPickerDialog.css";

interface Props {
  book: BookRow;
  onChanged: () => Promise<void> | void;
  onOpenSearch: (target?: { editionId: string; editionName: string; defaultQuery: string }) => void;
  onRequestRemoveDefault: () => void;
  onClose: () => void;
}

function editionDisplayName(ed: BookEdition, index: number, total: number): string {
  return ed.name?.trim() || (total <= 1 ? "藏本" : `藏本 ${index + 1}`);
}

function queryForEdition(book: BookRow, ed: BookEdition): string {
  const subjectUrl = doubanSubjectUrl(ed.doubanSubject);
  if (subjectUrl) return subjectUrl;
  const isbn = ed.isbns?.find((item) => item.isbn?.trim())?.isbn?.trim();
  if (isbn) return isbn;
  return book.title;
}

export default function CoverPickerDialog({
  book,
  onChanged,
  onOpenSearch,
  onRequestRemoveDefault,
  onClose
}: Props) {
  const [busyKey, setBusyKey] = useState("");
  const [msg, setMsg] = useState("");
  const [isErr, setIsErr] = useState(false);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !e.isComposing && !busyKey) {
        e.stopPropagation();
        onClose();
      }
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [busyKey, onClose]);

  const editions = book.editions ?? [];

  const runAction = async (key: string, fn: () => Promise<{ ok: boolean; msg?: string }>, okText: string) => {
    setBusyKey(key);
    setMsg("");
    setIsErr(false);
    try {
      const r = await fn();
      if (!r.ok) {
        setMsg(r.msg || "操作失败");
        setIsErr(true);
        return false;
      }
      await onChanged();
      setMsg(okText);
      setIsErr(false);
      return true;
    } catch (e) {
      setMsg(e instanceof Error ? e.message : "操作失败");
      setIsErr(true);
      return false;
    } finally {
      setBusyKey("");
    }
  };

  return createPortal(
    <>
      <div className="mask on" onClick={() => { if (!busyKey) onClose(); }} />
      <section className="cadmin cover-picker" role="dialog" aria-modal="true" aria-label="更换封面">
        <header className="cad-h">
          <h3>更换封面</h3>
          <span className="dim">{book.title}</span>
          <span className="spacer" />
          <button type="button" className="xbtn" onClick={onClose} disabled={!!busyKey} title="关闭（Esc）" aria-label="关闭">
            ×
          </button>
        </header>

        <div className="cover-picker-body">
          {editions.length > 0 ? (
            <div className="cover-picker-section">
              <div className="cover-picker-sec-head">
                <span className="cover-picker-sec-title">藏本封面待选栏</span>
                <span className="dim">点击已有封面的藏本即可设为默认展示封面</span>
              </div>
              <div className="cover-picker-grid">
                {editions.map((ed, idx) => {
                  const id = ed.id || "";
                  const name = editionDisplayName(ed, idx, editions.length);
                  const isDefault = Boolean(
                    ed.cover && (book.defaultEditionId
                      ? book.defaultEditionId === id
                      : editions.length === 1 && ed.cover === book.cover)
                  );
                  const canAutoFetch = Boolean(id && (ed.doubanSubject?.trim() || ed.isbns?.some((item) => item.isbn?.trim())));
                  const cardBusy = busyKey.endsWith(":" + id);

                  return (
                    <div
                      key={id || `ed-${idx}`}
                      className={"cover-edition-card" + (isDefault ? " default" : "") + (ed.cover && !isDefault ? " pickable" : "")}
                    >
                      <button
                        type="button"
                        className="cover-edition-thumb"
                        disabled={!id || !ed.cover || isDefault || !!busyKey}
                        title={isDefault ? "当前默认封面" : ed.cover ? `将「${name}」设为默认封面` : "该藏本暂无封面"}
                        onClick={() => {
                          if (!id || !ed.cover || isDefault) return;
                          void runAction(
                            `default:${id}`,
                            () => api.setDefaultEditionCover(book.id, id),
                            `已将「${name}」设为默认封面`
                          );
                        }}
                      >
                        {ed.cover ? (
                          <img src={coverUrl(ed.cover, book.coverV)} alt={name} />
                        ) : (
                          <span className="cover-edition-empty">暂无封面</span>
                        )}
                        {isDefault ? <span className="cover-edition-badge">默认封面</span> : null}
                      </button>

                      <div className="cover-edition-meta">
                        <div className="cover-edition-name" title={name}>{name}</div>
                        {ed.publisher ? <div className="dim cover-edition-pub" title={ed.publisher}>{ed.publisher}</div> : null}
                      </div>

                      <div className="cover-edition-actions">
                        <button
                          type="button"
                          className="mini xs"
                          disabled={!canAutoFetch || !!busyKey}
                          title={canAutoFetch ? "按豆瓣 Subject / ISBN 自动获取封面" : "请先填写豆瓣 Subject 或 ISBN"}
                          onClick={() => {
                            if (!id) return;
                            void runAction(
                              `fetch:${id}`,
                              () => api.fetchEditionCover(book.id, id),
                              `已获取「${name}」封面`
                            );
                          }}
                        >
                          {busyKey === `fetch:${id}` ? "获取中…" : "抓取"}
                        </button>
                        <button
                          type="button"
                          className="mini xs"
                          disabled={!id || !!busyKey}
                          onClick={() => {
                            if (!id) return;
                            void runAction(
                              `pick:${id}`,
                              () => api.pickCover(book.id, id),
                              `已更新「${name}」封面`
                            );
                          }}
                        >
                          上传
                        </button>
                        <button
                          type="button"
                          className="mini xs"
                          disabled={!id || !!busyKey}
                          onClick={() => onOpenSearch({
                            editionId: id,
                            editionName: name,
                            defaultQuery: queryForEdition(book, ed)
                          })}
                        >
                          搜图
                        </button>
                        {ed.cover ? (
                          <button
                            type="button"
                            className="mini xs danger"
                            disabled={!id || !!busyKey || cardBusy}
                            onClick={() => {
                              if (!id) return;
                              void runAction(
                                `reset:${id}`,
                                () => api.resetCover(book.id, id),
                                `已清除「${name}」封面`
                              );
                            }}
                          >
                            清除
                          </button>
                        ) : null}
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          ) : (
            <div className="cover-picker-no-editions dim">
              当前书目尚未添加藏本版本，你可以直接从本地上传或在线搜封面，之后添加首个藏本时也会自动关联。
            </div>
          )}

          {msg ? (
            <div className={"cover-picker-msg" + (isErr ? " err" : "")} role={isErr ? "alert" : "status"}>
              {msg}
            </div>
          ) : null}
        </div>

        <footer className="cad-foot cover-picker-foot">
          <button
            type="button"
            className="mini primary"
            disabled={!!busyKey}
            onClick={async () => {
              const ok = await runAction("book-pick", () => api.pickCover(book.id), "默认封面已更换");
              if (ok) onClose();
            }}
          >
            本地上传封面…
          </button>
          <button
            type="button"
            className="mini"
            disabled={!!busyKey}
            onClick={() => onOpenSearch(undefined)}
          >
            在线搜封面…
          </button>
          <span className="spacer" />
          <button
            type="button"
            className="mini danger"
            disabled={!!busyKey || !book.cover}
            onClick={onRequestRemoveDefault}
          >
            移除默认封面
          </button>
        </footer>
      </section>
    </>,
    document.body
  );
}
