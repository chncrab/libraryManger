import type { BooklibApi } from "../shared/types";
import type { NasApi } from "../shared/nas";
import type { BookAiApi } from "../shared/bookAi";

declare global {
  interface Window {
    api: BooklibApi;
    nasApi: NasApi;
    bookAi: BookAiApi;
  }
}

// Observe confirmed writes only. An IPC rejection or a discarded draft has no activity.
const listeners = new Set<(id: string, action: string, title?: string, batch?: string) => void>();
export function onBookWrite(listener: (id: string, action: string, title?: string, batch?: string) => void) {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}
async function observe<T>(request: Promise<T>, id: string, action: string, batch?: string): Promise<T> {
  const current = [...listeners];
  const result = await request;
  const saved = result as {ok?: boolean; title?: string; book?: {id:string;title:string}};
  if (result && saved.ok !== false) {
    for (const listener of current) if (listeners.has(listener)) {
      listener(saved.book?.id ?? id, action, saved.book?.title ?? saved.title, batch);
    }
  }
  return result;
}
const raw = window.api;
const api: BooklibApi = {
  ...raw,
  updateBook: (id, patch, expected, batch, tableEdit) => observe(raw.updateBook(id,patch,expected,batch,tableEdit),id,
    patch.isRead ? "读毕" : patch.isReading ? "开始阅读" : "rating" in patch ? "修改评分" : "wishDay" in patch ? "修改想读" : "修改书目",batch),
  createDraftBook: (patch,batch) => observe(raw.createDraftBook(patch,batch),"","新增书目",batch),
  deleteBook: (id,batch) => observe(raw.deleteBook(id,batch),id,"移入回收站",batch),
  startReadingEntry: (id,day) => observe(raw.startReadingEntry(id,day),id,"开始阅读"),
  applyReadingEntries: (id,versions,ops) => {
    const last = ops.at(-1);
    const action = last?.kind === "save" && last.patch.state === "completed" ? "读毕" : "修改阅读记录";
    return observe(raw.applyReadingEntries(id,versions,ops),id,action);
  },
  saveReadingWish: (id,day) => observe(raw.saveReadingWish(id,day),id,"修改想读"),
  saveReadingEntry: (id,entry,patch) => observe(raw.saveReadingEntry(id,entry,patch),id,"修改阅读记录"),
  deleteReadingReread: (id,entry,revision) => observe(raw.deleteReadingReread(id,entry,revision),id,"删除阅读记录")
};

export default api;

/** 封面图地址。文件名由书派生，换封面后常常跟换之前同名，
    只给文件名的话地址一个字不变，界面就还挂着旧图。
    所以带一个版本参数，传书或系列的 updated_at，换过封面地址就跟着变 */
export const coverUrl = (file: string, ver?: string): string =>
  file ? "cover://c/" + encodeURIComponent(file) + "?v=" + encodeURIComponent(ver || "0") : "";
