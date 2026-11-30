export interface CategoryDraftRow {
  id: number;
  name: string;
  parentId: number | null;
  color: string;
}

export interface CategoryDraftInput {
  expected: CategoryDraftRow[];
  rows: CategoryDraftRow[];
}

export interface CategoryDraftResult {
  ok: boolean;
  msg?: string;
  changes?: Array<{ before: string; after: string | null }>;
}
