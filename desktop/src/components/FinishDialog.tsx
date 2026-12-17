import type { BookRow } from "../../shared/types";
import type { ReadingAttempt } from "../../shared/readingFeatures";
import "./readingFeatures.css";
import { useCallback, useId, useLayoutEffect, useRef, useState } from 'react';
import type {
  KeyboardEvent as ReactKeyboardEvent,
  MouseEvent as ReactMouseEvent,
  SyntheticEvent,
} from 'react';

export type RequestFinish = (book: BookRow, anchor: DOMRect,
  commit?: (day: string, score: number | null) => Promise<ReadingAttempt[]>) => void;

export interface FinishDialogProps {
  anchor: DOMRect;
  date: string;
  start: string;
  rating: number | null;
  canReview: boolean;
  onSubmit: (day: string, rating: number | null, review: boolean) => Promise<void>;
  onCancel: () => void;
}

const EDGE = 8;
const GAP = 8;

const clamp = (value: number, min: number, max: number) =>
  min > max ? min : Math.min(Math.max(value, min), max);

const toDay = (value: string | null | undefined) => (value ?? '').slice(0, 10);

export default function FinishDialog({
  anchor,
  date,
  start,
  rating,
  canReview,
  onSubmit,
  onCancel,
}: FinishDialogProps) {
  const dialogRef = useRef<HTMLDialogElement | null>(null);
  const dateRef = useRef<HTMLInputElement | null>(null);
  const composingRef = useRef(false);
  const busyRef = useRef(false);

  const uid = useId();
  const titleId = `${uid}-title`;
  const dateId = `${uid}-date`;
  const ratingId = `${uid}-rating`;
  const errorId = `${uid}-error`;

  const minDay = toDay(start);
  const [day, setDay] = useState<string>(() => toDay(date));
  const [score, setScore] = useState<string>(() => (rating == null ? '' : String(rating)));
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const place = useCallback(() => {
    const el = dialogRef.current;
    if (!el) return;
    const viewportWidth = window.innerWidth || document.documentElement.clientWidth;
    const viewportHeight = window.innerHeight || document.documentElement.clientHeight;
    const rect = el.getBoundingClientRect();
    const width = rect.width;
    const height = rect.height;

    const left = clamp(anchor.left, EDGE, viewportWidth - width - EDGE);
    const below = anchor.bottom + GAP;
    const above = anchor.top - height - GAP;

    let top: number;
    if (below + height <= viewportHeight - EDGE) {
      top = below;
    } else if (above >= EDGE) {
      top = above;
    } else {
      top = clamp(below, EDGE, viewportHeight - height - EDGE);
    }

    el.style.left = `${Math.round(left)}px`;
    el.style.top = `${Math.round(top)}px`;
  }, [anchor.left, anchor.top, anchor.bottom]);

  useLayoutEffect(() => {
    const el = dialogRef.current;
    if (!el) return;
    if (!el.open) el.showModal();
    dateRef.current?.focus();
    return () => {
      if (el.open) el.close();
    };
  }, []);

  useLayoutEffect(() => {
    const el = dialogRef.current;
    if (!el) return;
    place();
    const handleViewportChange = () => place();
    window.addEventListener('resize', handleViewportChange);
    window.addEventListener('scroll', handleViewportChange, true);
    let observer: ResizeObserver | null = null;
    if (typeof ResizeObserver !== 'undefined') {
      observer = new ResizeObserver(handleViewportChange);
      observer.observe(el);
    }
    return () => {
      window.removeEventListener('resize', handleViewportChange);
      window.removeEventListener('scroll', handleViewportChange, true);
      observer?.disconnect();
    };
  }, [place]);

  const submit = async (review: boolean) => {
    if (busyRef.current) return;

    const nextDay = day.trim();
    if (!nextDay) {
      setError('请选择读毕时间');
      return;
    }
    if (minDay && nextDay < minDay) {
      setError(`读毕时间不得早于 ${minDay}`);
      return;
    }

    const raw = score.trim();
    let nextRating: number | null = null;
    if (raw) {
      const parsed = Number(raw);
      if (!Number.isFinite(parsed)) {
        setError('评分需要填写数字');
        return;
      }
      if (parsed < 0.1 || parsed > 10) {
        setError('评分需要在 0.1 到 10 之间');
        return;
      }
      nextRating = Math.round(parsed * 10) / 10;
    }

    if (review && !canReview) return;

    busyRef.current = true;
    setBusy(true);
    setError(null);
    try {
      await onSubmit(nextDay, nextRating, review);
      const el = dialogRef.current;
      if (el?.open) el.close();
    } catch (cause) {
      const message = cause instanceof Error && cause.message.trim() ? cause.message : '提交失败，请重试';
      setError(message);
    } finally {
      busyRef.current = false;
      setBusy(false);
    }
  };

  const cancel = () => {
    if (busyRef.current) return;
    const el = dialogRef.current;
    if (el?.open) el.close();
    onCancel();
  };

  const handleDialogCancel = (event: SyntheticEvent<HTMLDialogElement>) => {
    event.preventDefault();
    cancel();
  };

  const handleClick = (event: ReactMouseEvent<HTMLDialogElement>) => {
    const el = dialogRef.current;
    if (!el || event.target !== el) return;
    const rect = el.getBoundingClientRect();
    const inside =
      event.clientX >= rect.left &&
      event.clientX <= rect.right &&
      event.clientY >= rect.top &&
      event.clientY <= rect.bottom;
    if (!inside) cancel();
  };

  const handleKeyDown = (event: ReactKeyboardEvent<HTMLDialogElement>) => {
    if (event.key !== 'Enter') return;
    const native = event.nativeEvent;
    if (native.isComposing || composingRef.current || native.keyCode === 229) return;
    const target = event.target as HTMLElement | null;
    if (target && target.tagName === 'BUTTON') return;
    event.preventDefault();
    if (busyRef.current) return;
    void submit(false);
  };

  return (
    <dialog
      ref={dialogRef}
      className="finish-reading-dialog"
      aria-labelledby={titleId}
      aria-describedby={error ? errorId : undefined}
      onCancel={handleDialogCancel}
      onClick={handleClick}
      onKeyDown={handleKeyDown}
      onCompositionStart={() => { composingRef.current = true; }}
      onCompositionEnd={() => { composingRef.current = false; }}
    >
      <h3 id={titleId}>读毕</h3>
      <label htmlFor={dateId}>读毕时间
        <input ref={dateRef} id={dateId} type="date" value={day} min={minDay || undefined}
          disabled={busy} onChange={event => setDay(event.target.value)} />
      </label>
      <label htmlFor={ratingId}>当前评分
        <input id={ratingId} type="number" min="0.1" max="10" step="0.1" inputMode="decimal"
          placeholder="可留空" value={score} disabled={busy} onChange={event => setScore(event.target.value)} />
      </label>
      {error && <p id={errorId} role="alert">{error}</p>}
      {!canReview && <small className="dim">需要书评写入权限才能评价</small>}
      <div className="reading-feature-actions">
        <button type="button" className="mini primary" disabled={busy} onClick={() => void submit(false)}>确认</button>
        <button type="button" className="mini" disabled={busy || !canReview}
          onClick={() => void submit(true)}>确认及评价</button>
        <button type="button" className="mini" disabled={busy} onClick={cancel}>取消</button>
      </div>
    </dialog>
  );
}
