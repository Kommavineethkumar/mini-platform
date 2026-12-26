// `work.feedback` through the real broker (docs/INTEGRATION.md rule 9, "Test the mix"): Canvas and Creative each serve their own
// link with the real `serveWorkFeedback`; Builder is bound by the real LinkBroker and reads the answer with the real
// `parseWorkFeedback`. Provider absent, switched off, undeclared, or with nothing from that project: Builder reads nothing.
import { describe, expect, it } from "vitest";
import {
  parseWorkFeedback, parseWorkFeedbackAnswered, parseWorkFeedbackAsked, parseWorkFeedbackMadeAnswer, parseWorkFeedbackUpdated, serveWorkFeedback, WORK_FEEDBACK_LINKS, WORK_FEEDBACK_VERSION, type FeedbackAnswer,
  type WorkFeedback, type WorkMade, type WorkOutlineUpdate, type WorkQuestion, type WorkReviewMade, type WorkUpdateCounts,
} from "@mini/sdk";
import type { ProvideOptions } from "@mini/sdk/link";
import { LinkBroker, type BrokerApp, type BrokerFrame } from "./islandLink";

const tick = () => new Promise((r) => setTimeout(r, 0));
const CONSUMES = [{ id: WORK_FEEDBACK_LINKS.canvas, range: "^1.0.0", optional: true }, { id: WORK_FEEDBACK_LINKS.creative, range: "^1.0.0", optional: true }];
const app = (id: string, provides?: string): BrokerApp => ({ id, version: "1.0.0", enabled: true, consumes: CONSUMES, ...(provides ? { provides: [{ id: provides, version: "1.0.0" }] } : {}) });

