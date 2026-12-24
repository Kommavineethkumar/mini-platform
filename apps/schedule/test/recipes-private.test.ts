// A yes to Chat about Only me events is not a yes to recipes and routines, which run by themselves and may write what they read
// somewhere else: they have a setting of their own, off by default. Here is every way a routine reads the schedule.
import { describe, expect, it } from "vitest";
import manifest from "../manifest.json";
import { recipesReadPrivate } from "../src/agentEvents";
import { NO_EVENT } from "../src/oneEvent";
import worker from "../src/worker";

const start = Date.now() + 60 * 60_000;
const kv: Record<string, unknown> = { "collab/v1/p/schedule-private/e/m1": { value: { title: "Therapy", kind: "meeting", start, end: start + 30 * 60_000, host: { id: "u7", name: "Dr Quill" }, attendees: [], notes: "Room 4" }, by: "u1", seq: 1, at: 1 } };
const RECIPES = { kind: "app", appId: "dev.mini.recipes" }, CHAT = { kind: "agent", runId: "r", appId: "dev.mini.agent" }, YOU = { kind: "user" };
const ctx = (settings: object, actor: object) => ({
  context: { workspace: "local:home" }, settings, actor, log: () => {}, invoke: async () => undefined,
  cap: async (c: string, op: string, a: { prefix: string; key: string }) => (c === "storage.kv" && op === "list" ? { keys: Object.keys(kv).filter((k) => k.startsWith(a.prefix)) } : c === "storage.kv" && op === "get" ? { value: kv[a.key] ?? null } : {}),
} as never);
/** Everything the three reads say, as text; a refusal by its message. */
const told = async (settings: object, actor: object, more: object = {}) => {
  const one = await Promise.resolve(worker["schedule.event.get.v1"]({ id: "me:m1", ...more }, ctx(settings, actor))).catch((e: Error) => e.message);
  const [list, next] = [await worker["schedule.events.list.v1"](more, ctx(settings, actor)), await worker["schedule.launcher.next.v1"](more as never, ctx(settings, actor))];
  return { one, list, all: JSON.stringify([one, list, next]) };
};
const PRIVATE = /Therapy|Quill|Room 4/;

describe("Only me events and recipes", () => {
  it("the setting is its own, off by default, and says what a routine could then do", () => {
    const s = manifest.settings.find((x) => x.key === "recipesReadPrivate");
    expect(s).toMatchObject({ type: "boolean", default: false, title: "Let recipes and routines read my Only me events" });
    expect(s?.description).toMatch(/title, people, notes and link.*nobody watching.*may write what it reads.*Off by default, also if Chat may read them/);
    for (const v of [{}, undefined, { recipesReadPrivate: "true" }, { chatReadsPrivate: true }]) expect(recipesReadPrivate(v)).toBe(false);
  });
  it("the yes to Chat alone gives a recipe or routine nothing", async () => {
    const r = await told({ chatReadsPrivate: true }, RECIPES);
    expect(r.all).not.toMatch(PRIVATE);
    expect(r.one).toBe(NO_EVENT);
    expect(r.list).toMatchObject({ onlyMe: "hidden", events: [{ title: "A private event", busy: true }] });
    expect(r.list.private).toBeUndefined();
  });
  it("nor to the Agent when a routine runs it with nobody there", async () => {
    expect((await told({ chatReadsPrivate: true }, CHAT, { unattended: true })).all).not.toMatch(PRIVATE);
    expect((await told({ chatReadsPrivate: true }, CHAT)).all).toMatch(PRIVATE);
    expect((await told({ recipesReadPrivate: true }, CHAT, { unattended: true })).all).toMatch(PRIVATE);
  });
  it("their own yes gives it to them, and not to Chat", async () => {
    const r = await told({ recipesReadPrivate: true }, RECIPES);
    expect(r.one).toMatchObject({ title: "Therapy", private: true });
    expect(r.list).toMatchObject({ onlyMe: "shown", private: true, events: [{ title: "Therapy" }] });
    expect((await told({ recipesReadPrivate: true }, CHAT)).all).not.toMatch(PRIVATE);
  });
  it("the person sees their own either way, and only Recipes is told which way the setting is", async () => {
    const r = await told({}, YOU);
    expect(r.all).toMatch(PRIVATE);
    expect(r.list).not.toHaveProperty("onlyMe");
    expect((await told({}, CHAT)).list).not.toHaveProperty("onlyMe");
  });
});
