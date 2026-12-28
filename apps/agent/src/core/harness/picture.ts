// The picture of the work on the canvas of a task, drawn with a board kit (ui/boardkit): the parts of what is worked on and how they
// connect, with the kit's colours, words and objects. The Agent makes a kit for this work, or goes by the one the person chose. The board
// kit checks every word of it, so a mistake comes back as a sentence and what stood there stays. Pure.
import { type BoardKit, CATALOG, checkKit, type Description, drawn, fromScene, guide, lookOfKit, stillScene, tidy } from "@mini/boardkit";
import { screen } from "../memory/safety";
import { sayNumber, standOf } from "./numbers";
import type { WorkSpec, WorkState } from "./types";
import { stagesOf } from "./work";

type Obj = Record<string, unknown>;
const isObj = (v: unknown): v is Obj => typeof v === "object" && v !== null && !Array.isArray(v);
const NAME = /^[a-z][a-z-]{1,19}$/;
/** The words of the three kits that are nobody's own. */
export const OWN_KIT = "mini", TASK_KIT = "task";

export const readKit = (x: unknown): BoardKit | undefined => { const got = x === undefined || x === null ? undefined : checkKit(x, { kept: true }); return got && "kit" in got ? got.kit : undefined; };

/** One face of a kit, as an example. */
const SAMPLE_BLUE = "#3b6ea5"; // style-ok: words for the model, not a colour of Mini's

/** A stored picture: Mini wrote it after the kit's own check, so it is read for its shape only. */
export function readPicture(x: unknown): Description | undefined {
  if (!isObj(x) || typeof x.goal !== "string" || !isObj(x.picture) || !Array.isArray(x.picture.parts)) return undefined;
  return x.picture.parts.every((p) => isObj(p) && typeof p.id === "string" && typeof p.title === "string" && typeof p.kind === "string") ? (x as unknown as Description) : undefined;
}
const names = (v: unknown, ok: (value: string) => boolean): Record<string, string> => (isObj(v) ? Object.fromEntries(Object.entries(v).filter((e): e is [string, string] => typeof e[1] === "string" && ok(e[1])).slice(0, 24)) : {});
export const readArt = (v: unknown): Record<string, string> => names(v, (n) => NAME.test(n));
export const readShows = (v: unknown): Record<string, string> => names(v, () => true);

/** What the Agent reads before it draws: the kit's own guide, and what is different here. */
export function pictureGuide(spec: WorkSpec, w: WorkState): string {
  return `${guide({ steps: false, ...(w.kit ? { kit: w.kit } : {}) })}

# Here
Send it as a note of kind "board", with the description in "board" and its title in "text". It stands on the person's canvas over the parts of the work, so draw what is worked ON (the page and what it loads, the text and its chapters, the options side by side), never your steps. Leave out decision and thinking: the canvas has cards for those. 3 to 6 parts are enough. Bring it up to date with the same note when something in it changes.
"shows" ties a part to a target, so that Mini keeps its number live: {"page": "${w.targets[0]?.id ?? "<target id>"}"}. Use it for the part that the target measures, and give that part a dial or a sign.
${w.kit && w.kitFrom !== "task" ? "The person chose this kit. Use its objects, words and colors, and do not send another." : `First make the kit for this work, as a note of kind "kit" with its name in "text" and in "kit":
{"words": {"store": "Files", "limit": "Goal"}, "colors": {"blue": "${SAMPLE_BLUE}"}, "objects": [ … ], "stages": {"${stagesOf(spec)[0]!.id}": "dial"}}
- words: what the tag of a kind says in this work, up to 16 characters each. colors: up to four faces that suit the subject; light enough for black lines. objects: one to three things that anyone in this work would know at a glance and that no ready object stands for. stages: a ready or a made object for each part of the work.`}`;
}

export interface Drawn { work: WorkState; say?: string }
/** Takes a picture, or a change to it. Mistakes come back in words, and then the record is as it was. */
export function drawBoard(w: WorkState, spec: WorkSpec, raw: unknown, shows: unknown, by: { run: string; now: number }): Drawn | { no: string } {
  if (!isObj(raw) || (!w.picture && !raw.goal && !raw.picture && !raw.scene)) return { work: w, say: pictureGuide(spec, w) };
  const { board } = tidy(raw), start = fromScene(board, w.kit);
  if ("wrong" in start) return { no: start.wrong.join(" ") };
  const { steps: _s, thinking: _t, decision: _d, title: _n, ...sent } = start.board as Obj, out = drawn("Task", w.picture, sent, by, w.kit);
  if ("wrong" in out) return { no: `The picture was not changed. Put this right and send it again:\n${out.wrong.slice(0, 10).map((x) => `- ${x}`).join("\n")}` };
  const parts = new Set(out.next.picture.parts.map((p) => p.id)), targets = new Set(w.targets.map((t) => t.id));
  // A model often names a target by its line and not by its id.
  const asked = Object.fromEntries(Object.entries(readShows(shows)).map(([part, t]) => [part, w.targets.find((x) => x.id === t || x.text.toLowerCase() === t.trim().toLowerCase())?.id ?? t]));
  const tied = Object.fromEntries(Object.entries({ ...w.shows, ...asked }).filter(([part, target]) => parts.has(part) && targets.has(target)));
  const lost = Object.entries(asked).filter(([part, target]) => tied[part] !== target).map(([part, target]) => `"${part}": "${target}"`);
  const still = start.scene ? stillScene(start.scene, out.next) : "", say = [lost.length ? `Not tied, since the part or the target is not there: ${lost.join(", ")}. Targets: ${[...targets].join(", ") || "none yet"}.` : "", still].filter(Boolean).join("\n");
  return { work: { ...w, picture: out.next, shows: tied }, ...(say ? { say } : {}) };
}