/** A provider frame: the real SDK helper registers its options, and the broker's commands reach them as an app frame would. */
function providerFrame(frameId: string, appId: string, which: "canvas" | "creative", answer: (project: string) => WorkFeedback | null, answered?: (a: FeedbackAnswer) => boolean,
  update?: (u: WorkOutlineUpdate) => WorkUpdateCounts | null, ask?: (q: WorkQuestion) => string | null, screen?: boolean) {
  let opts: ProvideOptions | undefined;
  const handlers = answered || update || ask ? { notes: answer, ...(answered ? { answered } : {}), ...(update ? { update } : {}), ...(ask ? { ask } : {}), ...(screen ? { screen } : {}) } : answer;
  serveWorkFeedback({ provide: (_id, o) => { opts = o; return { publish() {}, signal() {}, close() {} }; } }, which, handlers, { freshMs: 0 });
  const frame: BrokerFrame & { posted: Record<string, unknown>[] } = {
    frameId, appId, posted: [], post(m) { this.posted.push(m); },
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
const lastStatus = (f: { posted: Record<string, unknown>[] }, link: string) => f.posted.filter((m) => m.type === "link.status" && m.link === link).at(-1);
const result = (f: { posted: Record<string, unknown>[] }) => f.posted.filter((m) => m.type === "link.result").at(-1);

async function ask(w: ReturnType<typeof world>, f: BrokerFrame & { posted: Record<string, unknown>[] }, link: string, project: unknown) {
  await w.b.call(f.frameId, { type: "link.call", id: `c${f.posted.length}`, link, name: "notes", args: { project } });
  for (let i = 0; i < 5; i++) await tick();
  const r = result(f) as { ok?: boolean; output?: unknown } | undefined;
  return r?.ok ? parseWorkFeedback(r.output) : null;
}

const BOARD: WorkFeedback = { notes: [{ id: "n1", text: "Make it say Join free", part: "Sign up", at: 5 }], place: { title: "Launch tracker", back: { go: "a:1" } } };
const SESSION: WorkFeedback = { notes: [{ id: "n2", text: "Sort by date", at: 6 }], place: { title: "Review: Launch tracker", back: { session: "s1", title: "Review: Launch tracker", kind: "review" } } };

describe("work.feedback through the shell", () => {
  it("Builder asks Canvas and Creative each on their own link, and gets the notes' words only", async () => {
    const w = world([app("dev.mini.builder"), app("dev.mini.creative", WORK_FEEDBACK_LINKS.creative), app("dev.mini.canvas", WORK_FEEDBACK_LINKS.canvas)]);
    const canvas = w.add(providerFrame("f-cv", "dev.mini.canvas", "canvas", (p) => (p === "p1" ? { ...BOARD, notes: BOARD.notes.map((n) => ({ ...n, author: "Asha" })) } as WorkFeedback : null)));
    const creative = w.add(providerFrame("f-cr", "dev.mini.creative", "creative", (p) => (p === "p1" ? SESSION : null)));
    w.b.hello(canvas, { type: "link.hello", link: WORK_FEEDBACK_LINKS.canvas, role: "provider", version: "1.0.0", features: [] });
    w.b.hello(creative, { type: "link.hello", link: WORK_FEEDBACK_LINKS.creative, role: "provider", version: "1.0.0", features: [] });
    const builder = w.consumer("f-bd", "dev.mini.builder");
    for (const link of [WORK_FEEDBACK_LINKS.canvas, WORK_FEEDBACK_LINKS.creative]) w.b.hello(builder, { type: "link.hello", link, role: "consumer", range: "^1.0.0", features: [] });
    await tick();
    expect(lastStatus(builder, WORK_FEEDBACK_LINKS.canvas)).toMatchObject({ state: "up", peer: { appId: "dev.mini.canvas" } });
    expect(lastStatus(builder, WORK_FEEDBACK_LINKS.creative)).toMatchObject({ state: "up", peer: { appId: "dev.mini.creative" } });
    const fromBoard = await ask(w, builder, WORK_FEEDBACK_LINKS.canvas, "p1");
    expect(fromBoard).toEqual(BOARD);
    expect(JSON.stringify(fromBoard)).not.toContain("Asha");
    expect(await ask(w, builder, WORK_FEEDBACK_LINKS.creative, "p1")).toEqual(SESSION);
    // Another app's project, or a project id the provider would not read: nothing.
    expect(await ask(w, builder, WORK_FEEDBACK_LINKS.creative, "p2")).toBeNull();
    expect(await ask(w, builder, WORK_FEEDBACK_LINKS.canvas, "../p1")).toBeNull();
  });

  it("no provider running, or Canvas switched off: the link is down and Builder reads nothing", async () => {
    const apps = [app("dev.mini.builder"), app("dev.mini.canvas", WORK_FEEDBACK_LINKS.canvas)];
    const w = world(apps);
    const builder = w.consumer("f-bd", "dev.mini.builder");
    w.b.hello(builder, { type: "link.hello", link: WORK_FEEDBACK_LINKS.canvas, role: "consumer", range: "^1.0.0", features: [] });
    await tick();
    expect(lastStatus(builder, WORK_FEEDBACK_LINKS.canvas)).toMatchObject({ state: "down" });
    expect(await ask(w, builder, WORK_FEEDBACK_LINKS.canvas, "p1")).toBeNull();
    const canvas = w.add(providerFrame("f-cv", "dev.mini.canvas", "canvas", () => BOARD));
    w.b.hello(canvas, { type: "link.hello", link: WORK_FEEDBACK_LINKS.canvas, role: "provider", version: "1.0.0", features: [] });
    await tick();
    expect(await ask(w, builder, WORK_FEEDBACK_LINKS.canvas, "p1")).toEqual(BOARD);
    apps[1] = { ...(apps[1] as BrokerApp), enabled: false };
    w.b.appsChanged();
    await tick();
    expect(lastStatus(builder, WORK_FEEDBACK_LINKS.canvas)).toMatchObject({ state: "down" });
    expect(await ask(w, builder, WORK_FEEDBACK_LINKS.canvas, "p1")).toBeNull();
  });

  it("an app that does not declare the link is refused", async () => {
    const w = world([{ id: "x.other", version: "1.0.0", enabled: true }, app("dev.mini.creative", WORK_FEEDBACK_LINKS.creative)]);
    const other = w.consumer("f-x", "x.other");
    w.b.hello(other, { type: "link.hello", link: WORK_FEEDBACK_LINKS.creative, role: "consumer", range: "^1.0.0", features: [] });
    expect(lastStatus(other, WORK_FEEDBACK_LINKS.creative)).toMatchObject({ state: "down", reason: "refused" });
  });

  it("closing the loop: Done travels back as `answered`, and an older provider that does not know the call reads as not marked", async () => {
    const marks: FeedbackAnswer[] = [];
    const w = world([app("dev.mini.builder"), app("dev.mini.canvas", WORK_FEEDBACK_LINKS.canvas), app("dev.mini.creative", WORK_FEEDBACK_LINKS.creative)]);
    // Canvas is 1.1 and marks; Creative is an older 1.0 provider without the call.
    const canvas = w.add(providerFrame("f-cv", "dev.mini.canvas", "canvas", () => BOARD, (a) => { marks.push(a); return a.id === "n1"; }));
    const creative = w.add(providerFrame("f-cr", "dev.mini.creative", "creative", () => SESSION));
    w.b.hello(canvas, { type: "link.hello", link: WORK_FEEDBACK_LINKS.canvas, role: "provider", version: "1.1.0", features: ["answered"] });
    w.b.hello(creative, { type: "link.hello", link: WORK_FEEDBACK_LINKS.creative, role: "provider", version: "1.0.0", features: [] });
    const builder = w.consumer("f-bd", "dev.mini.builder");
    for (const link of [WORK_FEEDBACK_LINKS.canvas, WORK_FEEDBACK_LINKS.creative]) w.b.hello(builder, { type: "link.hello", link, role: "consumer", range: "^1.0.0", features: [] });
    await tick();
    expect(lastStatus(builder, WORK_FEEDBACK_LINKS.canvas)).toMatchObject({ state: "up", peer: { appId: "dev.mini.canvas", version: WORK_FEEDBACK_VERSION, features: ["answered"] } });
    const answer = async (link: string, args: unknown) => {
      await w.b.call(builder.frameId, { type: "link.call", id: `a${builder.posted.length}`, link, name: "answered", args });
      for (let i = 0; i < 5; i++) await tick();
      const r = result(builder) as { ok?: boolean; output?: unknown } | undefined;
      return { output: r?.output, marked: r?.ok === true && parseWorkFeedbackAnswered(r.output) };
    };
    const done = await answer(WORK_FEEDBACK_LINKS.canvas, { project: "p1", id: "n1", done: true });
    expect(done).toEqual({ output: { ok: true }, marked: true });
    expect((await answer(WORK_FEEDBACK_LINKS.canvas, { project: "p1", id: "n1", done: false })).marked).toBe(true);
    expect((await answer(WORK_FEEDBACK_LINKS.canvas, { project: "p1", id: "n7", done: true })).marked).toBe(false);
    expect((await answer(WORK_FEEDBACK_LINKS.canvas, { project: "p1", id: "n1", done: true, by: "Asha" })).marked).toBe(false);
    expect(marks).toEqual([{ project: "p1", id: "n1", done: true }, { project: "p1", id: "n1", done: false }, { project: "p1", id: "n7", done: true }]);
    // The 1.0-style provider (no mark handler) says no, and its notes still come back.
    expect((await answer(WORK_FEEDBACK_LINKS.creative, { project: "p1", id: "n2", done: true })).marked).toBe(false);
    expect(await ask(w, builder, WORK_FEEDBACK_LINKS.creative, "p1")).toEqual(SESSION);
  });

  it("keeping the board in step: `update` carries the app's outline only, and an older Canvas answers nothing", async () => {
    const asked: WorkOutlineUpdate[] = [];
    const w = world([app("dev.mini.builder"), app("dev.mini.canvas", WORK_FEEDBACK_LINKS.canvas)]);
    const canvas = w.add(providerFrame("f-cv", "dev.mini.canvas", "canvas", () => BOARD, undefined, (u) => { asked.push(u); return u.project === "p1" ? { added: 2, gone: 1 } : null; }));
    w.b.hello(canvas, { type: "link.hello", link: WORK_FEEDBACK_LINKS.canvas, role: "provider", version: "1.2.0", features: ["update"] });
    const builder = w.consumer("f-bd", "dev.mini.builder");
    w.b.hello(builder, { type: "link.hello", link: WORK_FEEDBACK_LINKS.canvas, role: "consumer", range: "^1.0.0", features: [] });
    await tick();
    expect(lastStatus(builder, WORK_FEEDBACK_LINKS.canvas)).toMatchObject({ state: "up", peer: { appId: "dev.mini.canvas", version: WORK_FEEDBACK_VERSION, features: ["update"] } });
    const update = async (args: unknown) => {
      await w.b.call(builder.frameId, { type: "link.call", id: `u${builder.posted.length}`, link: WORK_FEEDBACK_LINKS.canvas, name: "update", args });
      for (let i = 0; i < 5; i++) await tick();
      const r = result(builder) as { ok?: boolean; output?: unknown } | undefined;
      return r?.ok ? parseWorkFeedbackUpdated(r.output) : { state: "absent" };
    };
    const outline = { title: "Launch tracker", groups: [{ title: "Buttons", items: ["Sign up", "Export"] }] };
    expect(await update({ project: "p1", outline })).toEqual({ state: "updated", added: 2, gone: 1 });
    expect(asked).toEqual([{ project: "p1", outline }]);
    // Canvas would not (another project), or the args carry more than the outline: not done.
    expect(await update({ project: "p2", outline })).toEqual({ state: "refused" });
    expect(await update({ project: "p1", outline, by: "Asha" })).toEqual({ state: "refused" });
    expect(asked).toHaveLength(2);
    // An older Canvas (no update handler, so it does not say "update") answers nothing for the call.
    const w2 = world([app("dev.mini.builder"), app("dev.mini.canvas", WORK_FEEDBACK_LINKS.canvas)]);
    const old = w2.add(providerFrame("f-cv", "dev.mini.canvas", "canvas", () => BOARD, () => true));
    w2.b.hello(old, { type: "link.hello", link: WORK_FEEDBACK_LINKS.canvas, role: "provider", version: "1.1.0", features: ["answered"] });
    const b2 = w2.consumer("f-bd", "dev.mini.builder");
    w2.b.hello(b2, { type: "link.hello", link: WORK_FEEDBACK_LINKS.canvas, role: "consumer", range: "^1.0.0", features: [] });
    await tick();
    expect(lastStatus(b2, WORK_FEEDBACK_LINKS.canvas)).toMatchObject({ state: "up", peer: { features: ["answered"] } });
    await w2.b.call(b2.frameId, { type: "link.call", id: "u0", link: WORK_FEEDBACK_LINKS.canvas, name: "update", args: { project: "p1", outline } });
    for (let i = 0; i < 5; i++) await tick();
    const r = result(b2) as { ok?: boolean; output?: unknown } | undefined;
    expect(r?.ok ? r.output : null).toBeNull();
  });

  it("a sketch of the screen (1.4): `update` carries the parts in page order only to a provider that serves `screen`", async () => {
    const asked: [string, WorkOutlineUpdate][] = [];
    const w = world([app("dev.mini.builder"), app("dev.mini.canvas", WORK_FEEDBACK_LINKS.canvas), app("dev.mini.creative", WORK_FEEDBACK_LINKS.creative)]);
    const canvas = w.add(providerFrame("f-cv", "dev.mini.canvas", "canvas", () => BOARD, () => true, (u) => { asked.push(["canvas", u]); return { added: 1, gone: 0 }; }, undefined, true));
    const creative = w.add(providerFrame("f-cr", "dev.mini.creative", "creative", () => SESSION, () => true, (u) => { asked.push(["creative", u]); return { added: 1, gone: 0 }; }));
    w.b.hello(canvas, { type: "link.hello", link: WORK_FEEDBACK_LINKS.canvas, role: "provider", version: "1.4.0", features: ["answered", "update", "screen"] });
    w.b.hello(creative, { type: "link.hello", link: WORK_FEEDBACK_LINKS.creative, role: "provider", version: "1.3.0", features: ["answered", "update"] });
    const builder = w.consumer("f-bd", "dev.mini.builder");
    for (const link of [WORK_FEEDBACK_LINKS.canvas, WORK_FEEDBACK_LINKS.creative]) w.b.hello(builder, { type: "link.hello", link, role: "consumer", range: "^1.0.0", features: [] });
    await tick();
    expect(lastStatus(builder, WORK_FEEDBACK_LINKS.canvas)).toMatchObject({ state: "up", peer: { features: ["answered", "update", "screen"] } });
    const update = async (link: string, args: unknown) => {
      await w.b.call(builder.frameId, { type: "link.call", id: `u${builder.posted.length}`, link, name: "update", args });
      for (let i = 0; i < 5; i++) await tick();
      const r = result(builder) as { ok?: boolean; output?: unknown } | undefined;
      return r?.ok ? parseWorkFeedbackUpdated(r.output) : { state: "absent" };
    };
    const outline = { title: "Launch tracker", groups: [{ title: "Buttons", items: ["Sign up", "Export"] }] };
    const screen = [{ k: "heading", t: "Launches" }, { k: "button", t: "Sign up" }, { k: "button", t: "Export" }];
    expect(await update(WORK_FEEDBACK_LINKS.canvas, { project: "p1", outline, screen })).toEqual({ state: "updated", added: 1, gone: 0 });
    expect(asked).toEqual([["canvas", { project: "p1", outline, screen }]]);
    // A part that carries anything but its kind and words, or an unknown kind, refuses the whole call.
    expect(await update(WORK_FEEDBACK_LINKS.canvas, { project: "p1", outline, screen: [{ k: "button", t: "Go", by: "Asha" }] })).toEqual({ state: "refused" });
    expect(await update(WORK_FEEDBACK_LINKS.canvas, { project: "p1", outline, screen: [{ k: "image", t: "Logo" }] })).toEqual({ state: "refused" });
    // Creative does not serve `screen`: an update that carries one is refused there, one without it still works.
    expect(await update(WORK_FEEDBACK_LINKS.creative, { project: "p1", outline, screen })).toEqual({ state: "refused" });
    expect(await update(WORK_FEEDBACK_LINKS.creative, { project: "p1", outline })).toEqual({ state: "updated", added: 1, gone: 0 });
    expect(asked).toHaveLength(2);
  });

  it("the screen in the session (1.4): a Creative that serves `screen` takes an update with the app's parts in page order", async () => {
    const asked: WorkOutlineUpdate[] = [];
    const w = world([app("dev.mini.builder"), app("dev.mini.creative", WORK_FEEDBACK_LINKS.creative)]);
    const creative = w.add(providerFrame("f-cr", "dev.mini.creative", "creative", () => SESSION, () => true, (u) => { asked.push(u); return { added: 1, gone: 0 }; }, () => "nq1", true));
    w.b.hello(creative, { type: "link.hello", link: WORK_FEEDBACK_LINKS.creative, role: "provider", version: "1.4.0", features: ["answered", "update", "ask", "screen"] });
    const builder = w.consumer("f-bd", "dev.mini.builder");
    w.b.hello(builder, { type: "link.hello", link: WORK_FEEDBACK_LINKS.creative, role: "consumer", range: "^1.0.0", features: [] });
    await tick();
    expect(lastStatus(builder, WORK_FEEDBACK_LINKS.creative)).toMatchObject({ state: "up", peer: { appId: "dev.mini.creative", features: ["answered", "update", "ask", "screen"] } });
    const update = async (args: unknown) => {
      await w.b.call(builder.frameId, { type: "link.call", id: `u${builder.posted.length}`, link: WORK_FEEDBACK_LINKS.creative, name: "update", args });
      for (let i = 0; i < 5; i++) await tick();
      const r = result(builder) as { ok?: boolean; output?: unknown } | undefined;
      return r?.ok ? parseWorkFeedbackUpdated(r.output) : { state: "absent" };
    };
    const outline = { title: "Launch tracker", groups: [{ title: "Buttons", items: ["Sign up", "Export"] }] };
    const screen = [{ k: "heading", t: "Launches" }, { k: "field", t: "Email" }, { k: "button", t: "Sign up" }];
    expect(await update({ project: "p1", outline, screen })).toEqual({ state: "updated", added: 1, gone: 0 });
    expect(await update({ project: "p1", outline })).toEqual({ state: "updated", added: 1, gone: 0 });
    expect(asked).toEqual([{ project: "p1", outline, screen }, { project: "p1", outline }]);
    // Words only: a part that carries a person, or an unknown kind, refuses the whole call.
    expect(await update({ project: "p1", outline, screen: [{ k: "button", t: "Go", by: "Asha" }] })).toEqual({ state: "refused" });
    expect(await update({ project: "p1", outline, screen: [{ k: "image", t: "Logo" }] })).toEqual({ state: "refused" });
    expect(asked).toHaveLength(2);
  });

  it("keeping the session in step: one Update reaches Canvas and Creative, each on its own link, with the same args and answer", async () => {
    const asked: [string, WorkOutlineUpdate][] = [];
    const w = world([app("dev.mini.builder"), app("dev.mini.canvas", WORK_FEEDBACK_LINKS.canvas), app("dev.mini.creative", WORK_FEEDBACK_LINKS.creative)]);
    const canvas = w.add(providerFrame("f-cv", "dev.mini.canvas", "canvas", () => BOARD, () => true, (u) => { asked.push(["canvas", u]); return { added: 2, gone: 1 }; }));
    const creative = w.add(providerFrame("f-cr", "dev.mini.creative", "creative", () => SESSION, () => true, (u) => { asked.push(["creative", u]); return u.project === "p1" ? { added: 1, gone: 1 } : null; }));
    w.b.hello(canvas, { type: "link.hello", link: WORK_FEEDBACK_LINKS.canvas, role: "provider", version: "1.2.0", features: ["answered", "update"] });
    w.b.hello(creative, { type: "link.hello", link: WORK_FEEDBACK_LINKS.creative, role: "provider", version: "1.2.0", features: ["answered", "update"] });
    const builder = w.consumer("f-bd", "dev.mini.builder");
    for (const link of [WORK_FEEDBACK_LINKS.canvas, WORK_FEEDBACK_LINKS.creative]) w.b.hello(builder, { type: "link.hello", link, role: "consumer", range: "^1.0.0", features: [] });
    await tick();
    expect(lastStatus(builder, WORK_FEEDBACK_LINKS.creative)).toMatchObject({ state: "up", peer: { appId: "dev.mini.creative", features: ["answered", "update"] } });
    const update = async (link: string, args: unknown) => {
      await w.b.call(builder.frameId, { type: "link.call", id: `u${builder.posted.length}`, link, name: "update", args });
      for (let i = 0; i < 5; i++) await tick();
      const r = result(builder) as { ok?: boolean; output?: unknown } | undefined;
      return r?.ok ? parseWorkFeedbackUpdated(r.output) : { state: "absent" };
    };
    const outline = { title: "Launch tracker", groups: [{ title: "Buttons", items: ["Sign up", "Export"] }] };
    expect(await update(WORK_FEEDBACK_LINKS.canvas, { project: "p1", outline })).toEqual({ state: "updated", added: 2, gone: 1 });
    expect(await update(WORK_FEEDBACK_LINKS.creative, { project: "p1", outline })).toEqual({ state: "updated", added: 1, gone: 1 });
    expect(asked).toEqual([["canvas", { project: "p1", outline }], ["creative", { project: "p1", outline }]]);
    // No session from that app here, or more than the outline: not done.
    expect(await update(WORK_FEEDBACK_LINKS.creative, { project: "p2", outline })).toEqual({ state: "refused" });
    expect(await update(WORK_FEEDBACK_LINKS.creative, { project: "p1", outline, people: ["Asha"] })).toEqual({ state: "refused" });
    expect(asked).toHaveLength(3);
  });

  it("ask the session: Builder puts one question to Creative, only one that says it takes questions, and the answers come back tied to it", async () => {
    const asked: WorkQuestion[] = [];
    const answered = { ...SESSION, notes: [...SESSION.notes, { id: "n3", text: "Sign-up first", at: 7, answers: "nq1" }] };
    const w = world([app("dev.mini.builder"), app("dev.mini.creative", WORK_FEEDBACK_LINKS.creative)]);
    const creative = w.add(providerFrame("f-cr", "dev.mini.creative", "creative", () => answered, () => true, () => ({ added: 0, gone: 0 }),
      (q) => { asked.push(q); return q.project === "p1" ? "nq1" : null; }));
    w.b.hello(creative, { type: "link.hello", link: WORK_FEEDBACK_LINKS.creative, role: "provider", version: "1.3.0", features: ["answered", "update", "ask"] });
    const builder = w.consumer("f-bd", "dev.mini.builder");
    w.b.hello(builder, { type: "link.hello", link: WORK_FEEDBACK_LINKS.creative, role: "consumer", range: "^1.0.0", features: [] });
    await tick();
    expect(lastStatus(builder, WORK_FEEDBACK_LINKS.creative)).toMatchObject({ state: "up", peer: { appId: "dev.mini.creative", version: WORK_FEEDBACK_VERSION, features: ["answered", "update", "ask"] } });
    const put = async (args: unknown) => {
      await w.b.call(builder.frameId, { type: "link.call", id: `q${builder.posted.length}`, link: WORK_FEEDBACK_LINKS.creative, name: "ask", args });
      for (let i = 0; i < 5; i++) await tick();
      const r = result(builder) as { ok?: boolean; output?: unknown } | undefined;
      return r?.ok ? parseWorkFeedbackAsked(r.output) : { state: "absent" };
    };
    const q = "Should sign-up come before the tour?";
    expect(await put({ project: "p1", question: q })).toEqual({ state: "asked", id: "nq1" });
    expect(asked).toEqual([{ project: "p1", question: q }]);
    // No session from that app, two lines, too long, or more than the question: not asked.
    expect(await put({ project: "p2", question: q })).toEqual({ state: "refused" });
    expect(await put({ project: "p1", question: "Two\nlines" })).toEqual({ state: "refused" });
    expect(await put({ project: "p1", question: "x".repeat(141) })).toEqual({ state: "refused" });
    expect(await put({ project: "p1", question: q, by: "Asha" })).toEqual({ state: "refused" });
    expect(asked).toHaveLength(2);
    const back = await ask(w, builder, WORK_FEEDBACK_LINKS.creative, "p1");
    expect(back?.notes.find((n) => n.text === "Sign-up first")?.answers).toBe("nq1");
    // An older Creative (1.2, no `ask`) says so, and answers the unknown call with nothing.
    const w2 = world([app("dev.mini.builder"), app("dev.mini.creative", WORK_FEEDBACK_LINKS.creative)]);
    const old = w2.add(providerFrame("f-cr", "dev.mini.creative", "creative", () => SESSION, () => true, () => ({ added: 0, gone: 0 })));
    w2.b.hello(old, { type: "link.hello", link: WORK_FEEDBACK_LINKS.creative, role: "provider", version: "1.2.0", features: ["answered", "update"] });
    const b2 = w2.consumer("f-bd", "dev.mini.builder");
    w2.b.hello(b2, { type: "link.hello", link: WORK_FEEDBACK_LINKS.creative, role: "consumer", range: "^1.0.0", features: [] });
    await tick();
    expect(lastStatus(b2, WORK_FEEDBACK_LINKS.creative)).toMatchObject({ state: "up", peer: { features: ["answered", "update"] } });
    await w2.b.call(b2.frameId, { type: "link.call", id: "q0", link: WORK_FEEDBACK_LINKS.creative, name: "ask", args: { project: "p1", question: q } });
    for (let i = 0; i < 5; i++) await tick();
    const r = result(b2) as { ok?: boolean; output?: unknown } | undefined;
    expect(r?.ok ? r.output : null).toBeNull();
  });

  it("ask the board and the session: a 1.3 Canvas and a 1.3 Creative each take the question on their own link; the board's answers come back tied to it, with no names", async () => {
    const asked: [string, WorkQuestion][] = [];
    const board = { ...BOARD, notes: [...BOARD.notes, { id: "n8", text: "Tour first", at: 8, answers: "n0123456789abcdef" }] };
    const w = world([app("dev.mini.builder"), app("dev.mini.canvas", WORK_FEEDBACK_LINKS.canvas), app("dev.mini.creative", WORK_FEEDBACK_LINKS.creative)]);
    const canvas = w.add(providerFrame("f-cv", "dev.mini.canvas", "canvas", () => board, () => true, () => ({ added: 0, gone: 0 }),
      (q) => { asked.push(["canvas", q]); return q.project === "p1" ? "n0123456789abcdef" : null; }));
    const creative = w.add(providerFrame("f-cr", "dev.mini.creative", "creative", () => SESSION, () => true, () => ({ added: 0, gone: 0 }),
      (q) => { asked.push(["creative", q]); return q.project === "p1" ? "nq1" : null; }));
    for (const [f, link] of [[canvas, WORK_FEEDBACK_LINKS.canvas], [creative, WORK_FEEDBACK_LINKS.creative]] as const) {
      w.b.hello(f, { type: "link.hello", link, role: "provider", version: "1.3.0", features: ["answered", "update", "ask"] });
    }
    const builder = w.consumer("f-bd", "dev.mini.builder");
    for (const link of [WORK_FEEDBACK_LINKS.canvas, WORK_FEEDBACK_LINKS.creative]) w.b.hello(builder, { type: "link.hello", link, role: "consumer", range: "^1.0.0", features: [] });
    await tick();
    for (const link of [WORK_FEEDBACK_LINKS.canvas, WORK_FEEDBACK_LINKS.creative]) {
      expect(lastStatus(builder, link)).toMatchObject({ state: "up", peer: { version: WORK_FEEDBACK_VERSION, features: ["answered", "update", "ask"] } });
    }
    const put = async (link: string, args: unknown) => {
      await w.b.call(builder.frameId, { type: "link.call", id: `q${builder.posted.length}`, link, name: "ask", args });
      for (let i = 0; i < 5; i++) await tick();
      const r = result(builder) as { ok?: boolean; output?: unknown } | undefined;
      return r?.ok ? parseWorkFeedbackAsked(r.output) : { state: "absent" };
    };
    const q = "Should sign-up come before the tour?";
    expect(await put(WORK_FEEDBACK_LINKS.canvas, { project: "p1", question: q })).toEqual({ state: "asked", id: "n0123456789abcdef" });
    expect(await put(WORK_FEEDBACK_LINKS.creative, { project: "p1", question: q })).toEqual({ state: "asked", id: "nq1" });
    expect(asked).toEqual([["canvas", { project: "p1", question: q }], ["creative", { project: "p1", question: q }]]);
    // No board from that app, or more than the question (a name): not asked.
    expect(await put(WORK_FEEDBACK_LINKS.canvas, { project: "p2", question: q })).toEqual({ state: "refused" });
    expect(await put(WORK_FEEDBACK_LINKS.canvas, { project: "p1", question: q, by: "Asha" })).toEqual({ state: "refused" });
    expect(asked).toHaveLength(3);
    const back = await ask(w, builder, WORK_FEEDBACK_LINKS.canvas, "p1");
    expect(back?.notes.find((n) => n.text === "Tour first")).toEqual({ id: "n8", text: "Tour first", at: 8, answers: "n0123456789abcdef" });
    expect(JSON.stringify(back)).not.toContain("Asha");
  });

  it("the sketch knows its app (1.5): `made` reaches a Canvas that serves it with the app's words only", async () => {
    const kept: WorkMade[] = [];
    let opts: ProvideOptions | undefined;
    serveWorkFeedback({ provide: (_id, o) => { opts = o; return { publish() {}, signal() {}, close() {} }; } }, "canvas", { notes: () => null, made: (m) => { kept.push(m); return m.frame === "f:1"; } }, { freshMs: 0 });
    const w = world([app("dev.mini.builder"), app("dev.mini.canvas", WORK_FEEDBACK_LINKS.canvas)]);
    const canvas = w.add({
      frameId: "f-cv", appId: "dev.mini.canvas", posted: [] as Record<string, unknown>[], post(m: Record<string, unknown>) { this.posted.push(m); },
      command: async (name: string, args: unknown) => {
        const a = args as { name?: string; args?: unknown; from?: { appId: string } };
        if (name === "link.open") return { output: { accept: true, version: opts?.version, features: opts?.features ?? [] } };
        if (name === "link.call") return { output: (await opts?.onCall?.(String(a.name), a.args, a.from ?? { appId: "" })) ?? null };
        return { output: null };
      },
    });
    expect(opts?.features).toEqual(["made"]);
    w.b.hello(canvas, { type: "link.hello", link: WORK_FEEDBACK_LINKS.canvas, role: "provider", version: "1.5.0", features: ["made"] });
    const builder = w.consumer("f-bd", "dev.mini.builder");
    w.b.hello(builder, { type: "link.hello", link: WORK_FEEDBACK_LINKS.canvas, role: "consumer", range: "^1.0.0", features: [] });
    await tick();
    expect(lastStatus(builder, WORK_FEEDBACK_LINKS.canvas)).toMatchObject({ state: "up", peer: { features: ["made"] } });
    const made = async (args: unknown) => {
      await w.b.call(builder.frameId, { type: "link.call", id: `m${builder.posted.length}`, link: WORK_FEEDBACK_LINKS.canvas, name: "made", args });
      for (let i = 0; i < 5; i++) await tick();
      const r = result(builder) as { ok?: boolean; output?: unknown } | undefined;
      return r?.ok ? parseWorkFeedbackMadeAnswer(r.output) : "absent";
    };
    expect(await made({ frame: "f:1", project: "p1", name: "Tally" })).toBe("made");
    expect(await made({ frame: "f:2", board: "copy-1", project: "p1", name: "Tally" })).toBe("refused");
    // Anything besides the frame, board, project and the app's name is refused unread.
    expect(await made({ frame: "f:1", project: "p1", name: "Tally", by: "Asha" })).toBe("refused");
    expect(kept).toEqual([{ frame: "f:1", project: "p1", name: "Tally" }, { frame: "f:2", board: "copy-1", project: "p1", name: "Tally" }]);
    expect(JSON.stringify(kept)).not.toContain("Asha");
  });

  it("the review follows the sketch into the app (1.5): Creative's `made` reaches a Creative that serves it, beside a Canvas that serves its own", async () => {
    const followed: WorkReviewMade[] = [];
    const kept: WorkMade[] = [];
    const serve = (which: "canvas" | "creative") => {
      let opts: ProvideOptions | undefined;
      const handlers = which === "creative"
        ? { notes: () => null, reviewMade: (m: WorkReviewMade) => { followed.push(m); return m.sketchKey === "a1b2c3d4e5f6g7h8"; } }
        : { notes: () => null, made: (m: WorkMade) => { kept.push(m); return true; } };
      serveWorkFeedback({ provide: (_id, o) => { opts = o; return { publish() {}, signal() {}, close() {} }; } }, which, handlers, { freshMs: 0 });
      return {
        frameId: `f-${which}`, appId: `dev.mini.${which}`, posted: [] as Record<string, unknown>[], post(m: Record<string, unknown>) { this.posted.push(m); },
        opts: () => opts,
        command: async (name: string, args: unknown) => {
          const a = args as { name?: string; args?: unknown; from?: { appId: string } };
          if (name === "link.open") return { output: { accept: true, version: opts?.version, features: opts?.features ?? [] } };
          if (name === "link.call") return { output: (await opts?.onCall?.(String(a.name), a.args, a.from ?? { appId: "" })) ?? null };
          return { output: null };
        },
      };
    };
    const w = world([app("dev.mini.builder"), app("dev.mini.creative", WORK_FEEDBACK_LINKS.creative), app("dev.mini.canvas", WORK_FEEDBACK_LINKS.canvas)]);
    const creative = w.add(serve("creative"));
    const canvas = w.add(serve("canvas"));
    expect(creative.opts()?.features).toEqual(["made"]);
    w.b.hello(creative, { type: "link.hello", link: WORK_FEEDBACK_LINKS.creative, role: "provider", version: "1.5.0", features: ["made"] });
    w.b.hello(canvas, { type: "link.hello", link: WORK_FEEDBACK_LINKS.canvas, role: "provider", version: "1.5.0", features: ["made"] });
    const builder = w.consumer("f-bd", "dev.mini.builder");
    for (const link of [WORK_FEEDBACK_LINKS.canvas, WORK_FEEDBACK_LINKS.creative]) w.b.hello(builder, { type: "link.hello", link, role: "consumer", range: "^1.0.0", features: [] });
    await tick();
    expect(lastStatus(builder, WORK_FEEDBACK_LINKS.creative)).toMatchObject({ state: "up", peer: { features: ["made"] } });
    const made = async (link: string, args: unknown) => {
      await w.b.call(builder.frameId, { type: "link.call", id: `m${builder.posted.length}`, link, name: "made", args });
      for (let i = 0; i < 5; i++) await tick();
      const r = result(builder) as { ok?: boolean; output?: unknown } | undefined;
      return r?.ok ? parseWorkFeedbackMadeAnswer(r.output) : "absent";
    };
    const SCREEN = [{ k: "heading", t: "Tally" }, { k: "button", t: "Add" }];
    expect(await made(WORK_FEEDBACK_LINKS.creative, { sketchKey: "a1b2c3d4e5f6g7h8", project: "p1", name: "Tally", screen: SCREEN })).toBe("made");
    expect(await made(WORK_FEEDBACK_LINKS.creative, { sketchKey: "zzzzzzzzzzzzzzzz", project: "p1", name: "Tally" })).toBe("refused");
    // Anything besides the key, the project, the app's name and its screen is refused unread; Canvas's args are not Creative's.
    expect(await made(WORK_FEEDBACK_LINKS.creative, { sketchKey: "a1b2c3d4e5f6g7h8", project: "p1", name: "Tally", by: "Asha" })).toBe("refused");
    expect(await made(WORK_FEEDBACK_LINKS.creative, { frame: "f:1", project: "p1", name: "Tally" })).toBe("refused");
    expect(await made(WORK_FEEDBACK_LINKS.canvas, { frame: "f:1", project: "p1", name: "Tally" })).toBe("made");
    expect(followed).toEqual([
      { sketchKey: "a1b2c3d4e5f6g7h8", project: "p1", name: "Tally", screen: SCREEN }, { sketchKey: "zzzzzzzzzzzzzzzz", project: "p1", name: "Tally" },
    ]);
    expect(kept).toEqual([{ frame: "f:1", project: "p1", name: "Tally" }]);
    expect(JSON.stringify(followed)).not.toContain("Asha");
  });
});
