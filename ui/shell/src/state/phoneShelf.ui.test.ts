// @vitest-environment happy-dom
// "Team shelf" on the paired phone, the shell's part (state/phoneShelf.ts): what is listed, and a press that opens one.
import { signal } from "@preact/signals";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { must } from "../testSupport";
import { __resetPhoneShelfForTests, phoneShelfDigest, takeShelfFromPhone } from "./phoneShelf";

const h = vi.hoisted(() => ({ locked: { value: false }, scope: { value: null as unknown }, rows: { value: [] as unknown[] }, old: { value: false }, opened: [] as string[], opens: true }));
vi.mock("./audience", async (real) => { h.locked = signal(false); return { ...(await real<typeof import("./audience")>()), lockedNow: h.locked }; });
vi.mock("./itemDiscussions", () => { h.scope = signal<unknown>(null); return { activeTeamScope: h.scope }; });
vi.mock("./teamShelf", () => {
  h.rows = signal<unknown[]>([]); h.old = signal(false);
  return { shelfRows: h.rows, shelfIsOld: () => h.old.value, placeName: (s: { label: { workspace: string } }) => s.label.workspace };
});

const scope = (key = "w:a/o/ws", workspace = "Design") => ({ kind: "workspace", key, label: { workspace }, self: { id: "u_me", name: "Asha" } });
const row = (id: string, over: Record<string, unknown> = {}) => ({ id: `hash-${id}`, key: `key-${id}`, title: `The ${id}`, appId: "dev.mini.canvas", app: "Canvas", by: "Ben", at: 5, open: () => { h.opened.push(id); return h.opens; }, ...over });
let n = 0;
const now = () => must(phoneShelfDigest.peek());
const press = (id: string, cmd = `c${++n}`, place = now().place) => takeShelfFromPhone({ shelf: 1, place, cmd, id });

beforeEach(() => {
  h.scope.value = scope(); h.opens = true; h.opened.length = 0; h.old.value = false;
  h.rows.value = [row("plan", { note: "Start here" }), row("notes", { app: "Notes", by: "you", blocked: "Notes is turned off here." })];
});
afterEach(() => { __resetPhoneShelfForTests(); h.locked.value = false; });

it("lists the shelf in its order, without keys or ids", () => {
  expect(now()).toMatchObject({ where: "Design", last: null, items: [
    { title: "The plan", app: "Canvas", by: "Ben", note: "Start here" },
    { title: "The notes", app: "Notes", by: "you", off: "Notes is turned off here." },
  ] });
  expect(now().old).toBeUndefined();
  for (const no of ["u_me", "w:a", "dev.mini", "hash-", "key-"]) expect(JSON.stringify(now())).not.toContain(no);
  h.old.value = true;
  expect(now().old).toBe(true);
});
it("opens the one it names, once, and says when it did not", () => {
  const [plan, notes] = now().items.map((i) => i.id);
  press(must(plan), "same"); press(must(plan), "same");
  expect(h.opened).toEqual(["plan"]);
  expect(now().last).toEqual({ cmd: "same", ok: true, say: "The plan is open on your computer." });
  h.opens = false; press(must(plan));
  expect(now().last).toMatchObject({ ok: false, say: "The plan did not open. Its app did not open it." });
  h.opened.length = 0;
  press(must(notes));
  expect(now().last).toMatchObject({ ok: false, say: "The notes did not open. Notes is turned off here." });
  h.rows.value = h.rows.value.slice(1); press(must(plan));
  expect(now().last).toMatchObject({ ok: false, say: "It is no longer on the shelf." });
  expect(h.opened).toEqual([]);
});
it("does not open for another team what the phone was shown for this one", () => {
  const was = now().place, id = must(now().items[0]).id;
  h.scope.value = scope("w:a/o/other", "Sales");
  press(id, "c-other", was);
  expect(h.opened).toEqual([]);
  expect(now().last).toMatchObject({ ok: false, say: expect.stringContaining("Another workspace") });
});
it("is nothing while Mini is locked, without a team, or with an empty shelf", () => {
  const w = { shelf: 1, place: now().place, id: must(now().items[0]).id };
  h.locked.value = true;
  expect(phoneShelfDigest.value).toBeNull();
  takeShelfFromPhone({ ...w, cmd: "l1" });
  h.locked.value = false; h.scope.value = null;
  expect(phoneShelfDigest.value).toBeNull();
  takeShelfFromPhone({ ...w, cmd: "l2" });
  expect(h.opened).toEqual([]);
  h.scope.value = scope(); h.rows.value = [];
  expect(phoneShelfDigest.value).toBeNull();
});
