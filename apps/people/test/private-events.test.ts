// @vitest-environment happy-dom
// The person's private events with someone, on that person's page. The three limits they were promised: read only while the page is
// open, no copy kept, and no AI sees them.
import { readdirSync, readFileSync } from "node:fs";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { asked, invoke, mini, reset, show, state } from "./togetherHost";
import { ASHA, event, NOW, person, schedule } from "./togetherPeople";
vi.mock("@mini/sdk", async () => ({ mini: (await import("./togetherHost")).mini }));
import { forgetTogether, loadTogether } from "../src/together-client";
import { TogetherSection } from "../src/ui/TogetherSection";
import worker from "../src/worker";
import { contact, fakeHost } from "./fake-ctx";

const OWN = "schedule.with.person.v1", EVENTS = "schedule.events.list.v1";
const lunch = event("own1", "2026-06-11T12:00", { title: "Surprise lunch", people: ["Asha Rao"], private: true });
const busy = { title: "A private event", start: "2026-06-11T12:00", end: "2026-06-11T12:45", day: "2026-06-11", busy: true };
let root: HTMLDivElement;
const settle = () => act(async () => { for (let i = 0; i < 60; i++) await Promise.resolve(); });
const mount = async (c = ASHA) => { await act(async () => { render(h(TogetherSection, { contact: c }), root); }); await settle(); };

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"], now: NOW }); reset(); forgetTogether(); localStorage.clear(); sessionStorage.clear();
  state.answers[OWN] = () => ({ events: [lunch] });
  state.answers[EVENTS] = (i) => (i.from === "2026-06-10" ? schedule(busy) : schedule());
  root = document.createElement("div"); document.body.append(root);
});
afterEach(() => { act(() => render(null, root)); root.remove(); vi.useRealTimers(); });

it("shows them with the rest, and no longer counts the busy blocks they came from", async () => {
  const got = await loadTogether(ASHA);
  expect(got.rows.map((r) => r.title)).toEqual(["Surprise lunch"]);
  expect([got.hidden, got.missing, got.partial]).toEqual([0, [], false]);
  expect(asked(OWN)).toEqual([{ who: ["Asha Rao", "asha@example.com"], from: "2026-03-12", to: "2026-08-09" }]);
});

it("is as before when Schedule gives none: refused, turned off, locked, or a Schedule without it", async () => {
  for (const answer of [() => ({ status: "denied", error: { code: "forbidden", message: "no" } }), () => ({ events: [], off: true }), () => ({ events: [], problem: "Mini is locked." }), undefined]) {
    forgetTogether();
    if (answer) state.answers[OWN] = answer; else delete state.answers[OWN];
    const got = await loadTogether(ASHA);
    expect([got.rows, got.hidden, got.missing]).toEqual([[], 1, []]);
  }
});

describe("read only while that person's page is open", () => {
  it("asks when the page is on screen, about that person alone, and never again once it is closed", async () => {
    show(false);
    await mount();
    expect(asked(OWN)).toEqual([]);
    await act(async () => show(true)); await settle();
    expect(asked(OWN)).toHaveLength(1);
    expect(root.textContent).toContain("Surprise lunch");
    act(() => render(null, root));
    show(false); show(true); await settle();
    expect(asked(OWN)).toHaveLength(1);
    expect(root.textContent).toBe("");
  });

  it("asks nothing for someone who cannot be told from others", async () => {
    await mount(person("Ann"));
    expect(asked(OWN)).toEqual([]);
  });

  it("is named by the page's own reader and by nothing else in People", () => {
    const src = "src", files = readdirSync(src, { recursive: true, encoding: "utf8" }).filter((f) => /\.tsx?$/.test(f));
    expect(files.length).toBeGreaterThan(20);
    expect(files.filter((f) => readFileSync(`${src}/${f}`, "utf8").includes(OWN))).toEqual(["together-client.ts"]);
  });
});

describe("no copy is kept", () => {
  it("asks anew each time the page is opened, where other answers are held for a minute", async () => {
    await mount();
    const others = invoke.mock.calls.length - 1;
    act(() => render(null, root));
    state.answers[OWN] = () => ({ events: [] });
    await mount();
    expect(asked(OWN)).toHaveLength(2);
    expect(invoke.mock.calls.length).toBe(others + 2);
    expect(root.textContent).not.toContain("Surprise lunch");
  });

  it("writes them nowhere: no action but the reads is called, and the browser's storage stays empty", async () => {
    await mount();
    expect(new Set(invoke.mock.calls.map(([a]) => a))).toEqual(new Set([EVENTS, OWN, "notes.search.v1", "teamboard.tasks.list.v1"]));
    expect([localStorage.length, sessionStorage.length]).toEqual([0, 0]);
    expect(mini).not.toHaveProperty("storage");
  });
});

describe("no AI sees them", () => {
  it("the Agent's lookup never asks for them, whatever it asks for, and leaves out one that Schedule gives it", async () => {
    const asked: string[] = [], id = "c_0000000000000001";
    const events = [{ id: "e1", title: "Surprise lunch with Asha Rao", start: "2099-01-01T12:00", end: "2099-01-01T13:00", private: true }, { title: "A private event", start: "2099-01-02T12:00", end: "2099-01-02T13:00", busy: true }];
    const host = fakeHost(worker, { lends: true, others: Object.fromEntries([OWN, EVENTS].map((a) => [a, () => { asked.push(a); return { events }; }])) });
    host.store.set(`p/${id}`, contact(id, "Asha Rao", { emails: [{ value: "asha@example.com" }] }));
    const agent = { actor: { kind: "agent", appId: "dev.mini.agent", runId: "r1" }, task: "r1" } as never;
    for (const fields of [undefined, ["events"], ["meetings", "email"], ["about"], ["keepintouch", "calltimes", "meetings"]]) {
      const out = await Promise.resolve(host.run("people.lookup.v1", { name: "Asha Rao", ...(fields ? { fields } : {}), unattended: false } as never, agent)).catch((e: unknown) => String(e));
      expect(JSON.stringify(out)).not.toMatch(/Surprise|private event|2099/i);
    }
    expect(new Set(asked)).toEqual(new Set([EVENTS]));
  });

  it("People asks for no model", () => {
    const m = JSON.parse(readFileSync("manifest.json", "utf8")) as { capabilities: { id: string }[] };
    expect(m.capabilities.map((c) => c.id)).not.toContain("model");
  });
});
