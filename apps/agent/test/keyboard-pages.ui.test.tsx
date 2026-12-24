// @vitest-environment happy-dom
// The Agent's sheets and pages with the keyboard alone: a button that takes itself or its row away leaves the keyboard on what
// it was about, never on the page.
import { render } from "preact";
import { useState } from "preact/hooks";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Run, Step } from "../src/core/types";
import { AgentsPanel } from "../src/ui/agents/AgentsPanel";
import { forgetPlanChoices } from "../src/ui/agents/planChoice";
import { SaveBar } from "../src/ui/bots/SaveBar";
import { keepFocus } from "../src/ui/keyFocus";
import { SkillsSheet } from "../src/ui/SkillsSheet";
import { Tasks } from "../src/ui/Tasks";
import { UnreadReply } from "../src/ui/UnreadReply";
import { WorkView } from "../src/ui/WorkView";

let root: HTMLElement;
beforeEach(() => { root = document.createElement("div"); document.body.append(root); });
afterEach(async () => { await act(() => render(null, root)); root.remove(); });

const settle = (ms = 20) => act(async () => { await new Promise((r) => setTimeout(r, ms)); });
const must = <T,>(v: T | null | undefined, what = "element"): T => { if (v == null) throw new Error(`missing ${what}`); return v; };
const name = (b: Element | null) => b?.getAttribute("aria-label") ?? b?.textContent?.trim();
const button = (label: string, n = 0) => must([...document.querySelectorAll<HTMLButtonElement>("button")].filter((b) => name(b) === label)[n], label);
const press = async (el: HTMLElement) => { await act(async () => { el.focus(); el.click(); }); await settle(); };
const at = () => document.activeElement as HTMLElement;
/** Chromium lets go of a button that turns itself off; happy-dom keeps it, and will not blur one that is off. */
const dropIfOff = () => { const b = at() as HTMLButtonElement; if (b.disabled) { b.disabled = false; b.blur(); b.disabled = true; } };

it("a button that turns itself off while it works has the keyboard again when it is back, unless the person moved on", async () => {
  root.innerHTML = "<button>Save</button><input>";
  const [b, i] = [must(root.querySelector("button")), must(root.querySelector("input"))];
  const stop = keepFocus(root, () => null);
  const work = async (meanwhile: () => void) => { b.focus(); b.disabled = true; await settle(0); dropIfOff(); expect(at()).toBe(document.body); meanwhile(); await settle(0); b.disabled = false; await settle(0); };
  await work(() => {});
  expect(at()).toBe(b);
  await work(() => i.focus());
  expect(at()).toBe(i);
  stop();
});

describe("Skills", () => {
  const skill = (n: string) => ({ id: `profile:${n}`, name: n, description: `Does ${n}`, source: "profile", state: "on" });
  async function sheet(names: string[], skills: object[] = names.map(skill)) {
    let put: (o: object) => void = () => {};
    const state = { skillsSheet: { open: true, canEdit: true } as Record<string, unknown> };
    const c = {
      state,
      openSkillEdit: (n: string) => { put({ edit: { name: n, origin: "yours", phase: "loading", description: "", steps: "" } }); setTimeout(() => put({ edit: { name: n, origin: "yours", phase: "editing", description: "d", steps: "s" } }), 5); },
      cancelSkillEdit: () => put({ edit: undefined }), askResetSkill: (n: string) => put({ reset: { name: n, phase: "confirm" } }), cancelResetSkill: () => put({ reset: undefined }), cancelSkillAdd: () => put({ add: undefined }),
      addSkillFile: () => put({ add: { phase: "preview", draft: { name: "new", description: "x", body: "y" } } }), closeSkills: vi.fn(), trySkill: vi.fn(),
    };
    const Host = () => { const [s, set] = useState(state); put = (o) => set((x) => { const n = { skillsSheet: { ...x.skillsSheet, ...o } }; Object.assign(state, n); return n; }); return <SkillsSheet c={c as never} s={{ ...s, skills } as never} />; };
    await act(async () => { render(<Host />, root); });
    await settle();
    return { put: (o: object) => act(async () => put(o)) };
  }

  it("Edit goes into the skill's first box, and Cancel goes back to the menu it came from", async () => {
    await sheet(["triage", "summarize"]);
    await press(button("More for /summarize"));
    await press(must([...document.querySelectorAll<HTMLElement>('[role="menuitem"]')].find((b) => b.textContent?.startsWith("Edit"))));
    expect(at().id).toBe("skill-edit-description-summarize");
    await press(button("Cancel"));
    expect(name(at())).toBe("More for /summarize");
  });

  it("Show all goes on to the first skill it brought, and letting a new file go returns to Add a skill", async () => {
    const f = await sheet(Array.from({ length: 10 }, (_, i) => `s${i}`));
    await press(button("Show all 10"));
    expect(name(at())).toBe("Try /s8");
    await f.put({ add: { phase: "preview", draft: { name: "new", description: "x", body: "y" } } });
    await settle();
    await press(button("Cancel"));
    expect(name(at())).toBe("Add a skill");
  });
});

