import { useEffect, useRef, useState } from "react";
import api from "../api";
import type { BookPatch, BookRow } from "../../shared/types";
import { isbnSourceUrl, type EditionIsbn } from "../../shared/isbn";
import { normalizeIsbn } from "../../shared/isbnCore";
import "./BookIsbnFields.css";

function editionDetails(item: EditionIsbn): string {
  const p = item.evidence;
  return p ? [p.author, p.publisher, p.date, p.language, p.edition, p.format, p.translator && "译者 " + p.translator]
    .filter(Boolean).join(" · ") : "";
}

export default function BookIsbnFields({ book, editable, onChange }: {
  book: BookRow; editable: boolean; onChange: (patch: BookPatch) => void;
}) {
  const [editingPublisher, setEditingPublisher] = useState(false);
  const [publisherDraft, setPublisherDraft] = useState(book.firstEditionPublisher || "");
  const [editingIsbn, setEditingIsbn] = useState(false);
  const [isbnDraft, setIsbnDraft] = useState(book.firstEditionIsbn?.isbn || "");
  const [notice, setNotice] = useState("");
  const publisherInputRef = useRef<HTMLInputElement>(null);
  const isbnInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    setEditingPublisher(false);
    setPublisherDraft(book.firstEditionPublisher || "");
    setEditingIsbn(false);
    setIsbnDraft(book.firstEditionIsbn?.isbn || "");
    setNotice("");
  }, [book.id]);

  useEffect(() => {
    if (!editingPublisher) setPublisherDraft(book.firstEditionPublisher || "");
  }, [book.firstEditionPublisher, editingPublisher]);

  useEffect(() => {
    if (!editingIsbn) setIsbnDraft(book.firstEditionIsbn?.isbn || "");
  }, [book.firstEditionIsbn?.isbn, editingIsbn]);

  useEffect(() => {
    if (editingPublisher) publisherInputRef.current?.focus();
  }, [editingPublisher]);

  useEffect(() => {
    if (editingIsbn) isbnInputRef.current?.focus();
  }, [editingIsbn]);

  if (
    book.firstEditionIsbn === undefined &&
    book.currentEditionIsbn === undefined &&
    book.firstEditionPublisher === undefined
  ) {
    return null;
  }

  const commitPublisher = () => {
    const next = publisherDraft.trim().slice(0, 200);
    setEditingPublisher(false);
    if (next !== (book.firstEditionPublisher || "")) {
      onChange({ firstEditionPublisher: next });
    }
  };

  const cancelPublisher = () => {
    setPublisherDraft(book.firstEditionPublisher || "");
    setEditingPublisher(false);
  };

  const commitIsbn = () => {
    const trimmed = isbnDraft.trim();
    if (!trimmed) {
      setNotice("");
      setEditingIsbn(false);
      if (book.firstEditionIsbn) onChange({ firstEditionIsbn: null });
      return;
    }
    const normalized = normalizeIsbn(trimmed);
    if (!normalized) {
      setNotice("ISBN 校验失败，请检查位数和末位校验码");
      return;
    }
    setNotice("");
    setEditingIsbn(false);
    if (normalized !== (book.firstEditionIsbn?.isbn || "")) {
      const next = book.firstEditionIsbn?.isbn === normalized ? book.firstEditionIsbn : { isbn: normalized };
      onChange({ firstEditionIsbn: next });
    }
  };

  const cancelIsbn = () => {
    setIsbnDraft(book.firstEditionIsbn?.isbn || "");
    setNotice("");
    setEditingIsbn(false);
  };

  return <div className="isbn-fields">
    <div className="isbn-field-row">
      <span>初版出版社</span>
      <div className="ctl">
        {editingPublisher && editable ? (
          <input
            ref={publisherInputRef}
            className="isbn-inline-input"
            aria-label="初版出版社"
            maxLength={200}
            value={publisherDraft}
            placeholder="点击填写"
            onChange={(event) => setPublisherDraft(event.target.value)}
            onBlur={commitPublisher}
            onKeyDown={(event) => {
              if (event.key === "Enter" && !event.nativeEvent.isComposing) {
                event.preventDefault();
                commitPublisher();
              } else if (event.key === "Escape") {
                event.preventDefault();
                cancelPublisher();
              }
            }}
          />
        ) : editable ? (
          <button
            type="button"
            className="catalog-field-display"
            aria-label="编辑初版出版社"
            onClick={() => {
              setPublisherDraft(book.firstEditionPublisher || "");
              setEditingPublisher(true);
            }}
          >
            {book.firstEditionPublisher ? book.firstEditionPublisher : <span className="dim">点击填写</span>}
          </button>
        ) : (
          <span>{book.firstEditionPublisher || "—"}</span>
        )}
      </div>
    </div>
    <div className="isbn-field-row">
      <span>初版 ISBN</span>
      <div className="ctl">
        {editingIsbn && editable ? (
          <input
            ref={isbnInputRef}
            className="isbn-inline-input tabular"
            aria-label="初版 ISBN"
            inputMode="numeric"
            maxLength={100}
            value={isbnDraft}
            placeholder="点击填写"
            onChange={(event) => {
              setIsbnDraft(event.target.value);
              setNotice("");
            }}
            onBlur={commitIsbn}
            onKeyDown={(event) => {
              if (event.key === "Enter" && !event.nativeEvent.isComposing) {
                event.preventDefault();
                commitIsbn();
              } else if (event.key === "Escape") {
                event.preventDefault();
                cancelIsbn();
              }
            }}
          />
        ) : editable ? (
          <button
            type="button"
            className="catalog-field-display"
            aria-label="编辑初版 ISBN"
            onClick={() => {
              setIsbnDraft(book.firstEditionIsbn?.isbn || "");
              setNotice("");
              setEditingIsbn(true);
            }}
          >
            {book.firstEditionIsbn?.isbn
              ? <span className="isbn-number">{book.firstEditionIsbn.isbn}</span>
              : <span className="dim">点击填写</span>}
          </button>
        ) : (
          <span>{book.firstEditionIsbn?.isbn || "—"}</span>
        )}
        {notice && <p className="isbn-inline-error" role="status">{notice}</p>}
        {book.firstEditionIsbn?.evidence && <details className="isbn-source">
          <summary>版本依据</summary>
          <p>{editionDetails(book.firstEditionIsbn)}</p>
          {book.firstEditionIsbn.evidence.sources.filter(isbnSourceUrl).map((url, index) =>
            <button className="mini" type="button" key={url}
              onClick={() => void api.openIsbnSource(url).catch(() => setNotice("无法打开来源链接"))}>来源 {index + 1}</button>)}
        </details>}
      </div>
    </div>
  </div>;
}
