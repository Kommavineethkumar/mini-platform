// Live board: stop points. The person puts one on a cable of the board, in front of a card, and the run waits there for them. The model is
// told, and has a tool to say that it has got there; the run holds it too when the model draws the card as begun, or is about to do
// something that cannot be undone. A stop point stays with the chat until the person lets the run past it or takes it off.
import { numbersMasked } from "../stain-number";
import type { AskQuestion, Run, ToolSpec } from "../types";
import { BOARD_GATE_TOOL } from "../virtual-names";
import { KEY_ID } from "./types";

/** On the cable between two cards, by their ids. `title`: the card it stands in front of, as the person saw it. */
export interface StopPoint { from: string; to: string; title: string }
/** What the run keeps of one. */
export interface RunStopPoint extends StopPoint { open?: true; /** The person is being asked. */ asking?: true }

export const MAX_GATES = 12;
const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const text = (v: unknown, max: number): string => (typeof v === "string" ? v.replace(/\s+/g, " ").trim().slice(0, max) : "");
export const gateId = (g: Pick<StopPoint, "from" | "to">): string => `${g.from}>${g.to}`;
export const sameGate = (a: Pick<StopPoint, "from" | "to">, b: Pick<StopPoint, "from" | "to">): boolean => a.from === b.from && a.to === b.to;

/** `gate` of `agent.run.tune.v1`. */
export function parseGate(raw: unknown): (StopPoint & { on: boolean }) | undefined {
  if (!isRecord(raw) || typeof raw.on !== "boolean" || typeof raw.from !== "string" || typeof raw.to !== "string" || !KEY_ID.test(raw.from) || !KEY_ID.test(raw.to) || raw.from === raw.to) return undefined;
  return { from: raw.from, to: raw.to, title: text(raw.title, 200) || raw.to, on: raw.on };
}

export const shutGates = (run: Pick<Run, "tune">): RunStopPoint[] => (run.tune?.gates ?? []).filter((g) => !g.open);
/** Only what stays with the chat. */
export const keptGates = (gates: readonly RunStopPoint[]): StopPoint[] => gates.filter((g) => !g.open).map(({ from, to, title }) => ({ from, to, title }));

const parts = (run: Pick<Run, "liveBoard">) => run.liveBoard?.doc.board?.picture.parts ?? [];
const BEGUN = new Set<unknown>(["doing", "done"]);
/** The card or step behind the stop point is under way or done: it comes too late. */
export const isPast = (run: Pick<Run, "liveBoard">, g: Pick<StopPoint, "to">): boolean =>
  parts(run).some((p) => p.id === g.to && BEGUN.has(p.state)) || !!run.liveBoard?.doc.steps.some((s) => s.id === g.to && BEGUN.has(s.status));

/** A card by its words, for one that was drawn again under another id. No id starts so. */
const called = (title: unknown): string[] => { const t = text(title, 200).toLowerCase(); return t ? [`= ${t}`] : []; };
/** The cards and steps that a drawing says have begun, by id and by title. */
export function begunIn(input: unknown): Set<string> {
  const list = (v: unknown) => (Array.isArray(v) ? v.filter(isRecord) : []), board = isRecord(input) && isRecord(input.board) ? input.board : {}, picture = isRecord(board.picture) ? board.picture : {};
  const begun = [...list(picture.parts).filter((p) => BEGUN.has(p.state)), ...list(isRecord(input) ? input.steps : []).filter((s) => BEGUN.has(s.status)), ...list(board.steps).filter((s) => BEGUN.has(s.state))];
  return new Set(begun.flatMap((x) => [...(typeof x.id === "string" ? [x.id] : []), ...called(x.title ?? x.text)]));
}
/** The items of a checklist or plan that have begun, by the id their step has on the board (doc.ts `sourceSteps`). */
export const begunItems = (items: readonly { id?: string; status: string }[]): Set<string> => new Set(items.flatMap((t, i) => (t.status === "in_progress" || t.status === "done" ? [t.id ?? `t${i + 1}`] : [])));
/** The stop points that would be passed when these begin. */
export const passedBy = (run: Pick<Run, "liveBoard" | "tune">, begun: ReadonlySet<string>): RunStopPoint[] => shutGates(run).filter((g) => (begun.has(g.to) || called(g.title).some((t) => begun.has(t))) && !isPast(run, g));
/** After a drawing: a stop point goes with its card when that was drawn again under another id, and with the cable that leads to it now. */
export function followGates(run: Pick<Run, "liveBoard" | "tune">): void {
  const cards = [...parts(run).map((p) => ({ id: p.id, title: p.title })), ...(run.liveBoard?.doc.steps ?? []).map((s) => ({ id: s.id, title: s.text }))], links = run.liveBoard?.doc.board?.picture.links ?? [];
  if (!cards.length) return;
  for (const g of shutGates(run)) {
    if (!cards.some((c) => c.id === g.to)) { const same = cards.find((c) => called(c.title)[0] === called(g.title)[0]); if (!same) continue; g.to = same.id; }
    if (!links.some((l) => l[0] === g.from && l[1] === g.to)) { const now = links.find((l) => l[1] === g.to); if (now && !shutGates(run).some((x) => x !== g && x.from === now[0] && x.to === g.to)) g.from = now[0]; }
  }
}

