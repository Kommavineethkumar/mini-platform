// "Your sessions", the widget, and its box: read from and written to the same keys the view's rooms use, with the SDK's own room over them.
import { checkWidgetData } from "@mini/sdk";
import { createTestHost } from "@mini/sdk/testing";
import type { WidgetData } from "@mini/types";
import { describe, expect, it, vi } from "vitest";
import manifest from "../manifest.json";
import { BOX_KEY, follow, readNote, type Idea } from "../src/box";
import { keptKey } from "../src/kept";
import { validItem, validSession } from "../src/model";
import worker from "../src/worker";

const HOUR = 3_600_000;
const by = { id: "me", name: "You" };
type Kv = Record<string, unknown>;
const at = (room: string, id: string, value: unknown, seq = 1): Kv => ({ [`collab/v1/p/${room}/e/${id}`]: { value, seq, by: "me", at: 1 } });
const session = (id: string, title: string, made: number, more: object = {}): Kv => at("sessions", id, { title, kind: "brainstorm", by, at: made, ...more });
const card = (of: string, id: string, lane = "ideas", more: object = {}): Kv => at(`s.${of}`, id, { t: "card", text: `Secret ${id}`, lane, by, at: 5, ...more });
const make = (kv: Kv = {}, context: object = { workspace: "ws_1" }) => createTestHost({ manifest, kv, actor: { kind: "user" }, context } as never);
const look = async (h: ReturnType<typeof make>, who = {}): Promise<WidgetData> => {
  const d = await h.run(worker, "creative.widget.sessions.v1", undefined, who) as WidgetData;
  expect(checkWidgetData(d)).toBeNull();
  expect([...(d.glance?.text ?? "")].length).toBeLessThanOrEqual(24);
  return d;
};
const live = (h: ReturnType<typeof make>, room: string) => [...h.kv.entries()].filter(([k, v]) => k.startsWith(`collab/v1/p/${room}/e/`) && !(v as { tomb?: boolean }).tomb).map(([, v]) => (v as { value: { text?: string; title?: string } }).value);

