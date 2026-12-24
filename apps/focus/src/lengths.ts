// The saved lengths, taken off and put back. Pure.
export interface Preset { title: string; minutes: number }
/** A length just taken off, and where it stood. */
export interface Removed { preset: Preset; at: number }

/** The list without the length at `at`; null when there is no such length or it is the last one (a block needs a length). */
export function without(presets: readonly Preset[], at: number): { next: Preset[]; removed: Removed } | null {
  const preset = presets[at];
  if (!preset || presets.length < 2) return null;
  return { next: presets.filter((_, i) => i !== at), removed: { preset, at } };
}

/** The list with a length back where it stood, or at the end when the list has become shorter since. */
export function putBack(presets: readonly Preset[], removed: Removed): Preset[] {
  const at = Math.min(removed.at, presets.length);
  return [...presets.slice(0, at), removed.preset, ...presets.slice(at)];
}

/** A name for each length that stays with it when another is taken off; two that are alike are told apart by which comes first. */
export function lengthKeys(presets: readonly Preset[]): string[] {
  const seen = new Map<string, number>();
  return presets.map((p) => {
    const name = `${p.title} ${p.minutes}`, n = seen.get(name) ?? 0;
    seen.set(name, n + 1);
    return `${name} ${n}`;
  });
}
