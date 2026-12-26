// The covers Notes has of its own, in the order the picker shows them. How each is drawn is in look.css, by the same name.
// A name is kept on notes for good: a cover may be drawn better one day, and is never renamed or taken away.
export interface CoverChoice { id: string; name: string }
const of = (kind: string, all: readonly [string, string][]): CoverChoice[] => all.map(([id, name]) => ({ id: `${kind}:${id}`, name }));

export const COLORS = of("color", [["orange", "Orange"], ["amber", "Amber"], ["green", "Green"], ["teal", "Teal"], ["blue", "Blue"], ["violet", "Violet"], ["pink", "Pink"], ["red", "Red"]]);
export const GRADIENTS = of("gradient", [
  ["dawn", "Dawn"], ["sorbet", "Sorbet"], ["ember", "Ember"], ["sand", "Sand"],
  ["meadow", "Meadow"], ["lagoon", "Lagoon"], ["ocean", "Ocean"], ["mist", "Mist"],
  ["orchid", "Orchid"], ["dusk", "Dusk"], ["aurora", "Aurora"], ["night", "Night"],
]);
export const PATTERNS = of("pattern", [["dots", "Dots"], ["grid", "Grid"], ["stripes", "Stripes"], ["waves", "Waves"], ["hills", "Hills"], ["rings", "Rings"], ["leaves", "Leaves"], ["confetti", "Confetti"]]);

const NAMES = new Map([...COLORS, ...GRADIENTS, ...PATTERNS].map((c) => [c.id, c.name]));
export const coverName = (id: string): string | undefined => NAMES.get(id);
