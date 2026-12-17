// `work.here` through the real broker (docs/INTEGRATION.md rule 9, "Test the mix"): Canvas and Creative each serve their own
// link with the real `serveWorkHere`; a consumer (Builder) is bound by the real LinkBroker and reads the answer with the real
// `parseWorkHere`. Provider absent, switched off, undeclared, or not having the place open: the consumer reads nobody.
import { describe, expect, it } from "vitest";
import { parseWorkHere, serveWorkHere, WORK_HERE_LINKS, type WorkHere } from "@mini/sdk";
import type { ProvideOptions } from "@mini/sdk/link";
import { LinkBroker, type BrokerApp, type BrokerFrame } from "./islandLink";

const tick = () => new Promise((r) => setTimeout(r, 0));
const CONSUMES = [{ id: WORK_HERE_LINKS.canvas, range: "^1.0.0", optional: true }, { id: WORK_HERE_LINKS.creative, range: "^1.0.0", optional: true }];
const app = (id: string, provides?: string): BrokerApp => ({ id, version: "1.0.0", enabled: true, consumes: CONSUMES, ...(provides ? { provides: [{ id: provides, version: "1.0.0" }] } : {}) });

/** A provider frame: the real SDK helper registers its options, and the broker's commands reach them as an app frame would. */
function providerFrame(frameId: string, appId: string, which: "canvas" | "creative", answer: (back: Record<string, unknown>) => WorkHere | null) {
  let opts: ProvideOptions | undefined;
  serveWorkHere({ provide: (_id, o) => { opts = o; return { publish() {}, signal() {}, close() {} }; } }, which, answer);
  const frame: BrokerFrame & { posted: Record<string, unknown>[] } = {
    frameId, appId, posted: [], post(m) { this.posted.push(m); },
    command: async (name, args) => {
      const a = args as { name?: string; args?: unknown; from?: { appId: string } };
      if (name === "link.open") return { output: { accept: true, version: opts?.version, features: [] } };
      if (name === "link.call") return { output: opts?.onCall?.(String(a.name), a.args, a.from ?? { appId: "" }) ?? null };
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
  return { b, add, consumer, frames };
}
const lastStatus = (f: { posted: Record<string, unknown>[] }, link: string) => f.posted.filter((m) => m.type === "link.status" && m.link === link).at(-1);
const result = (f: { posted: Record<string, unknown>[] }) => f.posted.filter((m) => m.type === "link.result").at(-1);

async function ask(w: ReturnType<typeof world>, f: BrokerFrame & { posted: Record<string, unknown>[] }, link: string, back: unknown) {
  await w.b.call(f.frameId, { type: "link.call", id: `c${f.posted.length}`, link, name: "here", args: { back } });
  await tick();
  const r = result(f) as { ok?: boolean; output?: unknown } | undefined;
  return r?.ok ? parseWorkHere(r.output) : null;
}

describe("work.here through the shell", () => {
  const BACK = { session: "s1", title: "Spring launch", kind: "brainstorm" };

  it("Builder asks Creative and Canvas each on their own link, and gets a count and colours only", async () => {
    const w = world([app("dev.mini.builder"), app("dev.mini.creative", WORK_HERE_LINKS.creative), app("dev.mini.canvas", WORK_HERE_LINKS.canvas)]);
    const creative = w.add(providerFrame("f-cr", "dev.mini.creative", "creative", (b) => (b.session === "s1" ? { count: 2, hues: [1, 4], at: 5 } : null)));
    const canvas = w.add(providerFrame("f-cv", "dev.mini.canvas", "canvas", () => ({ count: 1, hues: [6], at: 5 })));
    w.b.hello(creative, { type: "link.hello", link: WORK_HERE_LINKS.creative, role: "provider", version: "1.0.0", features: [] });
    w.b.hello(canvas, { type: "link.hello", link: WORK_HERE_LINKS.canvas, role: "provider", version: "1.0.0", features: [] });
    const builder = w.consumer("f-bd", "dev.mini.builder");
    for (const link of [WORK_HERE_LINKS.creative, WORK_HERE_LINKS.canvas]) w.b.hello(builder, { type: "link.hello", link, role: "consumer", range: "^1.0.0", features: [] });
    await tick();
    expect(lastStatus(builder, WORK_HERE_LINKS.creative)).toMatchObject({ state: "up", peer: { appId: "dev.mini.creative" } });
    expect(lastStatus(builder, WORK_HERE_LINKS.canvas)).toMatchObject({ state: "up", peer: { appId: "dev.mini.canvas" } });
    expect(await ask(w, builder, WORK_HERE_LINKS.creative, BACK)).toEqual({ count: 2, hues: [1, 4], at: 5 });
    expect(await ask(w, builder, WORK_HERE_LINKS.canvas, { go: "a" })).toEqual({ count: 1, hues: [6], at: 5 });
    // A session Creative does not have open: nothing, which reads as nobody.
    expect(await ask(w, builder, WORK_HERE_LINKS.creative, { ...BACK, session: "s2" })).toBeNull();
  });

  it("no provider running, or Creative switched off: the link is down and the consumer reads nobody", async () => {
    const apps = [app("dev.mini.builder"), app("dev.mini.creative", WORK_HERE_LINKS.creative)];
    const w = world(apps);
    const builder = w.consumer("f-bd", "dev.mini.builder");
    w.b.hello(builder, { type: "link.hello", link: WORK_HERE_LINKS.creative, role: "consumer", range: "^1.0.0", features: [] });
    await tick();
    expect(lastStatus(builder, WORK_HERE_LINKS.creative)).toMatchObject({ state: "down" });
    expect(await ask(w, builder, WORK_HERE_LINKS.creative, BACK)).toBeNull();
    const creative = w.add(providerFrame("f-cr", "dev.mini.creative", "creative", () => ({ count: 3, hues: [0], at: 1 })));
    w.b.hello(creative, { type: "link.hello", link: WORK_HERE_LINKS.creative, role: "provider", version: "1.0.0", features: [] });
    await tick();
    expect(await ask(w, builder, WORK_HERE_LINKS.creative, BACK)).toMatchObject({ count: 3 });
    apps[1] = { ...(apps[1] as BrokerApp), enabled: false };
    w.b.appsChanged();
    await tick();
    expect(lastStatus(builder, WORK_HERE_LINKS.creative)).toMatchObject({ state: "down" });
    expect(await ask(w, builder, WORK_HERE_LINKS.creative, BACK)).toBeNull();
  });

  it("an app that does not declare the link is refused", async () => {
    const w = world([{ id: "x.other", version: "1.0.0", enabled: true }, app("dev.mini.creative", WORK_HERE_LINKS.creative)]);
    const other = w.consumer("f-x", "x.other");
    w.b.hello(other, { type: "link.hello", link: WORK_HERE_LINKS.creative, role: "consumer", range: "^1.0.0", features: [] });
    expect(lastStatus(other, WORK_HERE_LINKS.creative)).toMatchObject({ state: "down", reason: "refused" });
  });
});
