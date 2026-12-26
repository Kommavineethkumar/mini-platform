// Making a board kit: its colors and words, objects of its own, and scenes (starting boards for any kind of work). An object or a
// scene can be described in words; the person's own model answers with data, and the board kit's own check says whether it can be
// drawn. Pure: no DOM. Nothing in a kit is ever run.
import { CATALOG, checkKit, type Face, faint, FACES, guide, KINDS, KIT, MADE, MADE_COLORS, MADE_FACES, MAX, SHAPES, type BoardKit, type Link, type MadeObject, type Part, type KitScene as Scene } from "@mini/boardkit";
import type { HostModel } from "./app/model";
import { askFor } from "./modelAsk";

/** Ready sets, so that nobody has to pick colors one by one. A color that a set leaves out stays Mini's own. */
export const COLOR_SETS: readonly { name: string; colors: Partial<Record<Face, string>> }[] = [
  { name: "Mini's own", colors: {} },
  { name: "Harbor", colors: { blue: "#1d6fb8", sun: "#f4b942", rose: "#f2836b", leaf: "#2a9d8f", sky: "#bfe3ea", tom: "#d1495b", grape: "#6a5acd" } }, // style-ok: a color set is data for a board, not Builder's look
  { name: "Orchard", colors: { blue: "#3f7d3a", sun: "#f6c445", rose: "#f29e8e", leaf: "#7aa63c", sky: "#d8e6b0", tom: "#c8402f", grape: "#9b6a8e" } }, // style-ok: a color set is data for a board, not Builder's look
  { name: "Print", colors: { blue: "#5c6bc0", sun: "#ffd23f", rose: "#f7a072", leaf: "#0fa3b1", sky: "#d9e2ec", tom: "#ee4266", grape: "#a566b8" } }, // style-ok: a color set is data for a board, not Builder's look
];
export const sameColors = (a: BoardKit["colors"], b: BoardKit["colors"]): boolean => {
  const all = (c: BoardKit["colors"]): string => JSON.stringify(Object.entries(c ?? {}).map(([k, v]) => [k, String(v).toLowerCase()]).sort());
  return all(a) === all(b);
};
/** The kinds of card that a color stands behind, by the words this kit has for them. */
export const usedBy = (color: string, kit: BoardKit): string[] => Object.entries(KINDS).filter(([, k]) => k.face === color).map(([id, k]) => kit.words?.[id] || k.tag);

/** What a person calls the shapes' colours. `orange` and `cream` stand in no ready object, only in made ones. */
const CALLED: Readonly<Record<string, string>> = { sun: "yellow", orange: "orange", tom: "red", rose: "pink", sky: "light blue", blue: "blue", leaf: "green", grape: "purple", ink: "black", white: "white", silver: "grey", cream: "cream" };
/** The shapes that would hardly show on this kit's own colour for a face, by the colours people see. A warning only: the person may want it. */
export function hidden(face: Face, kit: BoardKit): string[] {
  const hex = kit.colors?.[face], own = JSON.stringify((kit.objects ?? []).filter((o) => o.face === face || (o.face === "ink" && face === "jet")).map((o) => o.shapes));
  return hex && hex !== FACES[face] ? faint(face, hex).filter((c) => (c !== "orange" && c !== "cream") || own.includes(`"${c}"`)).map((c) => CALLED[c] ?? c) : [];
}

const slug = (s: string): string => s.toLowerCase().normalize("NFKD").replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 24).replace(/-+$/, "");
export const newKit = (name = "My kit", salt = Math.random().toString(36).slice(2, 8)): BoardKit => ({ v: 1, id: `${slug(name) || "kit"}-${salt}`, name });

/** A word of the person's own for a kind of card; an empty one goes back to Mini's. */
export function withWord(kit: BoardKit, kind: string, word: string): BoardKit {
  const words = { ...kit.words };
  if (word.trim()) words[kind] = word; else delete words[kind];
  const { words: _was, ...rest } = kit;
  return Object.keys(words).length ? { ...rest, words } : rest;
}
export function withColors(kit: BoardKit, colors: BoardKit["colors"]): BoardKit {
  const { colors: _was, ...rest } = kit;
  return colors && Object.keys(colors).length ? { ...rest, colors } : rest;
}