const slug = (s: string): string => s.toLowerCase().normalize("NFKD").replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 40) || "kit";
/** The picture in another kit's look. Its objects stay with it, so nothing on it goes blank. */
const dressed = (w: WorkState, kit: BoardKit | undefined): WorkState => { if (!w.picture) return w; const { kit: _k, ...p } = w.picture; return { ...w, picture: kit ? { ...p, kit: lookOfKit(kit) } : p }; };
/** Puts a kit on the canvas. None: Mini's own. */
export function useKit(w: WorkState, kit: BoardKit | undefined, from: NonNullable<WorkState["kitFrom"]>): WorkState { const { kit: _k, kitFrom: _f, ...rest } = w; return dressed({ ...rest, ...(kit ? { kit } : {}), kitFrom: from }, kit); }

/** The kit that the Agent made for this work. One that the person chose stays. */
export function takeKit(w: WorkState, spec: WorkSpec, name: string, raw: unknown): Drawn | { no: string } {
  if (w.kitFrom && w.kitFrom !== "task") return { no: `The person chose ${w.kit ? `the kit "${w.kit.name}"` : "Mini's own look"}. Draw with it.` };
  const { stages, name: _n, id: _i, v: _v, scenes: _s, ...rest } = isObj(raw) ? raw : {}, got = checkKit({ ...rest, v: 1, id: `task-${slug(name)}`, name: name.slice(0, 40) });
  if ("wrong" in got) return { no: `The kit was not kept. Put this right and send it again:\n${got.wrong.slice(0, 10).map((x) => `- ${x}`).join("\n")}` };
  const made = new Set((got.kit.objects ?? []).map((o) => o.name)), known = new Set(stagesOf(spec).map((s) => s.id)), art = Object.fromEntries(Object.entries(readArt(stages)).filter(([s, o]) => known.has(s) && (made.has(o) || Object.hasOwn(CATALOG, o))));
  return { work: { ...useKit(w, got.kit, "task"), art: { ...w.art, ...art }, taskKit: got.kit } };
}

/** Why a kit cannot stay with a setup, or undefined. Its words would be read by the Agent in every later task. */
export function kitRefused(kit: BoardKit): string | undefined {
  const sceneWords = (kit.scenes ?? []).flatMap((s) => [
    s.name, s.use, s.board.goal,
    ...(s.board.decision ? [s.board.decision.title, s.board.decision.note ?? ""] : []),
    ...s.board.picture.parts.flatMap((p) => [p.title, p.note ?? "", p.value ?? "", p.tag ?? "", p.why ?? ""]),
  ]);
  const words = [kit.name, ...Object.values(kit.words ?? {}), ...(kit.objects ?? []).flatMap((o) => [o.for, o.moves?.about ?? ""]), ...sceneWords];
  return words.some((t) => t && !screen(t).ok) ? "Something in this kit's words reads like an order or a secret, so it was not kept." : undefined;
}

/** A board kit brought by a setup (e.g. from an app made in Builder): checked and screened, or why it cannot be used. */
export function readSetupKit(raw: unknown, fallbackName: string): { kit: BoardKit } | { error: string } {
  if (!isObj(raw)) return { error: "The board kit must be a JSON object." };
  const name = typeof raw.name === "string" && raw.name.trim() ? raw.name.trim().slice(0, 40) : fallbackName.slice(0, 40);
  const id = typeof raw.id === "string" && /^[a-z0-9][a-z0-9.-]{0,63}$/.test(raw.id) ? raw.id : `setup-${slug(name)}`;
  const got = checkKit({ ...raw, v: 1, id, name });
  if ("wrong" in got) return { error: got.wrong.slice(0, 3).join(" ") };
  const no = kitRefused(got.kit);
  if (no) return { error: no };
  return { kit: got.kit };
}

/** The picture as it is drawn now: a part that shows a target has its newest reading. */
export function livePicture(w: Pick<WorkState, "picture" | "shows" | "targets">): Description | undefined {
  const p = w.picture;
  if (!p || !w.shows) return p;
  return { ...p, picture: { ...p.picture, parts: p.picture.parts.map((part) => {
    const t = w.targets.find((x) => x.id === w.shows![part.id]), s = t && standOf(t), read = s && (s.now ?? s.before);
    if (!t || read === undefined) return part;
    const top = Math.max(read, s!.before ?? 0, s!.goal ?? 0) * 1.15 || 1, lower = t.better ? t.better === "lower" : (s!.goal ?? 0) < (s!.before ?? 0);
    const object = part.object?.is === "dial" ? { ...part.object, value: read, max: Math.ceil(top), ...(t.unit && t.unit.length <= 4 ? { unit: t.unit } : {}), ...(s!.goal === undefined ? {} : lower ? { limit: s!.goal } : { target: s!.goal }) } : part.object;
    return { ...part, value: sayNumber(read, t.unit), ...(object ? { object } : {}) };
  }) } };
}