export const gateSpec = (run: Pick<Run, "tune">): ToolSpec => ({
  name: BOARD_GATE_TOOL,
  description: "You have come to a stop point that the person put on the board. Call this when everything before it is done and before any work on the card behind it. Mini asks the person, and you wait for the answer.",
  inputSchema: {
    type: "object",
    properties: {
      gate: { type: "string", enum: shutGates(run).map(gateId), description: "The stop point." },
      did: { type: "string", maxLength: 300, description: "What is done and what you found, in one or two short sentences for the person." },
      next: { type: "string", maxLength: 300, description: "What you will do when they let you go on, in one short sentence." },
    },
    required: ["gate", "did", "next"],
  },
});

/** Told to the model when stop points were put down or taken off. */
export function gateNews(put: readonly StopPoint[], off: readonly StopPoint[]): string {
  const name = (g: StopPoint) => `${JSON.stringify(g.title)} (${gateId(g)})`;
  return [
    put.length ? `The person put ${put.length === 1 ? "a stop point" : "stop points"} on the board, before ${put.map(name).join(" and before ")}. Finish what comes before. Before you start any work on the card behind it, or on what follows from that card, call ${BOARD_GATE_TOOL} and wait. Do not go round it, and do not give that work to a sub-agent first.` : "",
    off.length ? `The person took off the stop point before ${off.map(name).join(" and before ")}. You need not stop there any more.` : "",
  ].filter(Boolean).join("\n");
}

const sentence = (s: string): string => (/[.!?…]$/.test(s) ? s : `${s}.`);
/** At a stop point. `input`: what the model said it did and will do. */
export function gateQuestion(g: StopPoint, input?: unknown): AskQuestion {
  const said = isRecord(input) ? input : {}, did = text(said.did, 300), next = text(said.next, 300);
  return {
    prompt: [`I'm at your stop point before "${g.title}".`, did && sentence(did), next && `Next: ${sentence(next)}`, "Should I go on?"].filter(Boolean).join(" "),
    choices: [{ id: "go", label: "Go on" }, { id: "stop", label: "End the task here" }],
    allowText: true,
  };
}
/** What a call is about, for the person: its first few short values. */
function callWords(input: unknown, title: string): string {
  const said = Object.entries(isRecord(input) ? input : {}).flatMap(([k, v]) => { const t = typeof v === "string" ? text(numbersMasked(v), 80) : typeof v === "number" ? String(v) : Array.isArray(v) && v.every((x) => typeof x === "string") ? text(numbersMasked(v.join(", ")), 80) : ""; return t && !title.includes(t) ? [`${k}: ${t}`] : []; });
  return said.length ? ` (${said.slice(0, 3).join("; ")})` : "";
}
/** Before a call that cannot be undone, with a stop point still shut. */
export const holdQuestion = (gates: readonly StopPoint[], title: string, input?: unknown): AskQuestion => ({
  prompt: `You have a stop point before ${gates.map((g) => `"${g.title}"`).join(" and before ")}, and I haven't been let past it. My next step can't be undone: ${sentence(`${text(title, 200)}${callWords(input, title)}`)} Should I do it now?`,
  choices: [{ id: "go", label: "Do it now" }, { id: "wait", label: "Not yet" }],
  allowText: true,
});

/** A typed answer that says yes and nothing else. Anything longer is something to do first. */
export const saysGo = (typed: string | undefined): boolean => /^(yes|yep|yeah|ok|okay|sure|go|go on|go ahead|yes,? go (on|ahead)|continue|carry on|proceed)$/.test((typed ?? "").trim().toLowerCase().replace(/[.!\s]+$/, ""));
export const HOLDS = "The stop point still holds: do nothing that belongs behind it.";
