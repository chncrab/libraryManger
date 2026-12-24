import type { ReactElement } from "react";
import { SHIPPING_COLOR, SHIPPING_STATE } from "../../shared/ownershipStates";
import { SHIPPING_TRUCK_PATH } from "./stateColors";

type IconKind = "ebook" | "physical" | "private" | "dual" | "preorder" | "cart" | "shipping";

function OwnershipIcon({ kind }: { kind: IconKind }): ReactElement {
  switch (kind) {
    case "ebook":
      // Kindle: solid left bevel wall + recessed blue e-ink screen + wide chin
      return (
        <svg viewBox="0 0 24 24" fill="none" strokeLinejoin="round" strokeLinecap="round" aria-hidden="true">
          <path d="M4.2 5.2L6.6 3.2v17.6l-2.4-1.6Z" fill="var(--blue)" opacity="0.72" stroke="var(--blue)" strokeWidth="1.2" />
          <rect x="6.6" y="3.2" width="13.2" height="17.6" rx="1.9" fill="var(--aw-blue-soft)" stroke="var(--blue)" strokeWidth="1.5" />
          <rect x="8.8" y="5.4" width="8.8" height="10.2" rx="0.7" fill="var(--aw-blue-screen)" stroke="var(--blue)" strokeWidth="1.15" />
          <path d="M10.6 8.3h5.2M10.6 10.8h5.2M10.6 13.2h3.2" stroke="var(--blue)" strokeWidth="1.2" />
          <path d="M11.6 18.2h3.2" stroke="var(--blue)" strokeWidth="1.3" opacity="0.65" />
        </svg>
      );
    case "physical":
      // Hardcover: solid dark left spine + cover + white page block at bottom
      return (
        <svg viewBox="0 0 24 24" fill="none" strokeLinejoin="round" strokeLinecap="round" aria-hidden="true">
          <path d="M4.4 5.2L7 3.2v17.6l-2.6-1.8Z" fill="var(--aw-ink-side)" stroke="var(--fg)" strokeWidth="1.25" />
          <rect x="7" y="3.2" width="12.6" height="14.2" rx="1.2" fill="var(--aw-ink-face)" stroke="var(--fg)" strokeWidth="1.4" />
          <path d="M7 17.4h12.6v3.4H7Z" fill="var(--aw-paper)" stroke="var(--fg)" strokeWidth="1.35" />
          <path d="M9.5 19.1h7.6" stroke="var(--fg3)" strokeWidth="0.9" opacity="0.6" />
          <path d="M10.2 8.2h6.2M10.2 11h4" stroke="var(--fg)" strokeWidth="1.25" opacity="0.55" />
        </svg>
      );
    case "private":
      // Private print: terracotta stitched spine + vertical title slip + cream page block
      return (
        <svg viewBox="0 0 24 24" fill="none" strokeLinejoin="round" strokeLinecap="round" aria-hidden="true">
          <path d="M4.4 5.2L7 3.2v17.6l-2.6-1.8Z" fill="var(--acc)" stroke="var(--aw-acc-side)" strokeWidth="1.2" />
          <path d="M4.8 8.2h2.2M4.8 12.2h2.2M4.8 16.2h2.2" stroke="var(--aw-paper)" strokeWidth="1" />
          <rect x="7" y="3.2" width="12.6" height="14.2" rx="1.2" fill="var(--aw-acc-face)" stroke="var(--acc)" strokeWidth="1.4" />
          <path d="M7 17.4h12.6v3.4H7Z" fill="var(--aw-paper)" stroke="var(--acc)" strokeWidth="1.3" />
          <rect x="11.8" y="5.8" width="4.2" height="8.6" rx="0.6" fill="var(--aw-paper)" stroke="var(--acc)" strokeWidth="1.15" />
        </svg>
      );
    case "dual":
      // Physical + Private: dark spine + hardcover + page block + draped vermilion ribbon
      return (
        <svg viewBox="0 0 24 24" fill="none" strokeLinejoin="round" strokeLinecap="round" aria-hidden="true">
          <path d="M4.4 5.2L7 3.2v17.6l-2.6-1.8Z" fill="var(--aw-ink-side)" stroke="var(--fg)" strokeWidth="1.25" />
          <rect x="7" y="3.2" width="12.6" height="14.2" rx="1.2" fill="var(--aw-ink-face)" stroke="var(--fg)" strokeWidth="1.4" />
          <path d="M7 17.4h12.6v3.4H7Z" fill="var(--aw-paper)" stroke="var(--fg)" strokeWidth="1.35" />
          <path d="M12.2 3.2h4.2v10.2l-2.1-1.7-2.1 1.7Z" fill="var(--acc)" stroke="var(--aw-acc-side)" strokeWidth="0.9" />
        </svg>
      );
    case "preorder":
      // Preorder: 3D standing desk-calendar clock with solid left side edge
      return (
        <svg viewBox="0 0 24 24" fill="none" strokeLinejoin="round" strokeLinecap="round" aria-hidden="true">
          <path d="M3.8 7.2L6.4 5v15.4l-2.6-1.8Z" fill="var(--aw-wish)" opacity="0.72" stroke="var(--aw-wish)" strokeWidth="1.15" />
          <rect x="6.4" y="5" width="13.4" height="15.4" rx="1.6" fill="var(--aw-wish-face)" stroke="var(--aw-wish)" strokeWidth="1.4" />
          <path d="M6.4 9.2h13.4" stroke="var(--aw-wish)" strokeWidth="1.3" />
          <path d="M9.8 5V3M16.2 5V3" stroke="var(--aw-wish)" strokeWidth="1.6" />
          <circle cx="13.1" cy="14.6" r="3.4" fill="var(--aw-paper)" stroke="var(--aw-wish)" strokeWidth="1.2" />
          <path d="M13.1 12.8v1.9l1.4.8" stroke="var(--aw-wish)" strokeWidth="1.25" />
        </svg>
      );
    case "cart":
      // Cart/Bag: 3D gusseted paper book bag with LEFT side panel matching sibling 3/4 perspective
      return (
        <svg viewBox="0 0 24 24" fill="none" strokeLinejoin="round" strokeLinecap="round" aria-hidden="true">
          <path d="M4.4 9.8L6.8 8.2v12.4l-2.4-1.6Z" fill="var(--aw-cart)" opacity="0.76" stroke="var(--aw-cart-side)" strokeWidth="1.2" />
          <path d="M5.6 9.4v9.8" stroke="var(--aw-paper)" strokeWidth="0.9" opacity="0.5" />
          <rect x="6.8" y="8.2" width="12.6" height="12.4" rx="1.2" fill="var(--aw-cart-face)" stroke="var(--aw-cart)" strokeWidth="1.4" />
          <path d="M8.6 8.6a2.6 2.6 0 0 1 5.1-.4" stroke="var(--aw-cart)" strokeWidth="1.2" opacity="0.45" />
          <path d="M10.1 8.2V6.1a3 3 0 0 1 6 0v2.1" stroke="var(--aw-cart)" strokeWidth="1.6" />
        </svg>
      );
    case "shipping":
      return <svg viewBox="0 0 24 24" fill="none" stroke={SHIPPING_COLOR} strokeWidth="1.6" strokeLinejoin="round"
        strokeLinecap="round" aria-hidden="true"><path d={SHIPPING_TRUCK_PATH} /></svg>;
  }
}