// ---------------------------------------------------------------- objects
export const withObject = (kit: BoardKit, o: MadeObject): BoardKit => ({ ...kit, objects: [...(kit.objects ?? []).filter((x) => x.name !== o.name), o] });
/** A card in a scene that showed the object gets a sign with a short word instead, so the scene can still be drawn. */
export function withoutObject(kit: BoardKit, name: string): BoardKit {
  const swap = <T extends { object?: { is: string } }>(c: T): T => (c.object?.is === name ? { ...c, object: { is: "sign", text: name.slice(0, 8) } } : c);
  const { objects = [], ...rest } = kit, left = objects.filter((o) => o.name !== name);
  return {
    ...rest, ...(left.length ? { objects: left } : {}),
    ...(kit.scenes ? { scenes: kit.scenes.map((s) => ({ ...s, board: { ...s.board, ...(s.board.decision ? { decision: swap(s.board.decision) } : {}), picture: { ...s.board.picture, parts: s.board.picture.parts.map(swap) }, ...(s.board.checks ? { checks: { ...s.board.checks, items: s.board.checks.items.map(swap) } } : {}) } })) } : {}),
  };
}

// ---------------------------------------------------------------- scenes
/** Empty where only the person knows the words: the form asks for them, and `unfinished` says what is still missing. */
export const firstScene = (name = "New scene"): Scene => ({ name, use: "", board: { goal: "", picture: { parts: [{ id: "start", kind: "part", title: "", object: { is: "boxes" } }] } } });
/** What a person still has to write before the kit can be kept, one sentence for each scene. */
export const unfinished = (kit: BoardKit): string[] => (kit.scenes ?? []).flatMap((s) => {
  const need = [...(s.name.trim() ? [] : ["a name"]), ...(s.use.trim() ? [] : ["what it is for"]), ...(s.board.goal.trim() ? [] : ["a goal"]), ...(s.board.picture.parts.every((p) => p.title.trim()) ? [] : ["a title on each card"])];
  return need.length ? [`The scene "${s.name.trim() || "No name"}" still needs ${need.length > 1 ? `${need.slice(0, -1).join(", ")} and ` : ""}${need.at(-1)}.`] : [];
});
const scenes = (kit: BoardKit): readonly Scene[] => kit.scenes ?? [];
export const withScene = (kit: BoardKit, at: number, scene: Scene | null): BoardKit => {
  const list = [...scenes(kit)];
  if (scene) list[at] = scene; else list.splice(at, 1);
  const { scenes: _was, ...rest } = kit;
  return list.length ? { ...rest, scenes: list } : rest;
};
/** The name, with a number after it when another has it already. Names that differ only in capitals are the same. */
export function freeName(names: readonly string[], name: string): string {
  const taken = new Set(names.map((n) => n.trim().toLowerCase())), short = name.trim().slice(0, KIT.name).trim();
  for (let i = 1; ; i++) { const end = i === 1 ? "" : ` ${i}`, n = short.slice(0, KIT.name - end.length).trim() + end; if (!taken.has(n.toLowerCase())) return n; }
}
export const nameFor = (kit: BoardKit, name: string): string => freeName(scenes(kit).map((s) => s.name), name);
/** The same kit as one of its own, beside the others. */
export function copyOf(kit: BoardKit, others: readonly BoardKit[]): BoardKit {
  const name = freeName(others.map((k) => k.name), kit.name);
  return { ...kit, id: newKit(name).id, name };
}
const parts = (s: Scene, change: (p: Part[]) => Part[], links: (l: Link[]) => Link[] = (l) => l): Scene => ({ ...s, board: { ...s.board, picture: { ...s.board.picture, parts: change(s.board.picture.parts), links: links(s.board.picture.links ?? []) } } });
export function addCard(s: Scene): Scene {
  const ids = new Set(s.board.picture.parts.map((p) => p.id));
  let n = ids.size + 1;
  while (ids.has(`card-${n}`)) n++;
  return ids.size >= MAX.parts ? s : parts(s, (p) => [...p, { id: `card-${n}`, kind: "part", title: "", object: { is: "boxes" } }]);
}
export const setCard = (s: Scene, id: string, change: Partial<Part>): Scene => parts(s, (all) => all.map((p) => (p.id === id ? { ...p, ...change } : p)));
export const removeCard = (s: Scene, id: string): Scene => parts(s, (p) => p.filter((x) => x.id !== id), (l) => l.filter((x) => x[0] !== id && x[1] !== id));
export const linkCards = (s: Scene, from: string, to: string): Scene => (from === to || s.board.picture.links?.some((l) => l[0] === from && l[1] === to) || (s.board.picture.links?.length ?? 0) >= MAX.links ? s : parts(s, (p) => p, (l) => [...l, [from, to]]));
export const unlinkCards = (s: Scene, from: string, to: string): Scene => parts(s, (p) => p, (l) => l.filter((x) => !(x[0] === from && x[1] === to)));
/** The word on a sign that nobody wrote one for: the first of the card's title that fits. */
const signWord = (title: string): string => { const words = title.trim().split(/\s+/); return (words.find((w) => w.length > 2 && w.length <= 8) ?? words[0]).slice(0, 8) || "?"; };
/** A new title, and the same on the sign as long as the person wrote no other word there. */
export const titleCard = (s: Scene, id: string, title: string): Scene => {
  const p = s.board.picture.parts.find((x) => x.id === id), sign = p?.object?.is === "sign" && p.object.text === signWord(p.title);
  return setCard(s, id, { title, ...(sign ? { object: { is: "sign", text: signWord(title) } } : {}) });
};
/** An object with only the values that it can't be drawn without, for a card that a person gives another object by hand. They say nothing yet: 0, "--", or the card's own title on a sign. */
export function plainObject(is: string, title = ""): NonNullable<Part["object"]> {
  if (is === "sign") return { is, text: signWord(title) };
  const need = Object.entries(CATALOG[is]?.values ?? {}).filter(([, v]) => v.required).map(([name, v]) => [name, /^(\d+)-/.test(v.type) ? Number(/^(\d+)-/.exec(v.type)?.[1]) : v.type === "number" ? 0 : v.type.includes(" | ") ? v.type.split(" | ")[0] : v.type.includes("numbers") ? [1, 2, 3] : "--"]);
  return { is, ...Object.fromEntries(need) };
}

