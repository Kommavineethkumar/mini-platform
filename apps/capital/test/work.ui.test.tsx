// @vitest-environment happy-dom
// An hour worked on from start to close-out, over the real workers of Capital and Focus and a store in memory for each.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ store: new Map<string, unknown>(), focus: new Map<string, unknown>(), here: true, fail: "", view: undefined as { params: object } | undefined, call: (async () => {}) as (name: string, input: object) => Promise<unknown> }));
vi.mock("@mini/sdk", async (orig) => {
  const { default: capital } = await import("../src/worker"), { default: focus } = await import("../../focus/src/worker");
  const ctxOf = (store: Map<string, unknown>) => ({
    actor: { kind: "user" }, context: { workspace: "local:one" }, settings: {}, log() {}, invoke: (name: string, input: object) => name.startsWith("focus.") ? call(name, input) : Promise.resolve({}),
    async cap(cap: string, op: string, args: { key: string; value?: unknown; prefix?: string; expected?: { value?: unknown }; replacement?: { value?: unknown } }) {
      if (cap === "actions.invoke") return { actions: Object.keys(focus).map(id => ({ id })) };
      if (cap !== "storage.kv") return {};
      switch (op.replace(/Guarded$/, "")) {
        case "get": return { value: structuredClone(store.get(args.key) ?? null) };
        case "set": store.set(args.key, structuredClone(args.value)); return {};
        case "delete": store.delete(args.key); return {};
        case "getPrefix": return { entries: [...store].filter(([k]) => k.startsWith(args.prefix ?? "")).map(([key, value]) => ({ key, value: structuredClone(value) })) };
        case "compareExchange": { const same = JSON.stringify(store.get(args.key)) === JSON.stringify(args.expected?.value); if (same) store.set(args.key, structuredClone(args.replacement?.value)); return { swapped: same }; }
        default: throw new Error(op);
      }
    },
  });
  const apps = { capital: [capital, ctxOf(mocks.store)], focus: [focus, ctxOf(mocks.focus)] } as unknown as Record<string, [Record<string, (input: object, ctx: unknown) => Promise<unknown>>, unknown]>;
  const call = async (name: string, input: object) => { if (mocks.fail && name.includes(mocks.fail)) throw new Error("The storage is full."); const app = apps[name.split(".")[0] ?? ""]; if (!app) throw new Error("not here"); return app[0][name]?.(structuredClone(input ?? {}), app[1]); };
  mocks.call = call;
  return { ...(await orig<typeof import("@mini/sdk")>()), mini: {
    context: { workspace: "local:one" }, settings: {}, get view() { return mocks.view; }, on: () => () => {}, ui: { setTitle() {} }, activeInterval: () => () => {}, call,
    cap: async () => ({ actions: mocks.here ? Object.keys(focus).map(id => ({ id })) : [] }),
    intents: { send: async ({ data }: { data: object }) => { if (!mocks.here) return { ok: false, status: "none" }; try { return { ok: true, status: "ok", output: await call("focus.session.start.v1", data) }; } catch { return { ok: false, status: "error" }; } } },
  } };
});
import { App } from "../src/App";

