import { useEffect, useRef, useState } from "react";
import type { AuthorDetails, AuthorMergePreview, AuthorPatch, AuthorProfile, AuthorSuggestion } from "../../shared/authors";
import api from "../api";

function portraitData(file: File) {
  return new Promise<string>((resolve, reject) => {
    if (file.size > 480 * 1024 || !["image/jpeg", "image/png", "image/webp"].includes(file.type)) {
      reject(new Error("请选择小于 480 KB 的 JPG、PNG 或 WebP 图片"));
      return;
    }
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(new Error("无法读取头像图片"));
    reader.readAsDataURL(file);
  });
}

const labels: Record<keyof AuthorPatch, string> = {
  name: "姓名", originalName: "原名", country: "国籍", aliases: "别名", bio: "简介"
};
const renderValue = (value: string | string[] | undefined) => (Array.isArray(value) ? value.join("、") : value) || "—";

export default function AuthorProfileDialog({ author, mode, onClose, onChanged, onMerged }: {
  author: AuthorProfile; mode: "profile" | "merge" | "ai"; onClose: () => void;
  onChanged: () => void; onMerged: (id: number) => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [patch, setPatch] = useState<AuthorPatch>({
    name: author.name, originalName: author.originalName, country: author.country,
    aliases: author.aliases, bio: author.bio
  });
  const [aliasInput, setAliasInput] = useState(author.aliases.join("、"));
  const [people, setPeople] = useState<AuthorDetails[]>([]);
  const [target, setTarget] = useState("");
  const [preview, setPreview] = useState<AuthorMergePreview>();
  const [suggestion, setSuggestion] = useState<AuthorSuggestion>();
  const [selected, setSelected] = useState<(keyof AuthorPatch)[]>([]);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  useEffect(() => {
    dialog.current?.showModal();
    if (mode !== "merge") return;
    let live = true;
    api.listAuthors().then((list) => { if (live) setPeople(list.filter((person) => person.id !== author.id)); },
      (e: Error) => { if (live) setMessage(e.message); });
    return () => { live = false; };
  }, [author.id, mode]);

  async function perform(action: () => Promise<void>) {
    if (busy) return;
    setBusy(true);
    setMessage("");
    try { await action(); }
    catch (error) { setMessage((error as Error).message || "操作未完成"); }
    finally { setBusy(false); }
  }

  return <dialog ref={dialog} className="author-profile-dialog" onCancel={(event) => {
    event.preventDefault();
    if (!busy) onClose();
  }}>
    <header><h2>{mode === "profile" ? "编辑作者资料" : mode === "merge" ? "合并别名" : "AI 补全作者资料"}</h2></header>
    {mode === "profile" && <form onSubmit={(event) => {
      event.preventDefault();
      void perform(async () => {
        const aliases = aliasInput.split(/[、，,\n]/).map((value) => value.trim()).filter(Boolean);
        await api.updateAuthorProfile(author.id, { ...patch, aliases });
        onChanged();
        onClose();
      });
    }}>
      {(["name", "originalName", "country"] as const).map((key) => <label key={key}>
        {labels[key]}<input required={key === "name"} maxLength={key === "country" ? 80 : 256}
          value={patch[key]} onChange={(e) => setPatch({ ...patch, [key]: e.target.value })} />
      </label>)}
      <label>别名<input value={aliasInput} onChange={(e) => setAliasInput(e.target.value)} placeholder="用顿号分隔" /></label>
      <label>简介<textarea maxLength={8000} value={patch.bio} rows={5}
        onChange={(e) => setPatch({ ...patch, bio: e.target.value })} /></label>
      <div className="author-profile-actions">
        <label>更换头像<input type="file" accept="image/jpeg,image/png,image/webp" disabled={busy} onChange={(e) => {
          const file = e.target.files?.[0];
          e.target.value = "";
          if (file) void perform(async () => { await api.setAuthorAvatar(author.id, await portraitData(file)); onChanged(); });
        }} /></label>
        <button type="button" disabled={busy || !author.avatar} onClick={() =>
          void perform(async () => { await api.clearAuthorAvatar(author.id); onChanged(); })}>清除头像</button>
      </div>
      {message && <p role="alert">{message}</p>}
      <footer><button type="button" disabled={busy} onClick={onClose}>取消</button><button disabled={busy}>保存</button></footer>
    </form>}
    {mode === "merge" && <>
      <label>将「{author.name}」并入
        <select value={target} disabled={busy} onChange={(e) => { setTarget(e.target.value); setPreview(undefined); }}>
          <option value="">选择保留的作者</option>
          {people.map((row) => <option value={row.id} key={row.id}>{row.name}{row.originalName !== row.name ? ` · ${row.originalName}` : ""} · {row.bookCount} 册</option>)}
        </select>
      </label>
      {preview && <section className="author-profile-preview">
        <p>保留 {preview.target.name}{preview.target.originalName ? `（${preview.target.originalName}）` : ""} · {preview.target.country || "国籍未填"}</p>
        <p>别名 {preview.aliases.join("、") || "—"}</p>
        <p>迁移 {preview.books} 册 · {preview.series} 个系列</p>
        <p>重叠记录：想读 {preview.wishConflicts} · 推荐 {preview.pickConflicts} · 收藏 {preview.favoriteConflicts}</p>
        <p>重叠记录保留目标作者已有的内容。</p>
      </section>}
      {message && <p role="alert">{message}</p>}
      <footer><button type="button" disabled={busy} onClick={onClose}>取消</button>
        {preview ? <button type="button" disabled={busy} onClick={() => void perform(async () => {
          const id = await api.mergeAuthors(author.id, Number(target), preview);
          onChanged();
          onMerged(id);
        })}>确认合并</button> :
          <button type="button" disabled={!target || busy} onClick={() => void perform(async () => {
            setPreview(await api.previewAuthorMerge(author.id, Number(target)));
          })}>预览合并</button>}
      </footer>
    </>}
    {mode === "ai" && <>
      {suggestion && <>
        <div className="author-profile-preview">{(Object.keys(suggestion.profile) as (keyof AuthorPatch)[]).map((key) =>
          <label className="author-profile-compare" key={key}><input type="checkbox" checked={selected.includes(key)} onChange={(e) =>
            setSelected((fields) => e.target.checked ? [...fields, key] : fields.filter((field) => field !== key))} />
            <b>{labels[key]}</b><span>原值 {renderValue(author[key])}</span><span>建议 {renderValue(suggestion.profile[key])}</span>
          </label>)}</div>
        <p>{suggestion.sources.map((url, index) => <a key={url} href={url} target="_blank" rel="noreferrer">来源 {index + 1} </a>)}</p>
      </>}
      {message && <p role="alert">{message}</p>}
      <footer><button type="button" disabled={busy} onClick={onClose}>取消</button>
        {suggestion ? <button type="button" disabled={busy || !selected.length} onClick={() => void perform(async () => {
          await api.updateAuthorProfile(author.id, Object.fromEntries(selected.map((key) => [key, suggestion.profile[key]])));
          onChanged();
          onClose();
        })}>保存所选建议</button> :
          <button type="button" disabled={busy} onClick={() => void perform(async () => {
            const result = await window.bookAi.author({
              name: author.name, originalName: author.originalName, country: author.country,
              sampleTitles: [...new Set(author.books.map((book) => book.title))].slice(0, 3)
            });
            if (!result.ok) throw new Error(result.message);
            setSuggestion(result.value);
          })}>{busy ? "正在查询…" : "查询作者资料"}</button>}
      </footer>
    </>}
  </dialog>;
}