// ---------------------------------------------------------------- in words
export type Made<T> = { ok: true; value: T } | { ok: false; error: string };
interface Asked { model: HostModel; signal?: AbortSignal }

const OBJECT_GUIDE = `A board card shows one small object, like a toy. You make one from shapes. Mini adds the light, the shade and the floor shadow, so leave those out.

The picture is 180 wide and 92 high. 0,0 is the top left. Keep the object in the middle, about 90 to 120 wide, standing on y = 84. It must read at a glance at the size of a thumbnail: a few big, simple shapes, one clear outline, no fine detail. Later shapes are drawn over earlier ones.

{"name": "kettle", "for": "water that is heated in batches", "face": "sky", "shapes": [["line", [[122, 42], [142, 52], [142, 68], [124, 72]], "ink", 6], ["box", 58, 34, 66, 50, "tom", 14], ["shape", [[60, 46], [40, 34], [44, 30], [62, 38]], "tom"], ["box", 80, 26, 22, 9, "ink", 4], ["box", 68, 44, 14, 32, "cream", 4]], "moves": {"as": "fill", "shape": 5, "about": "how full it is, in %"}}

- name: one word in small letters. for: what it stands for, up to ${MADE.for} characters.
- face: the color behind it: ${MADE_FACES.join(", ")}. Pick one that the object stands out from.
- shapes, 2 to ${MADE.shapes}, each a list that starts with its kind:
${Object.entries(SHAPES).map(([k, v]) => `  - ${k}: ${v}`).join("\n")}
- colors: ${Object.keys(MADE_COLORS).join(", ")}. tom is red, leaf is green, grape is purple, ink is black.
- moves (may be left out): the one part that shows a real value. Shapes are counted from 1. "fill" is a box that fills from below, 0 to 100. {"as": "count", "shapes": [3, 4, 5], "about": "..."} are shapes that light up one by one.

Reply with ONLY the one JSON object, no words around it.`;

