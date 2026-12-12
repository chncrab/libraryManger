import { useEffect, useLayoutEffect, useState } from "react";
import api from "../api";
import type { AuthorBook, AuthorWorks as Works } from "../../shared/readingFeatures";
import type { FieldOption } from "../../shared/types";
import { stateTagStyle } from "./stateColors";
import "./readingFeatures.css";

function readingStatus(book: AuthorBook): string {
  if (book.read) return book.readDay ? book.readDay + " · 已读" : "已读";
  if (book.wishDay != null) return book.wishDay ? book.wishDay + " · 想读" : "想读";
  return "未读";
}

export default function AuthorWorks({ names, currentBook, initialAuthor, ownershipOptions, refresh, onPick, onReady }: {
  names: string[];
  currentBook: string;
  initialAuthor?: string;
  ownershipOptions?: FieldOption[];
  refresh?: number;
  onPick: (id: string, author: string) => void;
  onReady: () => void;
}) {
  const [open, setOpen] = useState(!!initialAuthor);
  const [chosen, setChosen] = useState(initialAuthor);
  const [data, setData] = useState<{ author: string; works: Works }>();
  const [error, setError] = useState<{ author: string; message: string }>();
  const authors = [...new Set(names)];
  const author = chosen && authors.includes(chosen) ? chosen : authors[0];
  const works = data?.author === author ? data?.works : undefined;
  const message = error?.author === author ? error?.message : undefined;

  useEffect(() => {
    if (!open || !author) return;
    let current = true;
    void api.authorWorks(author).then((result) => {
      if (current) {
        setData({ author, works: result });
        setError(undefined);
      }
    }).catch((failure) => {
      if (current) setError({ author, message: failure?.message || "读取作者作品表失败" });
    });
    return () => { current = false; };
  }, [open, author, refresh]);

  useLayoutEffect(() => {
    if (open && (works || message)) onReady();
  }, [open, works, message, onReady]);

  return author ? <section className="reading-feature author-works">
    <h4><button type="button" className="reading-disclosure" aria-expanded={open}
      onClick={() => setOpen(!open)}>作者作品表<span className="reading-arrow" aria-hidden="true" /></button></h4>
    {open ? <>
      {authors.length > 1 ? <div className="reading-feature-actions">
        {authors.map((name) => <button type="button" className="mini" aria-pressed={author === name} key={name}
          onClick={() => setChosen(name)}>{name}</button>)}
      </div> : null}
      {message ? <p role="status">{message}</p> : null}
      {works?.books.map((book) => <div key={book.id} className="reading-feature-row author-work-row">
        <div className="author-work-title">
          {book.id === currentBook ? <span aria-current="true">{book.title}</span> :
            <button type="button" className="reading-book-link" onClick={() => onPick(book.id, author)}>{book.title}</button>}
          {(book.states ?? (book.owned ? ["拥有"] : [])).map((tag) => <span className="author-owned" key={tag}
            style={stateTagStyle(tag, ownershipOptions?.find((option) => option.name === tag)?.color)}>{tag}</span>)}
        </div>
        <span className="dim author-work-status">{readingStatus(book)}</span>
      </div>)}
      {works?.books.length === 0 ? <p className="dim">书库暂无该作者的作品</p> : null}
      {!works && !message ? <p className="dim">正在读取作品…</p> : null}
    </> : null}
  </section> : null;
}
