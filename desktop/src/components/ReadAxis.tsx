import {
  forwardRef,
  useCallback,
  useEffect,
  useImperativeHandle,
  useMemo,
  useRef,
  useState
} from "react";
import { coverUrl } from "../api";
import { loadJson, saveJson } from "../store";
import {
  dayLabel,
  dayNum,
  dayParts,
  dayStr,
  finishBuckets,
  finishDay,
  monthFirstOfKey,
  monthKeyOf,
  navMarks,
  readBounds,
  ticks,
  type NavRange,
  type Scale,
  type YearBand
} from "../../shared/readScale";
import { buildReadingSpans } from "./readAxisSpans";
import type { ReadEntry } from "../../shared/types";
import ReadTip, { type TipAnchor } from "./ReadTip";
import ReadNav, { type ReadNavHandle } from "./ReadNav";
import { ratingText } from "./GridView";
import type { ReadTimelineHandle } from "./readTypes";
import {
  COVER_HEIGHT,
  COVER_WIDTH,
  MAX_COVERS,
  clampCoverScale,
  coverMetrics,
  flattenCoverItems,
  layoutCoverPiles,
  nextCoverScale,
  pileWorldWidth
} from "./readAxisCovers";
import { fitAxisCoverTitle } from "./readAxisTitle";

const COVER_SCALE_KEY = "readAxisCoverScale";

function readCoverScale(): number {
  const saved = loadJson<unknown>(COVER_SCALE_KEY, 1);
  return typeof saved === "number" && Number.isFinite(saved) ? clampCoverScale(saved) : 1;
}

interface Props {
  list: ReadEntry[];
  sc: Scale;
  bands: YearBand[];
  navRange: NavRange;
  focusDay: number;
  today: number;
  initialZoom: number;
  onFocus: (day: number) => void;
  onZoom: (k: number) => void;
  onPick: (id: string) => void;
}

const K_MIN = 0.08;
const K_MAX = 7;
const EASE_MS = 90;
/** 封面带在视口外多留一点才卸载，避免边缘来回抖动 */
const COVER_MARGIN = 160;

/** 底轴上的一段：世界坐标 + 同时压着的本数，d0/d1 是这段盖住的日子（含两端） */
interface ReadSeg {
  a: number;
  b: number;
  n: number;
  d0: number;
  d1: number;
  /** 原始起点，做 React key；a/b 是裁到视野后的世界坐标 */
  start: number;
}

/** 重叠越多越亮，单调不减、封顶；只改浓淡，不写数字 */
function segStrength(n: number): number {
  return 0.32 + 0.64 * (1 - Math.exp(-(Math.max(1, n) - 1) / 2.6));
}

