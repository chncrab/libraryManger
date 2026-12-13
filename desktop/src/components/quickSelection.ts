/**
 * Pure quick-selection model for a facet filter bar.
 *
 * A "quick selection" list is an ordered list of generic facet rules that can be
 * active, excluded (negated) or paused (temporarily suspended but remembered).
 * Every operation returns a new array and never mutates the input array or any of
 * its rule objects. Objects that are not touched are returned by reference.
 *
 * Rules are matched on exact `kind` and `value` pairs. `""` is a perfectly normal
 * value: it neither short-circuits matching nor is treated as "no value".
 */

export type QuickSelectionAction =
  | "toggle"
  | "include"
  | "exclude"
  | "pause"
  | "restore"
  | "remove";

export interface QuickSelectionRule {
  kind: string;
  value: string;
  excluded?: boolean;
  paused?: boolean;
}

type RuleFlags = Partial<Pick<QuickSelectionRule, "excluded" | "paused">>;

function sameTarget(a: QuickSelectionRule, b: QuickSelectionRule): boolean {
  return a.kind === b.kind && a.value === b.value;
}

function isEnabledIncluded(rule: QuickSelectionRule): boolean {
  return rule.excluded !== true && rule.paused !== true;
}

function withFlags<T extends QuickSelectionRule>(rule: T, flags: RuleFlags): T {
  return { ...rule, ...flags } as T;
}

/**
 * Non-additive ("normal") clicks replace the whole selection with the clicked
 * rule, keeping the rule's own identity/excluded direction where the click does
 * not change it.
 */
function collapseToClick<T extends QuickSelectionRule>(
  rules: readonly T[],
  selected: T,
  action: "toggle" | "include" | "exclude",
  index: number,
): T[] {
  const existing = index === -1 ? undefined : rules[index];

  if (action === "include" || action === "exclude") {
    const excluded = action === "exclude";
    if (existing === undefined) return [withFlags(selected, { excluded, paused: false })];
    if ((existing.excluded === true) === excluded && existing.paused !== true) {
      return [existing];
    }
    return [withFlags(existing, { excluded, paused: false })];
  }

  if (existing === undefined) {
    return [withFlags(selected, { excluded: false, paused: false })];
  }
  // A paused rule comes back in the direction it was paused in.
  if (existing.paused === true) return [withFlags(existing, { paused: false })];
  // Clicking an excluded rule flips it back to included.
  if (existing.excluded === true) return [withFlags(existing, { excluded: false })];
  // Clicking the only enabled included rule clears the selection entirely.
  if (rules.filter(isEnabledIncluded).length === 1) return [];
  // Otherwise narrow down to just the clicked rule.
  return [existing];
}

/**
 * Applies `action` to `selected` against the current `rules` list.
 *
 * `additive` only changes how `toggle`/`include`/`exclude` behave:
 * - additive (default) edits the list in place conceptually: toggling adds or
 *   removes one rule, include/exclude flip one rule and resume it;
 * - non-additive keeps only the clicked rule.
 *
 * `pause`, `restore` and `remove` always operate on the single existing match and
 * never add a rule.
 */
export function quickSelection<T extends QuickSelectionRule>(
  rules: readonly T[],
  selected: T,
  action: QuickSelectionAction,
  additive = true,
): T[] {
  const next = rules.slice();
  const index = next.findIndex((rule) => sameTarget(rule, selected));

  if (action === "remove") {
    if (index === -1) return next;
    next.splice(index, 1);
    return next;
  }

  if (action === "pause" || action === "restore") {
    if (index === -1) return next;
    const current = next[index];
    const paused = action === "pause";
    if ((current.paused === true) !== paused) {
      next[index] = withFlags(current, { paused });
    }
    return next;
  }

  if (!additive) {
    return collapseToClick(rules, selected, action, index);
  }

  if (action === "include" || action === "exclude") {
    const excluded = action === "exclude";
    if (index === -1) {
      next.push(withFlags(selected, { excluded, paused: false }));
      return next;
    }
    const current = next[index];
    if ((current.excluded === true) !== excluded || current.paused === true) {
      next[index] = withFlags(current, { excluded, paused: false });
    }
    return next;
  }

  // additive toggle (plain click with additive selection enabled)
  if (index === -1) {
    next.push(withFlags(selected, { excluded: false, paused: false }));
    return next;
  }
  const current = next[index];
  if (current.paused === true) {
    next[index] = withFlags(current, { paused: false });
  } else if (current.excluded === true) {
    next[index] = withFlags(current, { excluded: false });
  } else {
    next.splice(index, 1);
  }
  return next;
}
