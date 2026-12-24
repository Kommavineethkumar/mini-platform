// @vitest-environment happy-dom
// A live session led and joined from two phones: Asha puts cards on screen from hers, Ben votes and raises a hand from his, and
// Vic, who can only look, has a hand and reactions but no vote. Each has their own Mini, and one Portal is between them.
import { afterEach, expect, it, vi } from "vitest";
import type { Mini } from "@mini/sdk";
import type { PhonePad } from "@mini/types/phonePad";
import { team, until } from "../../../tools/e2e/two-people";

const APP = "dev.mini.creative";
const leave: (() => Promise<void>)[] = [];
afterEach(async () => { for (const l of leave.splice(0)) await l(); vi.doUnmock("@mini/sdk"); });

async function open(mini: Mini) {
  let pad: PhonePad | null = null, hear: (id: string) => void = () => {};
  vi.spyOn(mini.phone, "show").mockImplementation((p) => { pad = p; });
  vi.spyOn(mini.phone, "onPress").mockImplementation((fn) => { hear = fn; return () => {}; });
  vi.resetModules();
  vi.doMock("@mini/sdk", async (original) => ({ ...await original<object>(), mini }));
  const [{ render, h }, { act }, { App }] = await Promise.all([import("preact"), import("preact/test-utils"), import("../src/App")]);
  const root = document.createElement("div");
  document.body.append(root);
  await act(async () => { render(h(App, {}), root); });
  leave.push(async () => { await act(async () => { render(null, root); }); root.remove(); });
  const find = (want: RegExp) => [...root.querySelectorAll("button")].find((b) => want.test(b.getAttribute("aria-label") ?? b.textContent ?? ""));
  const labels = () => pad?.buttons?.map((b) => (b.on ? `${b.label}*` : b.label)) ?? [];
  return {
    pad: () => pad, labels,
    press: async (want: RegExp) => { const b = await until(`button ${want}`, () => find(want)); await act(async () => { b.click(); }); },
    has: (what: string, ok: (p: PhonePad | null, labels: string[]) => unknown) => until(`the phone: ${what}`, () => ok(pad, labels())).catch((e) => { throw new Error(`${e.message}\n${JSON.stringify(pad)}\n${root.textContent}`); }),
    phone: async (label: string) => { const id = label === "Next" || label === "Back" ? label.toLowerCase() : pad?.buttons?.find((b) => b.label === label)?.id; if (!id) throw new Error(`No ${label}: ${JSON.stringify(pad)}`); await act(async () => { hear(id); }); },
  };
}

it.skipIf(!process.env.MINI_E2E_BINARY)("a live session is led, voted in and heard from the phones of the people in it", async () => {
  const t = await team({ people: ["Asha", "Ben", { name: "Vic", role: "viewer" }], apps: [APP], project: "Launch" });
  try {
    const [a, b, v] = await Promise.all(["Asha", "Ben", "Vic"].map((n) => t.of(n).mini(APP)));
    if (!a || !b || !v) throw new Error("Someone is missing");
    const by = a.collab.scope().self ?? { id: "", name: "" }, at = Date.now() - 60_000;
    const list = await a.collab.room("sessions"), board = await a.collab.room("s.names");
    await list.update("names", { title: "Names", kind: "brainstorm", by, at });
    await board.update("c-1", { t: "card", text: "Juniper", lane: "ideas", by, at });
    await board.update("c-2", { t: "card", text: "Larkspur", lane: "ideas", by, at: at + 1 });
    const asha = await open(a), ben = await open(b), vic = await open(v);
    for (const p of [asha, ben, vic]) await p.press(/Names/);
    expect([asha, ben, vic].map((p) => p.pad())).toEqual([null, null, null]);

    await asha.press(/^Start session/);
    await asha.has("the way through the board", (p) => p?.next && !p.back);
    await ben.has("nothing on screen", (p) => p?.line === "No card is on screen" && p.next === undefined);
    await asha.phone("Next");
    const first = await until("a card on Ben's phone", () => ["Juniper", "Larkspur"].find((w) => ben.pad()?.line === w));
    await ben.has("a vote", (_, l) => l[0] === "Vote"); await ben.phone("Vote"); await ben.has("the vote given", (_, l) => l[0] === "Voted*");
    const votes = () => board.entries().filter((e) => (e.value as { t: string }).t === "vote").length;
    await until("Ben's vote in the room", () => votes() === 1);

    await ben.phone("Raise hand"); await ben.has("the hand up", (_, l) => l.includes("Hand is up*"));
    await asha.has("whose hand", (p) => p?.notes === "Hands up: Ben");
    await vic.has("the card, with no vote", (p, l) => p?.line === first && l[0] === "Raise hand");
    await asha.phone("Next"); await vic.has("the next card", (p) => p?.line && p.line !== first && p.line !== "No card is on screen");
    await ben.has("a vote for this one", (_, l) => l[0] === "Vote");
    expect(votes()).toBe(1);

    await asha.press(/^End/); await asha.press(/^End/).catch(() => {});
    for (const p of [asha, ben, vic]) await p.has("no pad", (x) => x === null);
  } finally { await t.end(); }
}, 120_000);
