import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import api, { coverUrl } from "../api";
import { localReadingDay } from "../../shared/readingFeatures";
import { drawNextRecommendation, recommendBooks, summariseYear, type InsightBook, type InsightReading, type YearSummary } from "../../shared/readingInsights";
import { noteDisplayTitle, type ReadingNoteRow } from "../../shared/readingNotes";
import "./readingFeatures.css";

export default function ReadingExtras({ kind, editable, detailOpen, refresh, onClose, onPick, onSaved }: {
  kind: "next" | "annual";
  editable: boolean;
  detailOpen: boolean;
  refresh: number;
  onClose: () => void;
  onPick: (book: string) => void;
  onSaved: () => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const backdropPress = useRef(false);
  function onBackdrop(event: React.MouseEvent<HTMLDialogElement>) {
    if (event.target !== event.currentTarget) return false;
    const rect = event.currentTarget.getBoundingClientRect();
    return event.clientX < rect.left || event.clientX > rect.right || event.clientY < rect.top || event.clientY > rect.bottom;
  }
  useLayoutEffect(() => {
    const node = dialog.current;
    if (!detailOpen) node?.showModal();
    return () => { if (node?.open) node.close(); };
  }, [detailOpen]);
  return <dialog ref={dialog} className="reading-dialog" aria-labelledby="reading-extras-title"
    onPointerDown={(event) => { backdropPress.current = onBackdrop(event); }}
    onClick={(event) => {
      const startedOutside = backdropPress.current;
      backdropPress.current = false;
      if (startedOutside && onBackdrop(event)) onClose();
    }}
    onCancel={(event) => { event.preventDefault(); onClose(); }}>
    <header className="reading-feature-head">
      <h3 id="reading-extras-title">{kind === "next" ? "下一本读什么" : "年度阅读回顾"}</h3>
      <button type="button" className="xbtn" onClick={onClose} aria-label="关闭">×</button>
    </header>
    {kind === "next" ? <NextBook editable={editable} refresh={refresh} onPick={onPick} onSaved={onSaved} /> : <Annual />}
  </dialog>;
}

type RecommendationMode = "series" | "oldest" | "standalone";
type RecommendationRound = ReturnType<typeof drawNextRecommendation>;

function NextBook({ editable, refresh, onPick, onSaved }: {
  editable: boolean;
  refresh: number;
  onPick: (book: string) => void;
  onSaved: () => void;
}) {
  const [books, setBooks] = useState<InsightBook[]>();
  const [mode, setMode] = useState<RecommendationMode>("series");
  const [rounds, setRounds] = useState<Partial<Record<RecommendationMode, RecommendationRound>>>({});
  const [media, setMedia] = useState("");
  const [category, setCategory] = useState("");
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState("");
  useEffect(() => {
    let current = true;
    void api.readingRecommendations().then((rows) => { if (current) setBooks(rows); })
      .catch((error) => { if (current) setStatus(error?.message || "读取推荐失败"); });
    return () => { current = false; };
  }, [refresh]);
  const { choices } = useMemo(() => recommendBooks(books ?? [], mode, {
    media: media || undefined, category: category || undefined
  }), [books, mode, media, category]);
  const round = rounds[mode];
  const choice = choices.find(({ book }) => book.id === round?.selectedId);
  useEffect(() => {
    if (!choices.length || choice) return;
    const next = drawNextRecommendation(choices.map(({ book }) => book.id), "", round?.seen ?? []);
    setRounds((previous) => ({ ...previous, [mode]: next }));
  }, [choices, choice, round, mode]);
  function resetRound() {
    setRounds({});
    setStatus("");
  }
  const mediaTypes = [...new Set(books?.map((row) => row.mediaType))].sort();
  const categories = [...new Set(books?.flatMap((row) => row.categories))].sort((a, b) => a.localeCompare(b, "zh"));

  async function act(bookId: string, operation: "start" | "wish") {
    setBusy(true);
    setStatus("");
    try {
      const day = localReadingDay();
      if (operation === "start") {
        const result = await api.startReadingEntry(bookId, day);
        if (!result.ok) { setStatus(result.msg); return; }
        setBooks((current) => current?.map((book) => book.id === bookId ? { ...book, active: true } : book));
        onPick(bookId);
      } else {
        const result = await api.saveReadingWish(bookId, day);
        if (!result.ok) { setStatus(result.msg); return; }
        setBooks((current) => current?.map((book) => book.id === bookId ? { ...book, wishDay: result.value } : book));
        setStatus("已标为想读");
      }
      onSaved();
    } catch (error) {
      setStatus(error instanceof Error ? error.message : operation === "start" ? "未能开始阅读" : "未能保存想读状态");
    } finally { setBusy(false); }
  }

  return <div className="reading-dialog-body">
    <div className="seg">
      {([["series", "接着读系列"], ["oldest", "翻翻存书"], ["standalone", "换一本单册"]] as const).map(([key, label]) =>
        <button type="button" className={key === mode ? "on" : ""} key={key} onClick={() => {
          if (key !== mode) { setMode(key); setStatus(""); }
        }}>{label}</button>)}
    </div>
    {books ? <div className="reading-feature-actions">
      <label>媒介 <select value={media} onChange={(event) => { setMedia(event.target.value); resetRound(); }}>
        <option value="">全部</option>{mediaTypes.map((value) => <option key={value}>{value}</option>)}
      </select></label>
      <label>分类 <select value={category} onChange={(event) => { setCategory(event.target.value); resetRound(); }}>
        <option value="">全部</option>{categories.map((value) => <option key={value}>{value}</option>)}
      </select></label>
    </div> : null}
    {choice ? <section className="reading-suggestion">
      {choice.book.cover ? <img src={coverUrl(choice.book.cover, choice.book.coverV)} alt="" /> : null}
      <div>
        <h4>{choice.book.title}</h4>
        <p>{choice.book.authors.join("、")}</p>
        {mode === "oldest" ? <>
          <p className="dim">分类 · {choice.book.categories.join("、") || "未分类"}</p>
          <p className="dim">拥有 · {choice.book.ownership?.join("、") || "已拥有"}</p>
        </> : <p className="dim">{choice.reason}{choice.book.active ? " · 在读" : ""}</p>}
        <div className="reading-feature-actions">
          <button type="button" className="mini" disabled={busy || choices.length < 2}
            onClick={() => {
              setStatus("");
              const next = drawNextRecommendation(choices.map(({ book }) => book.id), choice.book.id, round?.seen ?? []);
              setRounds((previous) => ({ ...previous, [mode]: next }));
            }}>换一本</button>
          <button type="button" className="mini" disabled={busy} onClick={() => onPick(choice.book.id)}>查看详情</button>
          {editable && !choice.book.active ? <button type="button" className="mini primary" disabled={busy}
            onClick={() => void act(choice.book.id, "start")}>开始阅读</button> : null}
          {editable ? <button type="button" className="mini reading-wish-action" disabled={busy || choice.book.wishDay != null}
            onClick={() => void act(choice.book.id, "wish")}>{choice.book.wishDay != null ? "已标想读" : "想读"}</button> : null}
        </div>
      </div>
    </section> : books ? !choices.length && <p className="dim">当前条件下没有合适的存书</p> :
      !status ? <p className="dim">正在读取书库…</p> : null}
    {status ? <p role="status">{status}</p> : null}
  </div>;
}

function reviewExcerpt(markdown: string): string {
  const lines = markdown.replace(/^\ufeff/, "").split(/\r?\n/);
  const quote = lines.findIndex((line) => /^\s*>\s*\S/.test(line));
  const parts: string[] = [];
  if (quote >= 0) {
    for (const line of lines.slice(quote)) {
      if (!/^\s*>/.test(line)) break;
      parts.push(line.replace(/^\s*>\s*/, ""));
    }
  } else {
    for (const line of lines) {
      if (!line.trim() && parts.length) break;
      if (!line.trim() || /^\s*(?:#{1,6}\s|!\[|[-*_]{3,}\s*$)/.test(line)) continue;
      parts.push(line);
    }
  }
  return Array.from(parts.join(" ")
    .replace(/!\[[^\]]*\]\([^)]*\)/g, "")
    .replace(/\[([^\]]+)\]\([^)]*\)/g, "$1")
    .replace(/[*_`]/g, "").replace(/\s+/g, " ").trim()).slice(0, 160).join("");
}

function wrapText(context: CanvasRenderingContext2D, value: string, maxWidth: number, maxLines: number): string[] {
  const lines: string[] = [];
  let line = "";
  for (const char of Array.from(value.replace(/\s+/g, " ").trim())) {
    if (context.measureText(line + char).width > maxWidth && line) {
      lines.push(line);
      if (lines.length === maxLines) {
        lines[maxLines - 1] = lines[maxLines - 1].slice(0, -1) + "…";
        return lines;
      }
      line = "";
    }
    line += char;
  }
  if (line) lines.push(line);
  return lines;
}

function drawAnnual(
  canvas: HTMLCanvasElement,
  year: number,
  report: YearSummary,
  books: InsightBook[],
  quotes: Record<string, string>,
  extraExcerpts: { title: string; quote: string }[] = []
) {
  canvas.width = 1040;
  canvas.height = 390 + books.length * 102 + extraExcerpts.length * 82 + Math.min(report.series.length, 3) * 38;
  const context = canvas.getContext("2d");
  if (!context) return;
  const font = (size: number, bold = false) => { context.font = `${bold ? "bold " : ""}${size}px "Microsoft YaHei", sans-serif`; };
  context.fillStyle = "#f7f0df";
  context.fillRect(0, 0, canvas.width, canvas.height);
  context.fillStyle = "#283d35";
  context.fillRect(0, 0, canvas.width, 174);
  context.fillStyle = "#fff5df";
  font(64, true);
  context.fillText(String(year), 58, 104);
  font(35);
  context.fillText("年度阅读回顾", 235, 103);
  const stats = [[report.bookCount, "读完册数"], [report.times, "阅读次数"], [report.rereads, "重读次数"]] as const;
  stats.forEach(([value, label], index) => {
    const x = 62 + index * 320;
    context.fillStyle = "#283d35";
    font(43, true);
    context.fillText(String(value), x, 243);
    font(22);
    context.fillText(label, x, 278);
  });
  let top = 338;
  for (const book of books) {
    context.fillStyle = "#96764e";
    context.fillRect(62, top - 28, 5, 61);
    context.fillStyle = "#283d35";
    font(27, true);
    context.fillText(wrapText(context, book.title, 885, 1)[0] || "", 86, top);
    font(20);
    const caption = quotes[book.id] || book.authors.join("、");
    wrapText(context, caption, 875, 2).forEach((line, i) => context.fillText(line, 86, top + 29 + i * 24));
    top += 102;
  }
  for (const excerpt of extraExcerpts) {
    context.fillStyle = "#5b7d64";
    context.fillRect(62, top - 24, 4, 48);
    context.fillStyle = "#283d35";
    font(20, true);
    context.fillText(wrapText(context, excerpt.title, 885, 1)[0] || "", 82, top);
    font(18);
    wrapText(context, excerpt.quote, 880, 2).forEach((line, i) => context.fillText(line, 82, top + 26 + i * 22));
    top += 82;
  }
  if (report.series.length) {
    font(22, true);
    context.fillText("读完库内已登记的系列卷", 62, top);
    font(19);
    for (const name of report.series.slice(0, 3)) {
      top += 34;
      context.fillText(wrapText(context, name, 890, 1)[0] || "", 65, top);
    }
  }
}

function Annual() {
  const [data, setData] = useState<{ books: InsightBook[]; readings: InsightReading[] }>();
  const [year, setYear] = useState(new Date().getFullYear());
  const [yearNotes, setYearNotes] = useState<ReadingNoteRow[]>([]);
  const [pickedNoteIds, setPickedNoteIds] = useState<string[]>([]);
  const [selected, setSelected] = useState<string[]>([]);
  const [quotes, setQuotes] = useState<Record<string, string>>({});
  const [quoteFeedback, setQuoteFeedback] = useState<Record<string, string>>({});
  const [quoting, setQuoting] = useState<string>();
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);
  const canvas = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    let current = true;
    void api.readingAnnual().then((result) => { if (current) setData(result); })
      .catch((error) => { if (current) setMessage(error?.message || "读取年度记录失败"); });
    return () => { current = false; };
  }, []);
  const report = useMemo(() => data && summariseYear(data.books, data.readings, year), [data, year]);
  const choices = useMemo(() => {
    if (!data || !report) return [];
    const completeIds = new Set(data.readings.filter((item) => item.completed && item.end.startsWith(String(year) + "-")).map((item) => item.bookId));
    const favourites = report.favourites.map(({ book }) => book);
    const chosen = new Set(favourites.map((book) => book.id));
    return [...favourites, ...data.books.filter((book) => completeIds.has(book.id) && !chosen.has(book.id))];
  }, [data, report, year]);
  const [chosenYear, setChosenYear] = useState<number>();
  const displayed = useMemo(() => chosenYear === year ? selected : choices.slice(0, 3).map((book) => book.id),
    [chosenYear, year, selected, choices]);
  const displayedBooks = useMemo(() => displayed.flatMap((id) => choices.find((book) => book.id === id) ?? []), [displayed, choices]);
  useEffect(() => {
    let current = true;
    void api.notesList({ from: `${year}-01-01`, to: `${year}-12-31` })
      .then((rows) => { if (current) setYearNotes(rows.filter((n) => n.quote.trim())); })
      .catch(() => { if (current) setYearNotes([]); });
    return () => { current = false; };
  }, [year]);
  const pickedExcerpts = useMemo(
    () => yearNotes
      .filter((n) => pickedNoteIds.includes(n.id))
      .map((n) => ({ title: noteDisplayTitle(n), quote: n.quote })),
    [yearNotes, pickedNoteIds]
  );
  useEffect(() => {
    if (report && canvas.current) drawAnnual(canvas.current, year, report, displayedBooks, quotes, pickedExcerpts);
  }, [report, year, displayedBooks, quotes, pickedExcerpts]);

  async function quote(book: InsightBook) {
    setQuoting(book.id);
    const reportQuote = (message: string) => setQuoteFeedback((items) => ({ ...items, [book.id]: message }));
    reportQuote("正在读取书评…");
    try {
      const result = await api.getBook(book.id);
      let text = reviewExcerpt(result?.review?.md ?? "");
      let source = "单册书评";
      if (!text && book.seriesId !== null) {
        text = reviewExcerpt((await api.seriesReview(book.seriesId))?.md ?? "");
        source = "系列总评";
      }
      if (!text) { reportQuote("没有可用的书评正文，可在上方手动填写摘录。"); return; }
      setQuotes((items) => ({ ...items, [book.id]: text }));
      reportQuote("已选用" + source);
    } catch {
      reportQuote("未能读取书评，请重试或手动填写。");
    } finally { setQuoting(undefined); }
  }

  async function exportPng() {
    const target = canvas.current;
    if (!target) return;
    setBusy(true);
    setMessage("");
    try {
      const image = await new Promise<Blob | null>((resolve) => target.toBlob(resolve, "image/png"));
      if (!image) throw new Error("未能生成 PNG");
      const ok = await api.saveAnnualPng(year, new Uint8Array(await image.arrayBuffer()));
      if (ok) setMessage("年度回顾已导出");
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "导出失败");
    } finally { setBusy(false); }
  }

  const years = [...new Set([new Date().getFullYear(), ...data?.readings.map((item) => Number(item.end.slice(0, 4))) ?? []])]
    .filter((value) => value >= 1000 && value <= 9999).sort((a, b) => b - a);
  return <div className="reading-dialog-body">
    <div className="reading-feature-actions">
      <label>年份 <select value={year} onChange={(event) => { setYear(Number(event.target.value)); setChosenYear(undefined); }}>
        {years.map((value) => <option key={value}>{value}</option>)}
      </select></label>
      <button type="button" className="mini primary" disabled={!report || busy} onClick={() => void exportPng()}>导出 PNG</button>
    </div>
    {message ? <p role="status">{message}</p> : null}
    {report ? <>
      <canvas className="reading-annual-preview" ref={canvas} aria-label={`${year} 年读完 ${report.bookCount} 册，${report.times} 次，重读 ${report.rereads} 次`} />
      {choices.length ? <>
        <fieldset className="reading-annual-choices">
          <legend>展示书目（最多 6 本）</legend>
          {choices.map((book) => {
            const include = displayed.includes(book.id);
            return <label key={book.id}><input type="checkbox" checked={include} disabled={!include && displayed.length >= 6}
              onChange={() => { setChosenYear(year); setSelected(include ? displayed.filter((id) => id !== book.id) : [...displayed, book.id]); }} />{book.title}</label>;
          })}
        </fieldset>
        {displayedBooks.map((book) => <div className="reading-feature-row" key={book.id}>
          <label>{book.title}的摘录 <input value={quotes[book.id] ?? ""} maxLength={160} disabled={quoting === book.id} onChange={(event) =>
            setQuotes((items) => ({ ...items, [book.id]: event.target.value }))} /></label>
          <button type="button" className="mini" disabled={!!quoting} onClick={() => void quote(book)}>选用书评摘录</button>
          {quoteFeedback[book.id] ? <p className="reading-quote-feedback dim" role="status">{quoteFeedback[book.id]}</p> : null}
        </div>)}
      </> : <p className="dim">这一年暂无带读完日期的记录</p>}
      {yearNotes.length ? (
        <fieldset className="reading-annual-choices">
          <legend>本年摘录与笔记候选（仅纳入勾选内容）</legend>
          {yearNotes.map((note) => {
            const checked = pickedNoteIds.includes(note.id);
            return (
              <label key={note.id}>
                <input
                  type="checkbox"
                  checked={checked}
                  onChange={() => setPickedNoteIds((prev) =>
                    checked ? prev.filter((id) => id !== note.id) : [...prev, note.id])}
                />
                <span>{noteDisplayTitle(note)} · {note.quote.slice(0, 48)}{note.quote.length > 48 ? "…" : ""}</span>
              </label>
            );
          })}
        </fieldset>
      ) : null}
    </> : !message ? <p className="dim">正在汇总阅读记录…</p> : null}
  </div>;
}
