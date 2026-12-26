// `work.cards` through the real broker (docs/INTEGRATION.md rule 9, "Test the mix"): Creative serves its session's cards with the
// real `serveWorkCards`; Canvas is bound by the real LinkBroker and reads the answer with the real `parseWorkCards`. Creative
// absent, switched off, or an app that does not declare the link: Canvas reads nothing. What crosses is lane titles and card words.
import { describe, expect, it } from "vitest";
import { parseWorkCards, serveWorkCards, WORK_CARDS_CALL, WORK_CARDS_LINK, type WorkCards } from "@mini/sdk";
import type { ProvideOptions } from "@mini/sdk/link";
import { LinkBroker, type BrokerApp, type BrokerFrame } from "./islandLink";

const tick = () => new Promise((r) => setTimeout(r, 0));
const CONSUMES = [{ id: WORK_CARDS_LINK, range: "^1.0.0", optional: true }];
const app = (id: string, provides?: string): BrokerApp => ({ id, version: "1.0.0", enabled: true, consumes: CONSUMES, ...(provides ? { provides: [{ id: provides, version: "1.0.0" }] } : {}) });

/** Creative's frame: the real SDK helper registers its options, and the broker's commands reach them as an app frame would. */
function creativeFrame(answer: (back: Record<string, unknown>) => WorkCards | null) {
  let opts: ProvideOptions | undefined;
  serveWorkCards({ provide: (_id, o) => { opts = o; return { publish() {}, signal() {}, close() {} }; } }, answer);
  const frame: BrokerFrame & { posted: Record<string, unknown>[] } = {
    frameId: "f-cr", appId: "dev.mini.creative", posted: [], post(m) { this.posted.push(m); },
    command: async (name, args) => {
      const a = args as { name?: string; args?: unknown; from?: { appId: string } };
      if (name === "link.open") return { output: { accept: true, version: opts?.version, features: opts?.features ?? [] } };
      if (name === "link.call") return { output: (await opts?.onCall?.(String(a.name), a.args, a.from ?? { appId: "" })) ?? null };
      return { output: null };
    },
  };
  return frame;
}
function world(apps: BrokerApp[]) {
  const frames = new Map<string, BrokerFrame & { posted: Record<string, unknown>[] }>();
  const b = new LinkBroker({ now: () => 1000, apps: () => apps, frame: (id) => frames.get(id), schedule: (fn) => fn(), after: () => () => {} });
  const add = <F extends BrokerFrame & { posted: Record<string, unknown>[] }>(f: F) => { frames.set(f.frameId, f); return f; };
  const consumer = (frameId: string, appId: string) => add({ frameId, appId, posted: [] as Record<string, unknown>[], post(m: Record<string, unknown>) { this.posted.push(m); }, command: async () => ({ output: null }) });
  return { b, add, consumer };
}
const lastStatus = (f: { posted: Record<string, unknown>[] }) => f.posted.filter((m) => m.type === "link.status" && m.link === WORK_CARDS_LINK).at(-1);
async function ask(w: ReturnType<typeof world>, f: BrokerFrame & { posted: Record<string, unknown>[] }, args: unknown) {
  await w.b.call(f.frameId, { type: "link.call", id: `c${f.posted.length}`, link: WORK_CARDS_LINK, name: WORK_CARDS_CALL, args });
  for (let i = 0; i < 5; i++) await tick();
  const r = f.posted.filter((m) => m.type === "link.result").at(-1) as { ok?: boolean; output?: unknown } | undefined;
  return r?.ok ? parseWorkCards(r.output) : null;
}

const BACK = { session: "s1", title: "Spring launch", kind: "brainstorm" };
const CARDS: WorkCards = { lanes: [{ title: "Ideas", cards: [{ id: "ca", text: "Launch on a Tuesday" }, { id: "cd", text: "Pop-up shop" }] }], at: 9 };

describe("work.cards through the shell", () => {
  it("Canvas asks Creative for a session's cards and gets lane titles and card words only", async () => {
    const asked: Record<string, unknown>[] = [];
    const w = world([app("dev.mini.canvas"), app("dev.mini.creative", WORK_CARDS_LINK)]);
    // Creative's answer, as a careless provider might write it: the parser drops all but the words.
    const creative = w.add(creativeFrame((back) => {
      asked.push(back);
      return back.session === "s1" ? { ...CARDS, lanes: CARDS.lanes.map((l) => ({ ...l, cards: l.cards.map((c) => ({ ...c, by: "Asha", votes: 3 })) })) } as WorkCards : null;
    }));
    w.b.hello(creative, { type: "link.hello", link: WORK_CARDS_LINK, role: "provider", version: "1.0.0", features: [] });
    const canvas = w.consumer("f-cv", "dev.mini.canvas");
    w.b.hello(canvas, { type: "link.hello", link: WORK_CARDS_LINK, role: "consumer", range: "^1.0.0", features: [] });
    await tick();
    expect(lastStatus(canvas)).toMatchObject({ state: "up", peer: { appId: "dev.mini.creative" } });
    const got = await ask(w, canvas, { back: BACK });
    expect(got).toEqual(CARDS);
    expect(JSON.stringify(got)).not.toMatch(/Asha|votes/);
    expect(asked).toEqual([BACK]);
    // Another session, or args with more than the way back: nothing, and Creative is not asked for the second.
    expect(await ask(w, canvas, { back: { ...BACK, session: "s2" } })).toBeNull();
    expect(await ask(w, canvas, { back: BACK, by: "Asha" })).toBeNull();
    expect(asked).toHaveLength(2);
  });

  it("Creative not running, or switched off: the link is down and Canvas reads nothing", async () => {
    const apps = [app("dev.mini.canvas"), app("dev.mini.creative", WORK_CARDS_LINK)];
    const w = world(apps);
    const canvas = w.consumer("f-cv", "dev.mini.canvas");
    w.b.hello(canvas, { type: "link.hello", link: WORK_CARDS_LINK, role: "consumer", range: "^1.0.0", features: [] });
    await tick();
    expect(lastStatus(canvas)).toMatchObject({ state: "down" });
    expect(await ask(w, canvas, { back: BACK })).toBeNull();
    const creative = w.add(creativeFrame(() => CARDS));
    w.b.hello(creative, { type: "link.hello", link: WORK_CARDS_LINK, role: "provider", version: "1.0.0", features: [] });
    await tick();
    expect(await ask(w, canvas, { back: BACK })).toEqual(CARDS);
    apps[1] = { ...(apps[1] as BrokerApp), enabled: false };
    w.b.appsChanged();
    await tick();
    expect(lastStatus(canvas)).toMatchObject({ state: "down" });
    expect(await ask(w, canvas, { back: BACK })).toBeNull();
  });

  it("an app that does not declare the link is refused", async () => {
    const w = world([{ id: "x.other", version: "1.0.0", enabled: true }, app("dev.mini.creative", WORK_CARDS_LINK)]);
    const other = w.consumer("f-x", "x.other");
    w.b.hello(other, { type: "link.hello", link: WORK_CARDS_LINK, role: "consumer", range: "^1.0.0", features: [] });
    expect(lastStatus(other)).toMatchObject({ state: "down", reason: "refused" });
  });
});