describe("Your sessions", () => {
  it("leads with the one that is on, then the one open last, and says what each came to but none of its words", async () => {
    const now = Date.now();
    const d = await look(make({
      ...session("old", "Summer trip", now - 90 * HOUR), ...session("new", "Garden", now - 2 * HOUR), ...session("on", "Checkout", now - 5 * HOUR, { kind: "review", starts: now - HOUR, ends: now + HOUR }),
      ...session("later", "Next week", now, { starts: now + 100 * HOUR, ends: now + 101 * HOUR }),
      ...card("old", "a", "decided"), ...card("old", "b"), ...card("new", "c"),
      [keptKey({ person: "me", workspace: "ws_1" }, "creative.looked.p:ws_1.old")]: { v: String(now - HOUR), at: now },
    }));
    expect(d.items?.map((i) => [i.title, i.subtitle?.replace(/\d\d:\d\d/, "HH:MM"), i.private])).toEqual([["Checkout", "On now, until HH:MM · No cards yet", true], ["Summer trip", "1 decided", true], ["Garden", "1 card", true]]);
    expect([d.value, d.unit, d.glance?.text]).toEqual([4, "sessions", "1 on now"]);
    expect(JSON.stringify(d)).not.toContain("Secret");
    expect(d.add?.input).toEqual({ session: "old" });
    expect(d.items?.[1]?.open?.params).toEqual({ session: "old", title: "Summer trip", kind: "brainstorm" });
  });

  it("leads with the newest session on a long list too, and puts an idea there", async () => {
    const now = Date.now(), d = await look(make(Object.assign({}, ...Array.from({ length: 400 }, (_, i) => session(`c${String(i).padStart(5, "0")}`, `Weekly ${i}`, now - (500 - i) * HOUR)))));
    expect([d.items?.[0]?.title, d.value, d.add?.input]).toEqual(["Weekly 399", 400, { session: "c00399" }]);
  });

  it("does not say how many cards lie face down while a writing round is on", async () => {
    const now = Date.now();
    const d = await look(make({ ...session("s1", "Quiet", now), ...card("s1", "a", "ideas", { at: now }), ...at("s.s1", "round", { t: "round", starts: now - 1000, ends: now + HOUR / 2, by, at: now - 1000 }) }));
    expect(d.items?.[0]?.subtitle).toBe("A writing round is on");
  });

  it("in a shared workspace shows what was last seen here, opens by id alone, and has no box", async () => {
    const h = make({ "collab/v1/t/w:acc/org/ws_1/sessions/e/s1": { value: { title: "Team plan", kind: "meeting", by, at: 5 }, seq: 1 }, ...session("mine", "My own", 9) }, { account: "acc", org: "org", workspace: "ws_1" });
    const d = await look(h);
    expect(d.items?.map((i) => [i.title, i.open?.params])).toEqual([["Team plan", { session: "s1" }]]);
    expect(d.add).toBeUndefined();
    await expect(h.run(worker, "creative.idea.add.v1", { text: "x" })).rejects.toThrow(/shared/);
  });

  it("starts a brainstorm with the first idea, adds the next to it, and takes both back", async () => {
    const h = make(), first = await look(h);
    expect([first.kind, first.add?.done]).toEqual(["empty", "Started a brainstorm with it"]);
    const one = await h.run(worker, "creative.idea.add.v1", { text: " A slower train " }) as Idea & { undo: { action: string; input: Idea } };
    const then = await look(h);
    expect([then.items?.[0]?.subtitle, then.add?.input, then.add?.done]).toEqual(["1 card", { session: one.session }, "Added to your last brainstorm"]);
    const two = await h.run(worker, "creative.idea.add.v1", { text: "Take the bikes", session: one.session }) as typeof one;
    expect(live(h, `s.${one.session}`).map((c) => c.text)).toEqual(["A slower train", "Take the bikes"]);
    // Everything that was written is what the view's own rooms take.
    for (const [k, v] of h.kv) { const m = /\/(sessions|s\.[^/]+)\/e\/(.+)$/.exec(k); if (m) expect((m[1] === "sessions" ? validSession : validItem)(m[2] ?? "", (v as { value: unknown }).value)).toBeNull(); }
    // The session holds another idea now, so it stays when the one that began it goes.
    expect(await h.run(worker, one.undo.action as never, one.undo.input)).toEqual({ removed: true });
    expect([live(h, "sessions").length, live(h, `s.${one.session}`).map((c) => c.text)]).toEqual([1, ["Take the bikes"]]);
    expect(await h.run(worker, "creative.idea.undo.v1", two.undo.input)).toEqual({ removed: true });
    const alone = await h.run(worker, "creative.idea.add.v1", { text: "Alone" }) as typeof one;
    await h.run(worker, "creative.idea.undo.v1", alone.undo.input);
    expect(live(h, "sessions")).toHaveLength(1);
    expect((h.kv.get("collab/v1/p/sessions/meta") as { head: number }).head).toBe(3);
  });

  it("leaves an idea that was changed or voted for since", async () => {
    const h = make(), { undo, session: s, card: c } = await h.run(worker, "creative.idea.add.v1", { text: "One" }) as Idea & { undo: { input: Idea } };
    h.kv.set(`collab/v1/p/s.${s}/e/v:${c}:me`, { value: { t: "vote", card: c, by, at: 6 }, seq: 9 });
    await expect(h.run(worker, "creative.idea.undo.v1", undo.input)).rejects.toThrow(/votes/);
    await expect(h.run(worker, "creative.idea.undo.v1", { ...undo.input, text: "Other" })).rejects.toThrow(/changed/);
    expect(live(h, `s.${s}`)).toHaveLength(2);
  });

  it("answers the person only, and refuses an idea from anyone else", async () => {
    const h = make(session("s1", "Hidden title", 5));
    for (const who of [{ actor: { kind: "agent", runId: "r", appId: "dev.mini.agent" } }, { actor: { kind: "app", appId: "dev.other" } }, { task: "run_1" }]) {
      expect(JSON.stringify(await look(h, who))).not.toContain("Hidden title");
      await expect(h.run(worker, "creative.idea.add.v1", { text: "x" }, who as never)).rejects.toThrow(/Only you/);
    }
    await expect(h.run(worker, "creative.idea.add.v1", { text: "  " })).rejects.toThrow(/Write the idea/);
  });

  it("tells a room that is open, which writes it once under the same id and takes it away on Undo", async () => {
    const h = make(session("s1", "Garden", 5)), idea = await h.run(worker, "creative.idea.add.v1", { text: "Beans", session: "s1" }) as Idea & { undo: { input: Idea } };
    const held = new Map<string, unknown>(), room = { get: (id: string) => held.get(id), update: vi.fn(async (id: string, v: unknown) => { held.set(id, v); }), remove: vi.fn(async (id: string) => { held.delete(id); }) };
    const note = () => readNote(h.kv.get(BOX_KEY), Date.now());
    await follow(note(), "s.other", room);
    expect(held.size).toBe(0);
    await follow(note(), "s.s1", room); await follow(note(), "s.s1", room);
    expect([room.update.mock.calls.length, (held.get(idea.card) as { text: string }).text]).toEqual([1, "Beans"]);
    await h.run(worker, "creative.idea.undo.v1", idea.undo.input);
    await follow(note(), "s.s1", room);
    expect(held.size).toBe(0);
    expect(readNote(h.kv.get(BOX_KEY), Date.now() + HOUR)).toBeNull();
  });

  it("has a preview Mini can draw", () => { expect(checkWidgetData(manifest.widgets[0]?.preview)).toBeNull(); });
});
