const dirtyDrafts = new Set<object>();

export function setNasDraftDirty(key: object, dirty: boolean): void {
  if (dirty) dirtyDrafts.add(key);
  else dirtyDrafts.delete(key);
  window.nasApi.setUnsaved(dirtyDrafts.size > 0);
}

export const hasNasDrafts = () => dirtyDrafts.size > 0;
