import type { CSSProperties } from "react";
import { ratingTierOf, type RatingTierKey } from "./ratingTiers";

function tierColorVar(key: RatingTierKey): string {
  return `var(--rt-${key})`;
}

export default function DetailRatingRing({
  rating,
  size = "md",
  colorOverride,
  labelOverride
}: {
  rating: number;
  size?: "md" | "sm";
  colorOverride?: string;
  labelOverride?: string;
}) {
  const tier = ratingTierOf(rating);
  const color = colorOverride || tierColorVar(tier.key);
  const label = labelOverride || tier.label;
  const px = size === "sm" ? 34 : 40;
  const stroke = 3;
  const r = (px - stroke * 2) / 2;
  const cx = px / 2;
  const c = 2 * Math.PI * r;
  const pct = Math.max(0, Math.min(1, rating / 10));
  const offset = c * (1 - pct);
  const num = rating.toFixed(1);

  return (
    <span
      className={"detail-rating-dial" + (size === "sm" ? " is-sm" : "")}
      style={{ "--sc-color": color } as CSSProperties}
      title={`${num} / 10 · ${label}`}
      aria-label={`评分 ${num} 分，${label}`}
    >
      <span className={"detail-rating-ring" + (tier.key === "god" ? " is-god" : "")}>
        <svg viewBox={`0 0 ${px} ${px}`} aria-hidden="true">
          <circle
            cx={cx}
            cy={cx}
            r={r}
            fill="none"
            stroke="color-mix(in srgb, var(--line2) 72%, transparent)"
            strokeWidth={stroke}
          />
          <circle
            cx={cx}
            cy={cx}
            r={r}
            fill="none"
            stroke={color}
            strokeWidth={stroke}
            strokeLinecap="round"
            strokeDasharray={c.toFixed(2)}
            strokeDashoffset={offset.toFixed(2)}
          />
        </svg>
        <span className="detail-rating-num">{num}</span>
      </span>
      <span className="detail-rating-label">{label}</span>
    </span>
  );
}
