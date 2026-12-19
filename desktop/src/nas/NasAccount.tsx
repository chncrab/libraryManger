import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import type { NasConnection } from "../../shared/nas";
import type { CtxItem } from "../components/CtxMenu";
import VersionPanel from "../components/VersionPanel";
import "./nas.css";

export default function NasAccount({ account, items, onPick, clientVersion }: {
  account: NasConnection | null;
  items: CtxItem[];
  onPick: (key: string) => void;
  clientVersion?: string;
}) {
  const trigger = useRef<HTMLButtonElement>(null);
  const panel = useRef<HTMLDivElement>(null);
  const [anchor, setAnchor] = useState<{ right: number; top: number } | null>(null);
  const [page, setPage] = useState("main");

  function close() { setAnchor(null); setPage("main"); }
  function go(next: string) { setPage(next); }
  function pick(key: string) { close(); onPick(key); }

  useEffect(() => {
    if (!anchor) return;
    const outside = (event: PointerEvent) => {
      if (event.target instanceof Node && !panel.current?.contains(event.target) && !trigger.current?.contains(event.target)) close();
    };
    const escape = (event: KeyboardEvent) => {
      if (event.key === "Escape") { close(); trigger.current?.focus(); }
    };
    window.addEventListener("pointerdown", outside);
    window.addEventListener("keydown", escape);
    window.addEventListener("resize", close);
    return () => {
      window.removeEventListener("pointerdown", outside);
      window.removeEventListener("keydown", escape);
      window.removeEventListener("resize", close);
    };
  }, [anchor]);

  useEffect(() => {
    if (anchor) panel.current?.querySelector<HTMLButtonElement>("button")?.focus();
  }, [anchor, page]);

  const menuButton = (label: string, action: () => void, options?: { disabled?: boolean; arrow?: boolean; hint?: string }) => (
    <button
      className="nas-menu-row"
      type="button"
      onClick={action}
      disabled={options?.disabled}
      aria-label={options?.arrow || options?.hint ? label : undefined}
    >
      <span>{label}</span>
      {options?.arrow ? <span aria-hidden="true">›</span> : options?.hint ? <small>{options.hint}</small> : null}
    </button>
  );

  const section = items.find(({ key }) => key === page);
  const title = page === "versions" ? "版本与更新" : section?.label;

  return (
    <>
      <button
        className="mini nas-more-trigger"
        type="button"
        ref={trigger}
        title="工具与设置"
        aria-label="更多"
        aria-expanded={!!anchor}
        aria-controls={anchor ? "nas-account-panel" : undefined}
        onClick={(event) => {
          if (anchor) { close(); return; }
          const rect = event.currentTarget.getBoundingClientRect();
          setAnchor({ right: Math.max(8, innerWidth - rect.right), top: rect.bottom + 8 });
        }}
      >
        <svg className="nas-menu-stagger" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" aria-hidden="true">
          <path d="M4 7h16" />
          <path d="M7 12h13" />
          <path d="M10 17h10" />
        </svg>
      </button>
      {anchor ? createPortal(
        <div
          className="nas-account-panel"
          id="nas-account-panel"
          ref={panel}
          role="region"
          aria-label={title || "工具与设置"}
          style={anchor}
        >
          {page !== "main" ? (
            <div className="nas-menu-header">
              <button type="button" className="nas-menu-back" aria-label="返回" onClick={() => go("main")}>‹</button>
              <strong>{title}</strong>
            </div>
          ) : null}
          {page === "main" ? (
            <>
              {items.map((item) => item.sep && !item.label ? <hr key={item.key} /> : (
                <div key={item.key}>
                  {menuButton(item.label, () => item.children ? go(item.key) : pick(item.key),
                    { disabled: item.disabled, arrow: !!item.children?.length, hint: item.shortcut })}
                </div>
              ))}
              {menuButton("版本与更新", () => go("versions"), { arrow: true })}
            </>
          ) : null}
          {page === "versions" ? (
            <VersionPanel
              clientVersion={clientVersion}
              serverVersion={account ? account.serverVersion ?? null : undefined}
            />
          ) : null}
          {section?.children ? section.children.map((item) => (
            <div key={item.key}>
              {item.sep ? <hr /> : null}
              {menuButton(item.label, () => pick(item.key), { disabled: item.disabled, hint: item.shortcut })}
            </div>
          )) : null}
        </div>,
        document.body
      ) : null}
    </>
  );
}