describe("Tasks", () => {
  it("Remove goes to that task's Undo, Undo back to its Remove, and Dismiss on to what is left", async () => {
    let put: () => void = () => {};
    const q = (id: string) => ({ id, conversationId: id, title: `Task ${id}`, at: 1 });
    let queued = [q("a"), q("b")];
    let gone: { id: string; title: string }[] = [];
    const state = () => ({ tasks: { loaded: true, runs: [], queued, days: [], totals: { runs: 0, input: 0, output: 0 }, pausing: [] }, slots: { limit: 1, running: 0, queued: queued.length }, queueRemoved: gone, convs: [], runs: {}, sessions: {}, advice: undefined });
    const c = {
      get state() { return state(); }, mini: { context: {} }, subscribe: (f: () => void) => { put = f; return () => {}; }, watchTasks: () => () => {}, ownsWaiting: () => true, loadTasks: async () => {},
      canRemoveWaiting: (x: { id: string }) => queued.some((y) => y.id === x.id), canUndoRemoveWaiting: () => true, newChat: vi.fn(),
      removeWaiting: async (x: { id: string; title: string }) => { queued = queued.filter((y) => y.id !== x.id); gone = [...gone, x]; put(); return true; },
      undoRemoveWaiting: (id: string) => { gone = gone.filter((y) => y.id !== id); queued = [...queued, q(id)]; put(); },
      forgetRemovedWaiting: (id: string) => { gone = gone.filter((y) => y.id !== id); put(); },
    };
    await act(async () => { render(<Tasks c={c as never} onOpenChat={() => {}} />, root); });
    await press(button("Remove Task a from the queue"));
    expect(name(at())).toBe("Undo removing Task a");
    await press(button("Undo removing Task a"));
    expect(name(at())).toBe("Remove Task a from the queue");
    await press(button("Remove Task a from the queue"));
    await press(button("Dismiss Task a"));
    expect(name(at())).toBe("Remove Task b from the queue");
  });
});

describe("Work", () => {
  it("starting or dismissing scheduled runs goes on to the next one, then to Check", async () => {
    let waiting = ["r1", "r2", "r3"].map((id) => ({ id, botId: "b1", label: `Run ${id}`, scheduledAt: 1 }));
    const drop = async (_b: string, id: string) => { dropIfOff(); await new Promise((r) => setTimeout(r, 1)); waiting = waiting.filter((r) => r.id !== id); return true; };
    const convs = [{ id: "b1", title: "Triage", bot: true }];
    const c = { loadWork: async () => {}, scheduledRuns: async () => waiting, startScheduledRun: drop, dismissScheduledRun: drop, state: { convs } };
    const s = { convs, sessions: {}, runs: {}, work: { loading: false, team: true, bots: [{ id: "b1", title: "Triage", registered: true, tasks: [] }] } };
    await act(async () => { render(<WorkView c={c as never} s={s as never} />, root); });
    await settle();
    await press(button("Start", 0));
    expect(name(at())).toBe("Start");
    expect(at().closest("li")?.textContent).toContain("Run r2");
    await press(button("Dismiss", 0));
    expect(at().closest("li")?.textContent).toContain("Run r3");
    await press(button("Dismiss", 0));
    expect(name(at())).toBe("Check scheduled runs");
  });
});

describe("a bot's save bar", () => {
  it("Discard and a saved Save go back to the box that was changed; a failed Save keeps the keyboard", async () => {
    let put: (o: object) => void = () => {};
    const Host = () => {
      const [x, set] = useState({ waiting: true, busy: false });
      put = (o) => set((v) => ({ ...v, ...o }));
      return <div><input id="first" /><input id="changed" /><SaveBar title="Scout" label="Save bot" running={false} {...x} onSave={() => put({ busy: true })} onDiscard={() => put({ waiting: false })} /></div>;
    };
    await act(async () => { render(<Host />, root); });
    const changed = must(document.getElementById("changed"));
    changed.focus();
    await press(button("Discard changes"));
    expect(at()).toBe(changed);
    await act(async () => put({ waiting: true }));
    await press(button("Save bot"));
    dropIfOff();
    await act(async () => put({ busy: false }));
    expect(name(at())).toBe("Save bot");
    await press(button("Save bot"));
    dropIfOff();
    await act(async () => put({ busy: false, waiting: false }));
    expect(at()).toBe(changed);
  });
});