const ReadAxis = forwardRef<ReadTimelineHandle, Props>(function ReadAxis(
  { list, sc, bands, navRange, focusDay, today, initialZoom, onFocus, onZoom, onPick },
  ref
) {
  const wrapRef = useRef<HTMLDivElement | null>(null);
  const hostRef = useRef<HTMLDivElement | null>(null);
  const coverScrollRef = useRef<HTMLDivElement | null>(null);
  const navRef = useRef<ReadNavHandle | null>(null);
  const onFocusRef = useRef(onFocus);
  const onZoomRef = useRef(onZoom);
  onFocusRef.current = onFocus;
  onZoomRef.current = onZoom;

  const marks = useMemo(() => navMarks(list, sc, navRange), [list, sc, navRange]);
  const days = useMemo(() => finishBuckets(list, "day"), [list]);
  /** 年/月桶只用来给标尺上的字找「这一段有没有书」，戴着书的年、月才好点 */
  const monthKeys = useMemo(
    () => new Set(finishBuckets(list, "month").map((b) => b.day)),
    [list]
  );
  const yearKeys = useMemo(
    () => new Set(finishBuckets(list, "year").map((b) => b.day)),
    [list]
  );
  /** 全量阅读段（按天计数），只随书目变；下面再裁到年份区间与视野 */
  const spans = useMemo(() => buildReadingSpans(list), [list]);

  const [view, setView] = useState({ x0: 0, x1: 0, k: initialZoom });
  const viewRef = useRef(view);
  /** 封面大小：100%–500%，只受 Ctrl+滚轮影响，和镜头缩放分开 */
  const [coverScale, setCoverScale] = useState(readCoverScale);
  const coverScaleRef = useRef(coverScale);
  coverScaleRef.current = coverScale;
  const [hover, setHover] = useState<{ e: ReadEntry; anchor: TipAnchor } | null>(null);
  const [panel, setPanel] = useState<{ title: string; day: number; entries: ReadEntry[] } | null>(null);

  const camRef = useRef({ k: initialZoom, off: 0 });
  const tgtRef = useRef({ k: initialZoom, off: 0 });
  const zoomRef = useRef<{ wx: number; cx: number } | null>(null);
  /** 年份区间（并到今天为止）在世界坐标里的可看范围，镜头与绘制都夹在这里 */
  const boundsRef = useRef({ a: 0, b: Math.max(1, sc.width) });
  boundsRef.current = {
    a: Math.max(0, Math.min(sc.width, navRange.a)),
    b: Math.min(sc.width, Math.max(Math.max(0, navRange.a) + 1, navRange.b))
  };
  const lastT = useRef(0);
  const rafRef = useRef(0);
  const glideRef = useRef(0);
  const lastReport = useRef(0);
  const focusReport = useRef(focusDay);
  /** 程序定位钉住的日期：镜头绘制时不许用视口中点把它冲掉 */
  const pinRef = useRef<number | null>(focusDay);
  /** 普通滚轮放大时钉住的封面日期与屏幕 X；连续滚轮沿用，反向或平移时释放 */
  const wheelAnchorRef = useRef<{
    day: number;
    cx: number;
    pointerX: number;
    pointerY: number;
    at: number;
  } | null>(null);
  /** 只有用户平移/拖导航条之后，才把视口中点回写给工具栏 */
  const needReport = useRef(false);

  const maxOff = useCallback((k = tgtRef.current.k) => {
    const w = hostRef.current?.clientWidth || 0;
    const { a, b } = boundsRef.current;
    return Math.max(0, (b - a) * k - w);
  }, []);

  /** 夹进年份区间对应的世界坐标；区间比视口还窄时居中摆 */
  const clampOff = useCallback(
    (v: number, k = tgtRef.current.k) => {
      const w = hostRef.current?.clientWidth || 0;
      const { a, b } = boundsRef.current;
      const lo = a * k;
      const span = Math.max(1, (b - a) * k);
      if (span <= w) return lo - (w - span) / 2;
      return Math.min(lo + span - w, Math.max(lo, v));
    },
    []
  );

  /** 程序定位：记下真实日期，并暂停中点回写直到用户再平移 */
  const pinFocus = (day: number) => {
    if (Number.isFinite(day)) {
      pinRef.current = day;
      focusReport.current = day;
    }
    needReport.current = false;
  };

  /** 用户操作改变视口才报焦点；归一化到可见区间，避免落到区间外 */
  const reportFocus = (day: number) => {
    if (!Number.isFinite(day)) return;
    const { a, b } = boundsRef.current;
    const lo = Math.max(sc.first, sc.dayAt(a));
    const hi = Math.min(today, sc.dayAt(b));
    const d = Math.min(Math.max(day, Math.min(lo, hi)), Math.max(lo, hi));
    if (Number.isFinite(d) && d !== focusReport.current) {
      focusReport.current = d;
      onFocusRef.current(d);
    }
  };

  const scheduleRef = useRef<() => void>(() => {});
  const drawRef = useRef<() => void>(() => {});

  const draw = () => {
    rafRef.current = 0;
    const host = hostRef.current;
    if (!host) return;

    const now = performance.now();
    const dt = Math.min(64, Math.max(8, now - lastT.current || 16));
    lastT.current = now;
    const c = camRef.current;
    const t = tgtRef.current;
    if (c.k !== t.k) {
      const a = 1 - Math.exp(-dt / EASE_MS);
      const k = Math.exp(Math.log(c.k) + (Math.log(t.k) - Math.log(c.k)) * a);
      c.k = Math.abs(t.k - k) < 0.002 ? t.k : k;
      const z = zoomRef.current;
      c.off = z ? clampOff(z.wx * c.k - z.cx, c.k) : clampOff(c.off + (t.off - c.off) * a, c.k);
    } else if (c.off !== t.off) {
      const a = 1 - Math.exp(-dt / EASE_MS);
      c.off = Math.abs(t.off - c.off) < 0.4 ? t.off : clampOff(c.off + (t.off - c.off) * a, c.k);
    }

    host.style.setProperty("--k", c.k.toFixed(6));
    /* 轴层和封面层共用同一个水平偏移，封面带保持可以独立竖向滚动 */
    host.style.setProperty("--rd-hoff", (-c.off).toFixed(2) + "px");

    const vw = host.clientWidth;
    const vx0 = c.off / c.k;
    const vx1 = (c.off + vw) / c.k;
    navRef.current?.setView(vx0, vx1);

    /* 视口外留一点余量，按封面宽度放大，免得大封面临进门才挂上 */
    const pad = Math.max(320, COVER_WIDTH * coverScaleRef.current + COVER_MARGIN);
    const x0 = (c.off - pad) / c.k;
    const x1 = (c.off + vw + pad) / c.k;
    const prev = viewRef.current;
    const slack = Math.max(180, (x1 - x0) * 0.18);
    const kq = Math.round(c.k * 20) / 20;
    if (Math.abs(x0 - prev.x0) > slack || Math.abs(x1 - prev.x1) > slack || Math.abs(kq - prev.k) > 0.026) {
      const next = { x0, x1, k: kq };
      viewRef.current = next;
      setView(next);
    }

    /* 只有用户平移/拖导航条之后才跟着视野中心回写焦点。程序定位（初始化、
       点日期、今日、模式切换、缩放按钮）钉住真实日期，哪怕镜头夹在边界或还在
       过渡，也不会被视口中点替换。拖的时候每 140ms 报一次，过渡结束再补一次 */
    const settled = c.k === t.k && c.off === t.off;
    const center = sc.dayAt((c.off + vw / 2) / c.k);
    if (pinRef.current == null && needReport.current) {
      const due = settled || now - lastReport.current > 140;
      if (due) {
        lastReport.current = now;
        if (settled) needReport.current = false;
        reportFocus(center);
      }
    }

    if (c.k !== t.k || c.off !== t.off) scheduleRef.current();
  };
  drawRef.current = draw;

  const schedule = useCallback(() => {
    if (!rafRef.current) rafRef.current = requestAnimationFrame(() => drawRef.current());
  }, []);
  scheduleRef.current = schedule;

  const kick = useCallback(() => {
    if (rafRef.current) cancelAnimationFrame(rafRef.current);
    rafRef.current = requestAnimationFrame(() => drawRef.current());
  }, []);

  const jumpTo = useCallback(
    (off: number) => {
      const o = clampOff(off);
      wheelAnchorRef.current = null;
      zoomRef.current = null;
      tgtRef.current.off = o;
      camRef.current.off = o;
      schedule();
    },
    [clampOff, schedule]
  );

  const stopGlide = () => {
    if (glideRef.current) {
      cancelAnimationFrame(glideRef.current);
      glideRef.current = 0;
    }
  };

  const startGlide = (speed: number) => {
    stopGlide();
    let last = performance.now();
    let v = speed;
    const step = () => {
      const now = performance.now();
      const dt = Math.min(50, now - last);
      last = now;
      const before = camRef.current.off;
      jumpTo(before + v * dt);
      v *= Math.pow(0.92, dt / 16.7);
      const stuck = camRef.current.off === before && (before === 0 || before >= maxOff());
      glideRef.current = !stuck && Math.abs(v) > 0.02 ? requestAnimationFrame(step) : 0;
    };
    glideRef.current = requestAnimationFrame(step);
  };

  const centerOn = useCallback(
    (day: number, k = tgtRef.current.k) => {
      const host = hostRef.current;
      if (!host) return;
      const x = sc.xOf(day) * k;
      const off = clampOff(x - host.clientWidth / 2, k);
      wheelAnchorRef.current = null;
      zoomRef.current = null;
      tgtRef.current = { k, off };
      pinFocus(day);
      schedule();
    },
    [clampOff, schedule, sc]
  );

  /** 初始与从日历定位：把焦点日摆到视野中心 */
  useEffect(() => {
    const host = hostRef.current;
    if (!host) return;
    const k = Math.min(K_MAX, Math.max(K_MIN, initialZoom || 1));
    const off = clampOff(sc.xOf(focusDay) * k - host.clientWidth / 2, k);
    camRef.current = { k, off };
    tgtRef.current = { k, off };
    pinFocus(focusDay);
    kick();
    const ro = new ResizeObserver(() => {
      camRef.current.off = clampOff(camRef.current.off);
      tgtRef.current.off = clampOff(tgtRef.current.off);
      schedule();
    });
    ro.observe(host);
    return () => ro.disconnect();
    // 只在挂载时落一次；数据刷新与平移都保留当前镜头
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  /* 年份区间换了：先把镜头夹进新区间，视野整个落在区间外才重新定位到区间中间 */
  useEffect(() => {
    const host = hostRef.current;
    if (!host || !host.clientWidth) return;
    const c = camRef.current;
    const off = clampOff(c.off, c.k);
    if (off !== c.off) {
      c.off = off;
      tgtRef.current.off = off;
      schedule();
    }
    const vx0 = off / c.k;
    const vx1 = (off + host.clientWidth) / c.k;
    if (vx1 > navRange.a && vx0 < Math.min(navRange.b, sc.width)) return;
    centerOn(sc.dayAt((navRange.a + Math.min(navRange.b, sc.width)) / 2));
  }, [navRange.a, navRange.b, centerOn, clampOff, schedule, sc]);

  useEffect(
    () => () => {
      if (rafRef.current) cancelAnimationFrame(rafRef.current);
      if (glideRef.current) cancelAnimationFrame(glideRef.current);
      rafRef.current = 0;
      glideRef.current = 0;
    },
    []
  );

  const zoomAt = (factor: number, cx?: number, pin = false, anchorDay?: number) => {
    const host = hostRef.current;
    if (!host) return;
    const t = tgtRef.current;
    const k2 = Math.min(K_MAX, Math.max(K_MIN, t.k * factor));
    if (Math.abs(k2 - t.k) < 1e-5) return;
    const c = cx ?? host.clientWidth / 2;
    /* 普通滚轮落在封面上时，把封面日期本身钉在屏幕 X 上。封面是固定屏宽、
       按日期居中摆的，若仍按指针下的世界坐标缩放，日期会随倍数越走越远 */
    const cam = camRef.current;
    const wx = anchorDay != null ? sc.xOf(anchorDay) : (c + cam.off) / cam.k;
    const off = clampOff(wx * k2 - c, k2);
    const zoomChange = k2 - cam.k;
    if (anchorDay == null) {
      zoomRef.current = { wx, cx: c };
    } else if (Math.abs(zoomChange) > 1e-5) {
      // 同时经过当前与目标镜头，日期夹进窗口时也不会在第一帧跳过去。
      const pivot = (off - cam.off) / zoomChange;
      zoomRef.current = { wx: pivot, cx: pivot * cam.k - cam.off };
    } else {
      zoomRef.current = null;
    }
    t.k = k2;
    t.off = off;
    /* 缩放按钮是程序定位：只改尺度，焦点日仍是原来那天 */
    if (pin) pinFocus(focusReport.current);
    onZoomRef.current(k2);
    schedule();
  };

  const seekDay = useCallback(
    (day: number) => {
      const host = hostRef.current;
      if (!host) return;
      const k = tgtRef.current.k;
      const off = clampOff(sc.xOf(day) * k - host.clientWidth / 2, k);
      wheelAnchorRef.current = null;
      zoomRef.current = null;
      tgtRef.current = { k, off };
      pinFocus(day);
      schedule();
    },
    [clampOff, schedule, sc]
  );

  useImperativeHandle(
    ref,
    () => ({
      seekDay,
      zoomBy(factor: number) {
        wheelAnchorRef.current = null;
        zoomAt(factor, undefined, true);
      }
    }),
    [seekDay, zoomAt]
  );

  useEffect(() => {
    const wrap = wrapRef.current;
    const host = hostRef.current;
    if (!wrap || !host) return;
    const coverSelector = ".rd-hcover[data-read-day], .rd-hcover-more[data-read-day]";

    /* 指针下的封面按钮：用真实读完日（只有开始日时 finishDay 会退回开始日） */
    const coverDayUnder = (ev: WheelEvent): number | null => {
      const el = (ev.target as HTMLElement | null)?.closest?.<HTMLElement>(coverSelector);
      if (!el) return null;
      const d = Number(el.dataset.readDay);
      return Number.isFinite(d) ? d : null;
    };

    /* 指针在空白处时：如果当前可见封面按指针缩放后都会离开视口，
       就退到离指针最近的可见封面日期，避免放大把封面整批甩到屏外 */
    const blankZoomFallbackDay = (factor: number, c: number, vw: number): number | null => {
      const hostRect = host.getBoundingClientRect();
      const layerRect = coverScrollRef.current?.getBoundingClientRect() ?? hostRect;
      const cam = camRef.current;
      const visible: { day: number; cx: number }[] = [];
      host.querySelectorAll<HTMLElement>(coverSelector).forEach((el) => {
        const r = el.getBoundingClientRect();
        if (r.right <= layerRect.left || r.left >= layerRect.right || r.bottom <= layerRect.top || r.top >= layerRect.bottom) return;
        const day = Number(el.dataset.readDay);
        if (!Number.isFinite(day)) return;
        visible.push({ day, cx: r.left - hostRect.left + r.width / 2 });
      });
      if (!visible.length) return null;
      const k2 = Math.min(K_MAX, Math.max(K_MIN, tgtRef.current.k * factor));
      const wx = (c + cam.off) / cam.k;
      const off = clampOff(wx * k2 - c, k2);
      /* 投影日期，而非把叠放时的固定像素间距也乘上时间线倍率。 */
      const anyLeft = visible.some((v) => {
        const x = sc.xOf(v.day) * k2 - off;
        return x >= 0 && x < vw;
      });
      if (anyLeft) return null;
      let best = visible[0];
      for (const v of visible) if (Math.abs(v.cx - c) < Math.abs(best.cx - c)) best = v;
      return best.day;
    };

    const onWheel = (ev: WheelEvent) => {
      const inPanel = !!(ev.target as HTMLElement | null)?.closest?.(".rd-hpanel");
      /* Ctrl/Meta+滚轮只改封面大小，镜头、焦点和日期都不动 */
      if (ev.ctrlKey || ev.metaKey) {
        ev.preventDefault();
        wheelAnchorRef.current = null;
        if (inPanel) return;
        const unit = ev.deltaMode === 1 ? 16 : ev.deltaMode === 2 ? host.clientHeight : 1;
        const next = nextCoverScale(coverScaleRef.current, ev.deltaY * unit);
        if (next !== coverScaleRef.current) {
          coverScaleRef.current = next;
          saveJson(COVER_SCALE_KEY, next);
          setCoverScale(next);
        }
        return;
      }
      /* 聚合清单里的 26 本要能独立滚完，别把滚轮吞成缩放 */
      if (inPanel) return;
      ev.preventDefault();
      stopGlide();
      const t = tgtRef.current;
      if ((ev.target as HTMLElement | null)?.closest?.(".rd-nav")) {
        const d = (12 * sc.monthW) / 120;
        pinRef.current = null;
        needReport.current = true;
        wheelAnchorRef.current = null;
        jumpTo(t.off + (ev.deltaY + ev.deltaX) * d);
        return;
      }
      if (Math.abs(ev.deltaX) > Math.abs(ev.deltaY) * 1.2) {
        pinRef.current = null;
        needReport.current = true;
        wheelAnchorRef.current = null;
        jumpTo(t.off + ev.deltaX);
        return;
      }
      const c = ev.clientX - host.getBoundingClientRect().left;
      /* 滚轮缩放是用户改视口：缩放落定后按新的中点回写焦点 */
      pinRef.current = null;
      needReport.current = true;
      const factor = Math.exp(-ev.deltaY * 0.0015);
      /* 只有放大才按封面日期锚定；缩小仍按指针世界坐标，保持聚合行为 */
      if (factor > 1) {
        const vw = host.clientWidth;
        const now = performance.now();
        let anchor = wheelAnchorRef.current;
        if (anchor && (now - anchor.at > 700 || Math.hypot(c - anchor.pointerX, ev.clientY - anchor.pointerY) > 12)) {
          anchor = null;
        }
        if (!anchor) {
          const inStage = host.contains(ev.target as Node | null);
          const day = coverDayUnder(ev) ?? (inStage ? blankZoomFallbackDay(factor, c, vw) : null);
          if (day != null) {
            /* 先取日期当前的屏幕 X，尽量不瞬移；贴边时夹到可用内缩位置 */
            const inset = Math.min(vw / 3, Math.max(24, (COVER_WIDTH * coverScaleRef.current) / 2 + 16));
            const at = sc.xOf(day) * camRef.current.k - camRef.current.off;
            const cx = Math.min(vw - inset, Math.max(inset, at));
            anchor = { day, cx, pointerX: c, pointerY: ev.clientY, at: now };
          }
        } else {
          anchor.at = now;
        }
        wheelAnchorRef.current = anchor;
        if (anchor) {
          zoomAt(factor, anchor.cx, false, anchor.day);
          return;
        }
      } else {
        wheelAnchorRef.current = null;
      }
      zoomAt(factor, c);
    };
    wrap.addEventListener("wheel", onWheel, { passive: false });
    return () => wrap.removeEventListener("wheel", onWheel);
  }, [clampOff, jumpTo, sc]);

  const dragRef = useRef<{
    x0: number;
    off0: number;
    moved: number;
    k: number;
    pts: { t: number; o: number }[];
  } | null>(null);

  /* 封面比可视区还高时，把封面带滚到底，先露出挨着轴线的那半截 */
  useEffect(() => {
    const el = coverScrollRef.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [coverScale]);

  const onDown = (e: React.PointerEvent) => {
    if (e.button !== 0) return;
    const el0 = e.target as HTMLElement;
    /* 按钮、导航条和面板都走自己的原生点击/滚动，不在这里抢指针捕获 */
    if (el0.closest("button, .rd-nav, .rd-hpanel")) return;
    /* 封面带右侧的滚动条（大封面时出现）留给原生拖动，别当成平移 */
    const band = coverScrollRef.current;
    if (
      band &&
      el0 === band &&
      band.scrollHeight > band.clientHeight + 1 &&
      e.clientX > band.getBoundingClientRect().right - 16
    ) {
      return;
    }
    stopGlide();
    wheelAnchorRef.current = null;
    setHover(null);
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
    dragRef.current = {
      x0: e.clientX,
      off0: camRef.current.off,
      moved: 0,
      k: camRef.current.k,
      pts: [{ t: performance.now(), o: camRef.current.off }]
    };
  };

  const onMove = (e: React.PointerEvent) => {
    const d = dragRef.current;
    if (!d) return;
    const dx = e.clientX - d.x0;
    if (Math.abs(dx) >= 3) {
      pinRef.current = null;
      needReport.current = true;
    }
    d.moved = Math.max(d.moved, Math.abs(dx));
    jumpTo(d.off0 - dx);
    d.pts.push({ t: performance.now(), o: camRef.current.off });
    if (d.pts.length > 6) d.pts.shift();
  };

  const openDay = (entries: ReadEntry[], day: number, title?: string) => {
    setPanel({ title: title || `${dayStr(day)} · ${entries.length} 本`, day, entries });
  };

  /** 段里挑一天：点哪儿算哪天，键盘单击（detail 为 0）时取中点，最后夹在段里 */
  const segDay = (seg: ReadSeg, ev?: { clientX: number; detail?: number }) => {
    let d = Math.round((seg.d0 + seg.d1) / 2);
    const host = hostRef.current;
    if (ev && ev.detail !== 0 && host) {
      const c = camRef.current;
      d = sc.dayAt((ev.clientX - host.getBoundingClientRect().left + c.off) / c.k);
    }
    return Math.min(seg.d1, Math.max(seg.d0, d));
  };

  /** 那天的书目：起止盖住这一天的都算，重叠几本开几本 */
  const entriesIn = (day: number) =>
    list.filter((e) => {
      const r = readBounds(e);
      return r.a <= day && r.b >= day;
    });

  const openSeg = (seg: ReadSeg, ev?: { clientX: number; detail?: number }) => {
    const day = segDay(seg, ev);
    const entries = entriesIn(day);
    if (!entries.length) return;
    reportFocus(day);
    pinFocus(day);
    openDay(entries, day);
  };

  /** 标尺上的年、月字既是刻度也是入口：点到哪一段就放大到那一段 */
  const zoomPeriod = (day: number, kind: "month" | "year") => {
    const p = dayParts(day);
    const end =
      kind === "year" ? dayNum(`${p.y + 1}-01-01`) : monthFirstOfKey(monthKeyOf(day) + 1);
    const a = sc.xOf(day);
    const z = sc.xOf(end);
    const host = hostRef.current;
    if (!host || z <= a) return;
    const k = Math.min(K_MAX, Math.max(K_MIN, (host.clientWidth * 0.72) / (z - a)));
    const midpoint = (a + z) / 2;
    const center = host.clientWidth / 2;
    const off = clampOff(midpoint * k - center, k);
    wheelAnchorRef.current = null;
    zoomRef.current = { wx: midpoint, cx: center };
    tgtRef.current = { k, off };
    const at = sc.dayAt(midpoint);
    reportFocus(at);
    pinFocus(at);
    onZoomRef.current(k);
    schedule();
  };

  const onUp = (e: React.PointerEvent) => {
    const d = dragRef.current;
    dragRef.current = null;
    if (!d) return;
    try {
      (e.currentTarget as HTMLElement).releasePointerCapture(e.pointerId);
    } catch {
      /* 指针已经没了 */
    }
    if (d.moved < 4) return;
    const a = d.pts[0];
    const b = d.pts[d.pts.length - 1];
    const dt = b.t - a.t;
    if (dt > 8) startGlide((b.o - a.o) / dt);
  };

  const seekFrac = (x: number) => {
    const host = hostRef.current;
    if (!host) return;
    stopGlide();
    pinRef.current = null;
    needReport.current = true;
    jumpTo(x * tgtRef.current.k - host.clientWidth / 2);
  };

  const tk = useMemo(() => {
    if (!view.x1) return [];
    const lo = Math.max(0, navRange.a);
    const hi = Math.min(sc.width, Math.max(lo + 1, navRange.b));
    return ticks(sc, sc.dayAt(view.x0), sc.dayAt(view.x1), view.k || 1)
      .filter((t) => t.x >= lo && t.x < hi)
      .map((t) => {
        /* 年/月刻度的字本身就是入口：那一段有书才给点，没书的年月光是刻度 */
        let hit: { day: number; kind: "month" | "year"; label: string } | null = null;
        if (t.label && (t.kind === "month" || t.kind === "year")) {
          const d = sc.dayAt(t.x + 0.5);
          const p = dayParts(d);
          if (t.kind === "month") {
            const day = monthFirstOfKey(monthKeyOf(d));
            if (monthKeys.has(day)) hit = { day, kind: "month", label: `${p.y}-${String(p.m).padStart(2, "0")}` };
          } else {
            const day = dayNum(`${p.y}-01-01`);
            if (yearKeys.has(day)) hit = { day, kind: "year", label: String(p.y) };
          }
        }
        return { ...t, hit };
      });
  }, [sc, view, navRange.a, navRange.b, monthKeys, yearKeys]);

  const { a: firstX, b: lastX } = boundsRef.current;
  const viewZoom = view.k || initialZoom || 1;
  const metrics = coverMetrics(viewZoom, coverScale);
  const piles = useMemo(
    () => layoutCoverPiles(days, sc, viewZoom, coverScale, firstX, lastX),
    [days, sc, viewZoom, coverScale, firstX, lastX]
  );
  const shownPiles = view.x1 ? piles.filter((pile) => {
    const margin = (COVER_WIDTH * coverScale + COVER_MARGIN) / viewZoom;
    return pile.left - margin < view.x1 && pile.left + pileWorldWidth(pile, metrics) + margin > view.x0;
  }) : [];
  const coverItems = flattenCoverItems(shownPiles, metrics);

  /* 底轴上的阅读带：每段按天计数直接裁到年份区间与视野，段的本数与起点都不动。
     相邻的段各点各的，越压越亮；不再把相邻段并成一条长带，免得丢掉日期与层数 */
  const segs = useMemo(() => {
    if (!view.x1 || !spans.length) return [];
    const k = view.k || initialZoom || 1;
    const pad = 160 / k;
    const va = Math.max(firstX, view.x0 - pad);
    const vb = Math.min(lastX, view.x1 + pad);
    if (!(vb > va)) return [];
    const out: ReadSeg[] = [];
    for (const s of spans) {
      const a = Math.max(va, sc.xOf(s.start));
      const b = Math.min(vb, sc.xOf(s.end));
      if (b - a <= 0) continue;
      /* 日期仍按原始起止夹住：视野切进来的半天不能算成前一天或后一天 */
      const d0 = Math.max(s.start, sc.dayAt(a + 0.01));
      const d1 = Math.min(s.end - 1, Math.max(d0, sc.dayAt(b - 0.01)));
      if (d0 > s.end - 1) continue;
      out.push({ a, b, n: s.count, d0, d1, start: s.start });
    }
    return out;
  }, [spans, sc, view.x0, view.x1, view.k, firstX, lastX, initialZoom]);

  const focusX = Math.min(lastX, Math.max(firstX, sc.xOf(focusDay)));
  const hoveredBounds = hover && readBounds(hover.e);
  const hoverStart = hoveredBounds && Math.max(firstX, sc.xOf(hoveredBounds.a));
  const hoverEnd = hoveredBounds && Math.min(lastX, sc.xOf(hoveredBounds.b + 1));

  const enter = (e: ReadEntry) => (ev: React.SyntheticEvent<HTMLElement>) => {
    const r = ev.currentTarget.getBoundingClientRect();
    /* 封面放大后上半截可能滚在可视区外，浮卡贴着能看见的那条边 */
    const band = coverScrollRef.current?.getBoundingClientRect();
    const top = band ? Math.max(r.top, band.top) : r.top;
    setHover({ e, anchor: { x: r.left + r.width / 2, y: top, side: "top" } });
  };

  return (
    <div
      className="rd-hwrap"
      ref={wrapRef}
      tabIndex={0}
      aria-label="横排阅读封面时间线，方向键按天或周移动"
      onPointerDown={onDown}
      onPointerMove={onMove}
      onPointerUp={onUp}
      onPointerCancel={onUp}
      onKeyDown={(e) => {
        const d = Number.isFinite(focusDay) ? focusDay : sc.first;
        let next: number | null = null;
        if (e.key === "ArrowLeft") next = d - 1;
        else if (e.key === "ArrowRight") next = d + 1;
        else if (e.key === "ArrowUp") next = d - 7;
        else if (e.key === "ArrowDown") next = d + 7;
        else if (e.key.toLowerCase() === "t") next = today;
        if (next == null) return;
        e.preventDefault();
        seekDay(next);
      }}
    >
      <ReadNav ref={navRef} bands={bands} marks={marks} range={navRange} onSeek={seekFrac} />

      <div
        className="rd-hstage"
        ref={hostRef}
        data-cover-scale={coverScale}
        style={{
          ["--rd-hcover-width" as never]: COVER_WIDTH * coverScale + "px",
          ["--rd-hcover-height" as never]: COVER_HEIGHT * coverScale + "px",
          ["--rd-hcover-scale" as never]: coverScale
        }}
      >
        <div className="rd-hcoverscroll" ref={coverScrollRef}>
          <div className="rd-hcovers">
            {coverItems.map((item) => {
              if (item.kind !== "cover") {
                return (
                  <button
                    key={item.key}
                    type="button"
                    className="rd-hcover-more"
                    style={{ ["--wx" as never]: item.wx }}
                    data-read-day={item.pile.day}
                    aria-label={`查看这组的 ${item.pile.entries.length} 本书`}
                    onClick={() => openDay(item.pile.entries, item.pile.day, `${item.pile.entries.length} 本书`)}
                  >
                    +{item.pile.entries.length - MAX_COVERS}
                  </button>
                );
              }
              const titleLayout = fitAxisCoverTitle(item.entry.title, !!item.entry.cover);
              return (
                <button
                  key={item.key}
                  type="button"
                  className="rd-hcover"
                  style={{ ["--wx" as never]: item.wx }}
                  data-id={item.entry.id}
                  data-read-day={finishDay(item.entry)}
                  aria-label={item.entry.title}
                  onMouseEnter={enter(item.entry)}
                  onMouseLeave={() => setHover(null)}
                  onFocus={enter(item.entry)}
                  onBlur={() => setHover(null)}
                  onClick={() => onPick(item.entry.id)}
                >
                  <span className="rd-hcover-face">
                    {item.entry.cover ? <img src={coverUrl(item.entry.cover, item.entry.coverV)} alt="" loading="lazy" /> : null}
                    <span
                      className={"rd-hcover-name" + (titleLayout.single ? " single" : "")}
                      style={{ ["--rd-title-size" as never]: `${titleLayout.size}px` }}
                    >
                      {titleLayout.lines.length === 2 ? (
                        <>
                          {titleLayout.lines[0]}
                          <br />
                          {titleLayout.lines[1]}
                        </>
                      ) : (
                        titleLayout.lines[0]
                      )}
                    </span>
                  </span>
                </button>
              );
            })}
          </div>
        </div>

        <div className="rd-hrail">
          <div className="rd-hline" style={{ ["--wx" as never]: sc.width }} />
          <div
            className="rd-hfocus"
            style={{ ["--wx" as never]: focusX }}
            title={"焦点 " + dayLabel(focusDay)}
          >
            <span>{dayLabel(focusDay)}</span>
          </div>

          {tk.map((t) => (
            <div
              key={t.kind + "-" + t.x.toFixed(1)}
              className={"rd-htk " + t.kind}
              style={{ ["--wx" as never]: t.x, ["--ww" as never]: t.w }}
            >
              {t.hit ? (
                <button
                  type="button"
                  className={"rd-htk-hit " + t.kind}
                  data-kind={t.kind}
                  data-day={dayStr(t.hit.day)}
                  aria-label={`${t.hit.label}，放大到这一段`}
                  title={`${t.hit.label} · 放大`}
                  onClick={() => zoomPeriod(t.hit!.day, t.hit!.kind)}
                >
                  {t.label}
                </button>
              ) : t.label ? (
                <span className="rd-htk-label">{t.label}</span>
              ) : null}
            </div>
          ))}

          {hoverStart != null && hoverEnd != null && hoverEnd > hoverStart ? (
            <span className="rd-hcover-range" style={{ ["--wx" as never]: hoverStart, ["--ww" as never]: hoverEnd - hoverStart }} aria-hidden="true" />
          ) : null}

          {segs.map((s) => {
            const one = s.d0 === s.d1;
            const label = one ? dayStr(s.d0) : `${dayStr(s.d0)} 至 ${dayStr(s.d1)}`;
            return (
              <button
                key={"seg-" + s.start}
                type="button"
                className={"rd-hspan" + (one ? " day" : "")}
                data-kind={one ? "day" : "span"}
                data-day={dayStr(s.d0)}
                style={{ ["--wx" as never]: s.a, ["--ww" as never]: s.b - s.a }}
                aria-label={`${label}，打开书目`}
                title={label}
                onClick={(ev) => openSeg(s, ev)}
              >
                <span className="rd-hspan-bar" style={{ opacity: segStrength(s.n) }} />
              </button>
            );
          })}

        </div>
      </div>

      <div className="rd-hfoot" aria-hidden="true">
        <span>拖动平移 · 滚轮/触控板缩放 · Ctrl+滚轮调整封面大小 · 方向键按天移动</span>
      </div>

      {panel ? (
        <div className="rd-hpanel" role="dialog" aria-label={panel.title}>
          <div className="rd-hpanel-h">
            <b>{panel.title}</b>
            <button className="mini xs" onClick={() => setPanel(null)} aria-label="关闭书目">
              关闭
            </button>
          </div>
          <div className="rd-hpanel-list">
            {panel.entries.map((e) => (
              <button key={e.readingId ?? e.id} className="rd-hpanel-row" onClick={() => onPick(e.id)}>
                <span className="rd-hpanel-cov">
                  {e.cover ? <img src={coverUrl(e.cover, e.coverV)} alt="" loading="lazy" /> : null}
                </span>
                <span className="rd-hpanel-txt">
                  <span className="rd-hpanel-t">{e.title}</span>
                  <span className="rd-hpanel-a">{e.authors.join("、") || "佚名"}</span>
                  <span className="rd-hpanel-d">
                    {e.span ? `${e.start} 至 ${e.end}` : e.end ? e.end : `${e.start} · 仅有开始日期`}
                    {ratingText(e.rating) ? ` · ★ ${ratingText(e.rating)}` : ""}
                  </span>
                </span>
              </button>
            ))}
          </div>
        </div>
      ) : null}

      <ReadTip e={hover ? hover.e : null} anchor={hover ? hover.anchor : null} />
    </div>
  );
});

export default ReadAxis;