export default function AuthorOwnershipSlots({ states, owned }: {
  states?: string[];
  owned?: boolean;
}) {
  const raw = states ?? (owned ? ["实体"] : []);
  const list = raw.map((item) => item.trim()).filter((item) => item && item !== "无");
  const hasEbook = list.includes("电子书");
  const hasPhysical = list.includes("实体");
  const hasPrivate = list.includes("私印");
  const hasPreorder = list.includes("预定中");
  const hasCart = list.includes("购物车");
  const hasOther = list.some((item) => item !== "电子书");
  const tip = raw.length ? raw.join(" · ") : "无";

  let rightKind: IconKind | null = null;
  if (hasPhysical && hasPrivate) rightKind = "dual";
  else if (hasPhysical) rightKind = "physical";
  else if (hasPrivate) rightKind = "private";
  else if (hasPreorder) rightKind = "preorder";
  else if (hasCart) rightKind = "cart";
  else if (list.includes(SHIPPING_STATE)) rightKind = "shipping";
  else if (hasOther) rightKind = "physical";

  return (
    <div className="author-owned author-own-slots" title={`拥有形态：${tip}`} aria-label={tip}>
      <span className={"author-own-slot" + (hasEbook ? "" : " is-ghost")}>
        <OwnershipIcon kind="ebook" />
      </span>
      <span className={"author-own-slot" + (rightKind ? "" : " is-ghost")}>
        <OwnershipIcon kind={rightKind ?? "physical"} />
      </span>
      <span className="author-sr-only">{tip}</span>
    </div>
  );
}
