import type { DraftBookInput } from "../shared/bookCreation";
import { isActiveBookRule } from "../shared/filterRules";
import type { AdvFilter, BookPatch, Facets, FieldDef, LibraryViewFilter } from "../shared/types";
import { patchOf } from "./components/FieldRenderer";
import type { FilterState } from "./components/Sidebar";

/** 只从明确的条件推导字段值。多选中的“任一项”、区间和全文搜索不猜默认值。 */
export function newBookDefaults(
  preset: LibraryViewFilter,
  filter: FilterState,
  advanced: AdvFilter,
  fields: FieldDef[],
  includes: string[],
  series: Facets["series"] = []
): DraftBookInput {
  const result: DraftBookInput = {};
  const conflicts = new Set<keyof BookPatch>();
  const scalars: BookPatch = {};
  const collect = (patch: BookPatch) => {
    for (const key of Object.keys(patch) as (keyof BookPatch)[]) {
      const value = patch[key];
      if (value === undefined || conflicts.has(key)) continue;
      const old = scalars[key];
      if (old !== undefined && JSON.stringify(old) !== JSON.stringify(value)) {
        delete scalars[key];
        conflicts.add(key);
      } else {
        Object.assign(scalars, { [key]: value });
      }
    }
  };
  const categories = new Set<string>();
  const states = new Set<string>();
  if (preset.categories.length === 1) categories.add(preset.categories[0]);
  if (includes.length === 1) categories.add(includes[0]);
  if (filter.states.length === 1) states.add(filter.states[0]);

  const media = preset.media || filter.media;
  if (media) collect({ mediaType: media });
  for (const status of [preset.read, filter.read]) {
    if (status === "read" || status === "unread") collect({ isRead: status === "read" });
  }
  if (advanced.ratingMin !== null && advanced.ratingMin === advanced.ratingMax && advanced.ratingMin > 0) {
    collect({ rating: advanced.ratingMin });
  }
  const custom: Record<string, string[]> = {};
  const customConflicts = new Set<string>();
  const rules = (advanced.group?.rules || []).filter(isActiveBookRule);
  if (advanced.group?.join !== "or" || rules.length === 1) {
    for (const rule of rules) {
      const value = rule.value?.trim();
      if (!value || rule.op !== "eq") continue;
      const field = fields.find((entry) => entry.key === rule.key && !entry.deletedAt);
      if (!field || field.type === "image" || field.key === "grade") continue;
      if ((field.type === "number" || field.type === "rating") && !Number.isFinite(Number(value))) continue;
      if (field.type === "switch" && value !== "0" && value !== "1") continue;
      if (field.patchKey === "categories") {
        categories.add(value);
      } else if (field.patchKey === "states") {
        states.add(value);
      } else if (field.builtin === 0) {
        if (customConflicts.has(field.key)) continue;
        if (custom[field.key] && custom[field.key][0] !== value) {
          delete custom[field.key];
          customConflicts.add(field.key);
        } else {
          custom[field.key] = [value];
        }
      } else {
        collect(patchOf(field, field.type === "switch" && value === "0" ? [] : [value]));
      }
    }
  }
  Object.assign(result, scalars);
  if (media) result.mediaType = media;
  if (categories.size) result.categories = [...categories];
  if (states.size && !(states.has("无") && states.size > 1)) result.states = [...states];
  if (Object.keys(custom).length) result.custom = custom;
  if (filter.seriesId) {
    result.seriesId = filter.seriesId;
    const match = series.find((entry) => entry.id === filter.seriesId);
    if (match) result.seriesName = match.name;
  }
  return result;
}
