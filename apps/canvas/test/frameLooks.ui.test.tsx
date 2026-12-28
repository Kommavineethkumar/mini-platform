// @vitest-environment happy-dom
// Asking for a look and answering, as the board does it (useFrameLooks.tsx), over a room in memory: what is written, and in what order.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

const lab = vi.hoisted(() => ({ draw: () => {}, away: false }));
vi.mock("@mini/kit", async (load) => {
  const { useState } = await import("preact/hooks");
  return { ...(await load<object>()), useCollabRoom: (room: { entries(): unknown[] } | null) => { const [, d] = useState(0); lab.draw = () => d((n) => n + 1); return { room, status: room ? (lab.away ? "offline" : "live") : "loading", entries: room?.entries() ?? [], readOnly: false }; } };
});
import type { CanvasRoom } from "../src/collab";
import { answerId, answerValue, askId, askValue, backId, type LookEntry } from "../src/frameLooks";
import type { ShapeId } from "../src/model";
import { useFrameLooks, type FrameLooks, type LooksHost } from "../src/useFrameLooks";

const F = "abc:1" as ShapeId, ASHA = { id: "usr_asha", name: "Asha" }, BEN = { id: "usr_ben", name: "Ben" }, CHEN = { id: "usr_chen", name: "Chen" };
let rows: LookEntry[] = [], seq = 0, print = "1:a", looks: FrameLooks | null = null;
const did: string[] = [], sent: string[] = [], said: string[] = [], root = document.createElement("div");
const put = (id: string, value: unknown, by: string) => { rows = [...rows.filter((r) => r.id !== id), { id, value, by, at: ++seq, seq }]; };
const scope = { key: "team", kind: "workspace", self: BEN };
const room = {
  scope, name: "looks", entries: () => rows, get: (id: string) => rows.find((r) => r.id === id), close: () => {},
  update: async (id: string, value: unknown) => { did.push(`write ${id}`); put(id, value, BEN.id); if (lab.away) rows = rows.map((r) => (r.id === id ? { ...r, pending: true as const } : r)); lab.draw(); return { id, value, seq, ...(lab.away ? { pending: true } : {}) }; },
  remove: async (id: string) => { rows = rows.filter((r) => r.id !== id); lab.draw(); },
  batch: async (ops: { op: string; id: string; value?: unknown }[]) => { for (const o of ops) if (o.op === "del") rows = rows.filter((r) => r.id !== o.id); else put(o.id, o.value, BEN.id); lab.draw(); },
};
const canvas = { scope, name: "canvas" } as unknown as CanvasRoom, collab = { room: async () => room };
const items: object[] = [];
const host = {
  chat: { status: "ready", canWrite: true, items, send: async (body: string) => { sent.push(body); return "confirmed"; } },
  asks: { people: [], load: () => {}, online: true }, board: "Launch", where: "Launch", comments: () => 0, openComments: () => {}, arrival: null, tell: (text: string) => { said.push(text); },
} as unknown as LooksHost;
function Page() {
  looks = useFrameLooks({
    collab: collab as never, room: canvas, host, canEdit: true, stateOf: () => "ready", print: () => print, doc: print,
    ready: async () => { did.push("mark"); return true; }, nameOf: () => "Checkout", say: () => {}, did: () => {}, arrive: () => {},
  });
  return <>{looks?.card({ frame: F, x: 0, y: 0, onClose: () => {}, agree: () => {}, change: () => {} })}</>;
}
const show = async () => { await act(async () => render(<Page />, root)); await act(async () => { await Promise.resolve(); }); };
const button = (name: string) => [...document.querySelectorAll<HTMLButtonElement>("button")].find((b) => b.textContent?.trim() === name);
const press = (name: string) => act(async () => { button(name)?.click(); await new Promise((r) => setTimeout(r, 5)); });

beforeEach(() => { rows = []; seq = 0; print = "1:a"; did.length = 0; sent.length = 0; said.length = 0; lab.away = false; items.length = 0; document.body.append(root); });
afterEach(() => { act(() => render(null, root)); });

