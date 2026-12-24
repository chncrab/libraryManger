import { useRef, useState } from "react";
import type { AuthorDetails } from "../../shared/authors";
import api from "../api";
import "./authorPage.css";

export default function AuthorFollowButton({ author, canWrite, labeled = false, onChanged, onError }: {
  author: Pick<AuthorDetails, "id" | "name" | "favorite">;
  canWrite: boolean;
  labeled?: boolean;
  onChanged: (favorite: boolean) => void;
  onError: (message: string) => void;
}) {
  const saving = useRef(false);
  const [busy, setBusy] = useState(false);
  const action = `${author.favorite ? "取消关注" : "关注"} ${author.name}`;

  async function toggle() {
    if (!canWrite || saving.current) return;
    saving.current = true;
    setBusy(true);
    try {
      onChanged(await api.setAuthorFavorite(author.id, !author.favorite));
    } catch (error) {
      onError(error instanceof Error ? error.message : "暂时无法更新关注状态");
    } finally {
      saving.current = false;
      setBusy(false);
    }
  }

  return <button type="button" className={labeled ? "author-follow-button with-label" : "author-follow-button"}
    title={action} aria-label={action} aria-pressed={author.favorite} disabled={!canWrite || busy}
    onClick={() => void toggle()}>
    <svg viewBox="0 0 24 24" aria-hidden="true">
      <path d="M12 20.5 4.8 13.9C-1 8.6 6.6 2 12 8.1 17.4 2 25 8.6 19.2 13.9Z" />
    </svg>
    {labeled && <span>{author.favorite ? "已关注" : "关注"}</span>}
  </button>;
}
