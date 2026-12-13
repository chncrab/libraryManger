const dirtyDrafts = new Set<object>();
const listeners = new Set<() => void>();

export function setNasDraftDirty(key: object, dirty: boolean): void {
  const before = dirtyDrafts.size > 0;
  if (dirty) dirtyDrafts.add(key);
  else dirtyDrafts.delete(key);
  window.nasApi.setUnsaved(dirtyDrafts.size > 0);
  if ((dirtyDrafts.size > 0) !== before) listeners.forEach((fn) => fn());
}

export const hasNasDrafts = () => dirtyDrafts.size > 0;

export function subscribeNasDrafts(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}