const { store, focus } = mocks, host = document.body.appendChild(document.createElement("div"));
const plain = (t: string | null | undefined) => (t ?? "").replace(/[\u00a0\u2009\u202f]/g, " ");
const settle = (ms = 40) => act(async () => { await new Promise(r => setTimeout(r, ms)); });
const named = (text: string) => [...document.querySelectorAll<HTMLElement>("button, [role=menuitem], input[type=checkbox]")].find(b => plain(b.getAttribute("aria-label") ?? b.textContent).startsWith(text));
const press = async (text: string) => { const b = named(text); if (!b) throw new Error(`Missing ${text}`); await act(async () => { b.focus(); b.click(); }); await settle(); };
const box = (id: string) => { const el = document.getElementById(id); if (!(el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement)) throw new Error(`No ${id}`); return el; };
const type = async (id: string, value: string) => { await act(async () => { const el = box(id); el.value = value; el.dispatchEvent(new Event("input", { bubbles: true })); }); };
const enter = async (id: string) => { await act(async () => { box(id).form?.requestSubmit(); }); await settle(); };
const key = async (k: string, over: object = {}) => { await act(async () => { (document.activeElement ?? document.body).dispatchEvent(new KeyboardEvent("keydown", { key: k, bubbles: true, cancelable: true, ...over })); }); await settle(); };
const said = () => plain(document.body.textContent);
const hours = () => [...store].filter(([k]) => k.startsWith("capital.hours.")).map(([, v]) => v as Record<string, unknown>);
const session = () => focus.get("focus.session") as { status: string; linkedHourId?: string; durationMin: number; startedAt: string; endsAt: string } | undefined;
const today = () => { const d = new Date(), p = (n: number) => String(n).padStart(2, "0"); return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`; };
const keep = (id: string, over: object = {}) => store.set(`capital.hours.${id}`, { id, intention: id, date: today(), startTime: "00:00", category: "Learning", workMode: "human", status: "planned", updatedAt: "2026-12-01T08:00:00.000Z", ...over });
/** The block as it would be `min` minutes later. */
const later = (min: number) => { const s = session(); if (!s) throw new Error("no block"); const back = (t: string) => new Date(Date.parse(t) - min * 60_000).toISOString(); focus.set("focus.session", { ...s, startedAt: back(s.startedAt), endsAt: back(s.endsAt) }); };
const open = async () => { await act(async () => render(<App />, host)); await settle(); };
const leave = () => act(async () => render(null, host));
beforeEach(() => { store.clear(); focus.clear(); mocks.here = true; mocks.fail = ""; mocks.view = undefined; });
afterEach(async () => { await leave(); vi.restoreAllMocks(); });

it("starts with nothing planned, keeps steps, notes and a stray thought, and closes out from them", async () => {
  keep("old", { status: "completed" });
  await open();
  await type("intention", "Write the page"); await press("Start now");
  expect(session()).toMatchObject({ status: "active", linkedHourId: hours().find(h => h.intention === "Write the page")?.id });
  expect(said()).toContain("Working on it now");
  await key("s"); expect(document.activeElement?.id).toBe("wk-step");
  await type("wk-step", "Outline"); await enter("wk-step"); await type("wk-step", "Pictures"); await enter("wk-step");
  await press("Outline");
  await type("wk-notes", "Shorter is better");
  await type("wk-thought", "Ask Priya"); await enter("wk-thought");
  expect([...store].filter(([k]) => k.startsWith("capital.backlog.")).map(([, v]) => (v as { title: string }).title)).toEqual(["Ask Priya"]);
  later(25);
  await press("Back to Today"); await press("Open Write the page"); await settle();
  // Notes that were not kept yet are kept before the close-out reads them.
  await type("wk-notes", "Shorter is better. Two pages.");
  await press("Finish"); await settle(60);
  expect(session()?.status).toBe("completed");
  const form = document.querySelector<HTMLFormElement>(".close-form"), value = (sel: string) => form?.querySelector<HTMLInputElement>(sel)?.value;
  expect([value("#close-activity"), value("input[max='1440']"), value("textarea")]).toEqual(["Write the page", "25", "Shorter is better. Two pages."]);
  expect(plain(form?.textContent)).toContain("Done: Outline");
  await act(async () => { form?.requestSubmit(); }); await settle();
  expect(hours().find(h => h.intention === "Write the page")).toMatchObject({ status: "completed", spentMinutes: 25, output: "Outline", followUp: "Pictures", notes: "Shorter is better. Two pages.", steps: [{ text: "Outline", done: true }, { text: "Pictures", done: false }] });
  await press("History");
  expect(said()).toContain("Time spent: 25 min");
});

it("marks the hour being worked on in the day and in Plan the week", async () => {
  keep("Write"); keep("Call", { startTime: "22:00" });
  await open(); await press("Start Write"); await press("Back to Today");
  const row = () => [...host.querySelectorAll("article")].filter(a => plain(a.textContent).includes("Working on it now")).map(a => a.getAttribute("data-row"));
  expect(row()).toEqual(["Write"]);
  await key("b", { code: "KeyB", altKey: true });
  expect([...host.querySelectorAll(".pw-hour.is-now")].map(b => b.getAttribute("title")?.split(",")[0])).toEqual(["Write"]);
  expect(host.querySelector(".pw-hour.is-now")?.getAttribute("title")).toContain("You are working on it now");
});

it("is still there after Capital was closed, is paused and given time with the keyboard, and ends once", async () => {
  keep("Draft"); await open(); await press("Start Draft");
  await leave(); await open();
  expect(said()).toContain("Working on");
  await key("w", { code: "KeyW", altKey: true });
  expect(document.querySelector("#wk-name")?.textContent).toBe("Draft");
  await key("+"); expect(session()?.durationMin).toBe(65);
  await key("p"); expect(session()?.status).toBe("paused"); expect(said()).toContain("Paused");
  await key("p"); expect(session()?.status).toBe("active");
  // It ran out while Mini was closed: Today says so, and leads to the close-out.
  await leave(); later(70); await open();
  expect(said()).toContain("Time is up");
  await press("Close out Draft now");
  expect(document.querySelector<HTMLInputElement>(".close-form input[max='1440']")?.value).toBe("65");
});

it("asks before it ends a block that is on for something else, and only one runs", async () => {
  keep("Draft"); keep("Call", { startTime: "00:30" }); await open(); await press("Start Draft"); await press("Back to Today");
  await press("Start Call");
  expect(session()?.linkedHourId).toBe("Draft");
  expect(said()).toContain("Focus is on “Draft”");
  await press("Finish that and start this");
  expect(session()).toMatchObject({ linkedHourId: "Call", status: "active" });
  // Closed from a list while its time runs, the time ends too.
  await press("Back to Today"); await press("More for Call"); await press("Happened as planned"); await settle();
  expect(session()?.status).toBe("completed");
});

it("works without Focus, and keeps words that could not be saved", async () => {
  // The list of what is here is kept for some seconds.
  const real = Date.now; vi.spyOn(Date, "now").mockImplementation(() => real() + 60_000);
  mocks.here = false; keep("Draft"); await open(); await press("Start Draft");
  expect(said()).toContain("Focus keeps the time, and it is not here.");
  mocks.fail = "hour.update";
  await type("wk-step", "Outline"); await enter("wk-step");
  expect(said()).toContain("This could not be saved.");
  mocks.fail = ""; await press("Try again");
  expect(hours()[0]).toMatchObject({ steps: [{ text: "Outline", done: false }] });
  await press("Close out");
  expect(document.querySelector(".close-form")).not.toBeNull();
});

it("closed from a widget, its time in Focus ends with it, and the tick can be taken back", async () => {
  keep("Draft"); await open(); await press("Start Draft"); await leave(); later(25);
  const card = await mocks.call("capital.widget.next.v1", {}) as { value: number; items: { id: string; action: { id: string; input: object; undo: { id: string; input: object } } }[] }, act = card.items[0]?.action;
  expect([card.value, card.items[0]?.id]).toEqual([35, "Draft"]);
  if (!act) throw new Error("no button");
  await mocks.call(act.id, act.input);
  expect(session()?.status).toBe("completed");
  expect(hours()[0]).toMatchObject({ status: "completed", spentMinutes: 25 });
  await mocks.call(act.undo.id, act.undo.input);
  expect(hours()[0]).toMatchObject({ status: "planned" });
  expect(hours()[0]).not.toHaveProperty("spentMinutes");
});

it("a link to a usual day opens it, ready to go on its day, and one that is gone opens the list", async () => {
  store.set("capital.usualdays.u1", { id: "u1", name: "Workday", place: 1, hours: [{ id: "h1", startTime: "09:00", intention: "Support", category: "Learning", workMode: "human", expectedOutput: "" }], updatedAt: "2026-12-01T08:00:00.000Z" });
  mocks.view = { params: { usualDay: "u1" } }; await open(); await settle();
  expect(said()).toContain("Use “Workday”");
  await leave(); mocks.view = { params: { usualDay: "gone" } }; await open(); await settle();
  expect(document.querySelector(".ud h2")?.textContent).toBe("Usual days");
});

it("keeps the notes taken while working, though a close-out was begun before them", async () => {
  keep("Draft"); await open();
  await press("Close out Draft");
  await type("close-activity", "Drafted two pages");
  await key("Escape");
  await press("Start Draft"); await type("wk-notes", "Ask Priya for the numbers"); await press("Finish"); await settle(60);
  expect(box("close-activity").value).toBe("Drafted two pages");
  expect(document.querySelector<HTMLTextAreaElement>(".close-form textarea")?.value).toBe("Ask Priya for the numbers");
  await act(async () => { document.querySelector<HTMLFormElement>(".close-form")?.requestSubmit(); }); await settle();
  expect(hours()[0]).toMatchObject({ status: "completed", actualActivity: "Drafted two pages", notes: "Ask Priya for the numbers" });
});

it("a close-out leaves alone the notes written elsewhere while its form was open", async () => {
  keep("Draft"); await open(); await press("Close out Draft");
  await mocks.call("capital.hour.update.v1", { id: "Draft", notes: "From the other window" });
  await act(async () => { document.querySelector<HTMLFormElement>(".close-form")?.requestSubmit(); }); await settle();
  expect(hours()[0]).toMatchObject({ status: "completed", notes: "From the other window" });
});