it("somebody who was asked asks again: the round stays that of who began it, and only the others are told", async () => {
  put(askId(ASHA.id, F), askValue(ASHA, [BEN, CHEN], "1:a", "n1"), ASHA.id);
  put(answerId(BEN.id, F), answerValue(BEN, "changes", "Bigger", "1:a"), BEN.id);
  put(answerId(CHEN.id, F), answerValue(CHEN, "good", "", "1:a"), CHEN.id);
  print = "1:b";
  await show();
  await press("Ask again");
  expect(did).toEqual(["mark", `write ${askId(BEN.id, F)}`]);
  expect(looks?.rounds.get(F)).toMatchObject({ by: ASHA.id, sender: BEN, print: "1:b", changed: false, people: [{ id: BEN.id }, { id: CHEN.id }] });
  expect(sent).toHaveLength(1);
  expect(sent[0]).toContain(`Asked: @{user:${CHEN.id}}. Reply`);
  // Ben's own word on it goes to Asha, who began it.
  await press("Looks good");
  expect(sent[1]).toMatch(new RegExp(`^@\\{user:${ASHA.id}\\} “Checkout”`));
});

it("the only one who was asked is not offered to ask again, and the mark is left alone", async () => {
  put(askId(ASHA.id, F), askValue(ASHA, [BEN], "1:a", "n1"), ASHA.id);
  put(answerId(BEN.id, F), answerValue(BEN, "changes", "Bigger", "1:a"), BEN.id);
  print = "1:b";
  await show();
  expect(button("Looks good")).toBeTruthy();
  expect(button("Ask again")).toBeUndefined();
  await press("Ask again");
  expect([did, sent]).toEqual([[], []]);
});

it("an answer that is taken back leaves nothing of what was said before it", async () => {
  put(askId(ASHA.id, F), askValue(ASHA, [BEN], "1:a", "n1"), ASHA.id);
  items.push({ id: "m1", clientId: "n1", from: `user:${ASHA.id}`, body: "Does it look good?", at: 1 }, { id: "m2", from: `user:${BEN.id}`, body: "Looks good", replyTo: "m1", at: 1.5 });
  put(answerId(BEN.id, F), answerValue(BEN, "changes", "Bigger", "1:a", "a1"), BEN.id);
  await show();
  expect(looks?.rounds.get(F)?.people[0]?.look?.says).toBe("changes");
  await press("Take back");
  expect(looks?.rounds.get(F)?.people[0]?.look).toBeUndefined();
  // An older Canvas knows nothing of the entry that says so, and finds the answer gone.
  expect(rows.map((r) => r.id)).toEqual([askId(ASHA.id, F), backId(BEN.id, F)]);
  expect(looks?.frameOf("a1")).toBe(F);
});

it("an answer given offline tells whoever asked once it has gone out, and once", async () => {
  put(askId(ASHA.id, F), askValue(ASHA, [BEN], "1:a", "n1"), ASHA.id);
  lab.away = true;
  await show();
  await press("Looks good");
  expect([sent, said]).toEqual([[], ["Your answer is kept, and goes out when you are back online."]]);
  const back = async (sentToo: boolean) => { lab.away = false; if (sentToo) rows = rows.map(({ pending: _, ...r }) => r); await act(async () => { lab.draw(); await new Promise((r) => setTimeout(r, 5)); }); };
  await back(false);
  expect(sent).toEqual([]);
  await back(true);
  await back(true);
  expect(sent).toHaveLength(1);
  expect(sent[0]).toMatch(new RegExp(`^@\\{user:${ASHA.id}\\} “Checkout”`));
  expect(said[1]).toBe("Your answer went out, and Asha was told.");
});

it("an answer that was taken back before it went out tells nobody", async () => {
  put(askId(ASHA.id, F), askValue(ASHA, [BEN], "1:a", "n1"), ASHA.id);
  lab.away = true;
  await show();
  await press("Looks good");
  await press("Take back");
  lab.away = false;
  rows = rows.map(({ pending: _, ...r }) => r);
  await act(async () => { lab.draw(); await new Promise((r) => setTimeout(r, 5)); });
  expect(sent).toEqual([]);
});