const taken = (kit: BoardKit, but?: string): string => {
  const own = (kit.objects ?? []).map((o) => o.name).filter((n) => n !== but);
  return `These names are taken: ${[...Object.keys(CATALOG), ...own].join(", ")}.`;
};
/** Draws an object from a few words. `was` is the one to change instead of starting over. */
export async function describeObject({ model, signal }: Asked, ask: string, kit: BoardKit, was?: MadeObject): Promise<Made<MadeObject>> {
  if (!ask.trim()) return { ok: false, error: "Say what the object is, like a kettle." };
  const got = await askFor<MadeObject>(model, {
    system: OBJECT_GUIDE, maxTokens: 2500, ...(signal ? { signal } : {}),
    user: `The object the person wants: ${ask.trim().slice(0, 400)}\n\n${taken(kit, was?.name)}${was ? `\n\nChange this object to fit, keeping its name and what they did not ask to change:\n${JSON.stringify(was)}` : ""}`,
    read: (json) => {
      const others = (kit.objects ?? []).filter((x) => x.name !== was?.name), checked = checkKit({ v: 1, id: kit.id, name: "Kit", objects: [...others, json] });
      if ("wrong" in checked) return checked;
      const made = checked.kit.objects?.at(-1) as MadeObject;
      return { value: was ? { ...made, name: was.name } : made };
    },
  });
  return got.ok ? got : { ok: false, error: got.error ?? "I could not draw that. Try a simpler thing, or say it in other words." };
}

const SCENE = `You make a scene: a starting board that a person keeps and an agent fills in later, for ANY kind of work, such as cooking, research, moving house, sales or code. Say what each place is for, and leave out numbers, dates, names and results that only a real piece of work would have. Checks are "todo". Leave out "steps" and "thinking".`;
/** Lays out a scene from a few words, with this kit's objects and words. */
export async function describeScene({ model, signal }: Asked, ask: string, kit: BoardKit, was?: Scene): Promise<Made<Scene>> {
  if (!ask.trim()) return { ok: false, error: "Say what kind of work it is for, like planning a wedding." };
  const got = await askFor<Scene>(model, {
    system: `${SCENE}\n\n${guide({ steps: false, kit: { ...kit, scenes: [] } })}\n\nReply with ONLY one JSON object: {"name": "1 to 4 words", "use": "what kind of work it is for, in one sentence of up to ${KIT.use} characters", "board": {the board}}`,
    maxTokens: 5000, ...(signal ? { signal } : {}),
    user: `The kind of work: ${ask.trim().slice(0, 600)}${was ? `\n\nChange this scene to fit, keeping what they did not ask to change:\n${JSON.stringify(was)}` : ""}`,
    read: (json) => {
      const j = json as { name?: unknown; use?: unknown; board?: unknown };
      if (typeof j.name !== "string" || typeof j.use !== "string" || typeof j.board !== "object" || !j.board) return { wrong: ['Reply with {"name": "...", "use": "...", "board": {...}}.'] };
      const { steps: _steps, thinking: _thinking, ...board } = j.board as Record<string, unknown>, name = was ? was.name : nameFor(kit, j.name.trim().slice(0, KIT.name));
      const checked = checkKit({ v: 1, id: kit.id, name: "Kit", ...(kit.objects ? { objects: kit.objects } : {}), scenes: [{ name, use: j.use.trim(), board }] });
      return "wrong" in checked ? checked : { value: checked.kit.scenes?.[0] as Scene };
    },
  });
  return got.ok ? got : { ok: false, error: got.error ?? "I could not lay that out. Try describing the work in a few other words." };
}

// ---------------------------------------------------------------- files
/** The most a kit's file may hold, so that a wrong file is turned away before it is read. */
export const FILE_MOST = 400_000;
export const kitFile = (kit: BoardKit): { name: string; text: string } => ({ name: `${slug(kit.name) || "board"}.boardkit.json`, text: `${JSON.stringify({ kind: "boardkit", kit }, null, 2)}\n` });
export function openKitFile(text: string): Made<BoardKit> {
  if (text.length > FILE_MOST) return { ok: false, error: "This file is too large to be a board kit." };
  let raw: unknown;
  try { raw = JSON.parse(text); } catch { return { ok: false, error: "This file is not a board kit." }; }
  const kit = raw && typeof raw === "object" && (raw as { kind?: unknown }).kind === "boardkit" ? (raw as { kit?: unknown }).kit : undefined;
  if (!kit) return { ok: false, error: "This file is not a board kit." };
  const checked = checkKit(kit);
  return "wrong" in checked ? { ok: false, error: `This kit can't be used. ${checked.wrong.slice(0, 2).join(" ")}` } : { ok: true, value: checked.kit };
}