describe("Agents", () => {
  const run = (id: string, o: Partial<Run> = {}): Run => ({ id, conversationId: "chat", title: id, prompt: id, status: "done", startedAt: 1, endedAt: 2, mode: "ask", research: false, maxSteps: 25, steps: [], segments: [], tokens: { inputTokens: 1, outputTokens: 1 }, ...o } as Run);
  const step = (id: string, o: object = {}): Step => ({ id, kind: "tool", title: `Step ${id}`, status: "ok", startedAt: 1, endedAt: 2, action: "files.read.v1", ...o } as unknown as Step);
  async function agents(s1: Partial<Run>, focus: string | undefined, lab: boolean) {
    forgetPlanChoices();
    const lead = run("lead", { status: s1.status ?? "done", steps: [step("d1", { virtual: "delegate", subRunId: "s1", subRole: "planner", input: { task: "Plan" }, ...(s1.status === "running" ? { status: "running", endedAt: undefined } : {}) })] });
    const state = { runs: { lead, s1: run("s1", { conversationId: "c1", parentRunId: "lead", ...s1 }) }, convs: [], conv: { id: "chat" }, sessions: { chat: { running: s1.status === "running", runId: "lead" } }, session: { running: false }, agentFocus: { runId: "lead", id: focus } };
    const c = {
      state, mini: { settings: { labsHelperStory: lab }, context: { workspace: "w" }, activeInterval: () => () => {} }, init: {}, store: { kv: { get: async () => undefined } }, loadRun: async () => undefined,
      set: (p: object) => { Object.assign(state, p); void paint(); }, requestStop: async () => {
        state.runs.s1 = { ...state.runs.s1, status: "stopped", endedAt: 3 } as Run;
        state.runs.lead = { ...lead, status: "stopped", steps: lead.steps.map((x) => ({ ...x, status: "error", endedAt: 3 })) } as Run;
        void paint();
      },
    };
    const paint = () => act(async () => { render(<AgentsPanel c={c as never} s={{ ...state } as never} run={state.runs.lead} />, root); });
    await paint();
    await settle(60);
  }
  const PLAN = "Here it is.\n\n## Move the reports\n\n1. Save the settings\n2. Move them\n3. Post the savings";

  it("Stop hands the keyboard to what its row still has, in the list and in the opened one", async () => {
    await agents({ status: "running", endedAt: undefined }, undefined, false);
    const stop = must([...document.querySelectorAll<HTMLElement>('.ag-agent-acts button')][0], "Stop on the row");
    expect(name(stop)).toMatch(/^Stop /);
    await press(stop);
    expect(at().closest(".ag-agent-row")).toBeTruthy();
    await act(() => render(null, root));
    await agents({ status: "running", endedAt: undefined }, "d1", false);
    await press(button("Stop"));
    expect(name(at())).toMatch(/^See steps of/);
  });

  it("a helper's story: \"+2 more\", Set aside and Show them keep the keyboard on what they brought", async () => {
    const steps = Array.from({ length: 8 }, (_, i) => step(`r${i}`, { title: `Read a file · f${i}.csv`, input: { path: `f${i}.csv` }, output: "x" }));
    await agents({ steps, segments: [...steps.map((x) => ({ type: "step", stepId: x.id })), { type: "text", text: PLAN }] as never }, "d1", true);
    await press(must(document.querySelector<HTMLElement>(".hs-src-more"), "more"));
    expect(at().textContent).toContain("f6.csv");
    await press(button("Set aside"));
    expect(name(at())).toBe("Show them");
    await press(button("Show them"));
    expect(at().closest(".hs-plan-foot")).toBeTruthy();
  });
});

it("Retry reading reply keeps the keyboard when the reply still cannot be read, and hands it to the message box when it can", async () => {
  let run: unknown;
  let there: () => void = () => {};
  const c = { loadRun: async () => { await new Promise((r) => setTimeout(r, 1)); if (run) there(); return run; } };
  const Host = () => { const [ok, set] = useState(false); there = () => set(true); return <div>{ok ? <p>The reply</p> : <UnreadReply c={c as never} id="r1" />}<textarea id="ag-input" /></div>; };
  await act(async () => { render(<Host />, root); });
  await settle();
  await press(button("Retry reading reply"));
  expect(name(at())).toBe("Retry reading reply");
  run = {};
  await press(button("Retry reading reply"));
  expect(at().id).toBe("ag-input");
});
