// @vitest-environment happy-dom
import { render } from "preact";
import { act } from "preact/test-utils";
import { describe, expect, it } from "vitest";
import { Debrief } from "../src/ui/Debrief";
import { createDebriefPlatform } from "../src/platform/debrief-host";
import type { DebriefPlatform } from "../src/session/debrief";

const TEXT = "We finished the export pipeline and it is running on the staging data. Who owns the on-call rota? Priya will write the runbook. The admin password is hunter2hunter2 and the card number is 4111 1111 1111 1111.";
const flush = async () => { for (let i = 0; i < 6; i++) await act(async () => { await Promise.resolve(); }); };

function fake(over: Partial<DebriefPlatform> = {}) {
  const created: Array<{ project: string; title: string; notes: string }> = [];
  let n = 0;
  const p: DebriefPlatform = {
    now: () => 1_000_000, newId: () => `d${++n}`, after: () => () => {},
    canRecord: () => true,
    startRecording: async () => { throw Object.assign(new Error("denied"), { name: "NotAllowedError" }); },
    projects: async () => [{ id: "prj_1", name: "Apollo" }],
    members: async () => [{ id: "u1", name: "Priya Nair" }, { id: "u2", name: "Sam Lee" }],
    createItem: async (project, item) => { created.push({ project, title: item.title, notes: item.notes }); return { id: `t${created.length}` }; },
    ...over,
  };
  return { p, created };
}

async function mount(p: DebriefPlatform) {
  const root = document.createElement("div"); document.body.append(root);
  await act(() => render(<Debrief platform={p} />, root));
  return root;
}
const type = async (el: HTMLTextAreaElement, v: string) => { await act(() => { el.value = v; el.dispatchEvent(new Event("input", { bubbles: true })); }); };
const button = (root: HTMLElement, label: string) => [...root.querySelectorAll("button")].find((b) => b.textContent?.includes(label)) as HTMLButtonElement | undefined;

describe("debrief view", () => {
  it("goes from pasted text to a draft, a preview and a share, and never shows the recording as shared", async () => {
    const { p, created } = fake();
    const root = await mount(p);
    await type(root.querySelector("textarea")!, TEXT);
    await act(() => button(root, "Make a draft")!.click());
    await flush();
    expect(root.textContent).toContain("Proposed tasks");
    expect(root.textContent).toContain("Looks sensitive");

    const project = root.querySelector<HTMLSelectElement>('select[aria-label="Project"]')!;
    await act(() => { project.value = "prj_1"; project.dispatchEvent(new Event("change", { bubbles: true })); });
    await flush();
    await act(() => button(root, "Preview what will be shared")!.click());
    expect(root.textContent).toContain("Exactly what Apollo will receive");
    expect(root.textContent).toContain("The recording is never shared.");
    expect(root.textContent).not.toContain("hunter2");

    await act(() => button(root, "Share")!.click());
    await flush();
    expect(created.length).toBeGreaterThan(1);
    expect(created.every((c) => c.project === "prj_1")).toBe(true);
    expect(JSON.stringify(created)).not.toMatch(/hunter2|4111/);
    expect(root.textContent).toContain("The recording and draft are gone");
    root.remove();
  });

  it("does not preview the previous project while changing projects or apply a late roster", async () => {
    let finishSlow!: (members: { id: string; name: string }[]) => void;
    const slow = new Promise<{ id: string; name: string }[]>((resolve) => { finishSlow = resolve; });
    const { p, created } = fake({
      projects: async () => [{ id: "prj_1", name: "Apollo" }, { id: "prj_2", name: "Boreal" }, { id: "prj_3", name: "Cedar" }],
      members: async (project) => project === "prj_2" ? slow : [{ id: `${project}:priya`, name: "Priya Nair" }],
    });
    const root = await mount(p);
    const select = root.querySelector.bind(root);
    const project = () => must(root.querySelector<HTMLSelectElement>('select[aria-label="Project"]'));
    const choose = (id: string) => act(() => {
      project().value = id;
      project().dispatchEvent(new Event("change", { bubbles: true }));
    });
    try {
      await type(must(root.querySelector("textarea")), TEXT);
      await act(() => must(button(root, "Make a draft")).click());
      await flush();
      await choose("prj_1");
      await flush();
      await choose("prj_2");
      await act(() => must(button(root, "Preview what will be shared")).click());
      expect(select('[aria-label="Preview"]')).toBeNull();
      expect(button(root, "Preview what will be shared")?.disabled).toBe(true);

      await choose("prj_3");
      await flush();
      await act(async () => { finishSlow([{ id: "late", name: "Priya Nair" }]); await slow; });
      expect(project().value).toBe("prj_3");
      expect(created).toHaveLength(0);

      await act(() => must(button(root, "Preview what will be shared")).click());
      expect(root.textContent).toContain("Exactly what Cedar will receive");
      await act(() => must(button(root, "Share")).click());
      await flush();
      expect(created.length).toBeGreaterThan(0);
      expect(new Set(created.map((x) => x.project))).toEqual(new Set(["prj_3"]));
    } finally {
      finishSlow([]);
      await act(() => render(null, root));
      root.remove();
    }
  });

  it("says plainly when the microphone is denied and keeps the paste option", async () => {
    const root = await mount(fake().p);
    await act(() => button(root, "Record a debrief")!.click());
    await flush();
    expect(root.querySelector('.mini-banner [aria-live="assertive"]')?.textContent).toMatch(/microphone/i);
    expect(root.querySelector("textarea")).not.toBeNull();
    root.remove();
  });

  it("shows a Recording banner for the whole capture, and a cancelled draft leaves nothing", async () => {
    let cancelled = 0;
    const { p } = fake({ startRecording: async () => ({ stop: async () => ({ mime: "", durationMs: 1, peak: 0, audio: async () => "" }), cancel: () => { cancelled++; } }) });
    const root = await mount(p);
    await act(() => button(root, "Record a debrief")!.click());
    await flush();
    // Said once, and the clock beside it is not in what is read.
    const said = () => [...root.querySelectorAll('[role="status"], [aria-live]:not([aria-live="off"])')].map((e) => e.textContent).filter(Boolean);
    expect(said()).toEqual(["Recording. Only this view is recording, and only until you stop."]);
    await act(() => button(root, "Cancel")!.click());
    await flush();
    expect(cancelled).toBe(1);
    expect(root.textContent).toContain("Draft discarded");
    expect(root.textContent).not.toContain("Recording");
    expect(said()).toEqual(["Draft discarded. Nothing was kept or shared."]);
    root.remove();
  });
});

describe("debrief draft, calm by default", () => {
  async function draft(over: Partial<DebriefPlatform> = {}) {
    const f = fake(over);
    const root = await mount(f.p);
    await type(must(root.querySelector("textarea")), TEXT);
    await act(() => must(button(root, "Make a draft")).click());
    await flush();
    return { ...f, root };
  }
  const head = (root: HTMLElement) => must(root.querySelector<HTMLButtonElement>(".mini-disc-head"));
  const shown = (el: Element | null | undefined) => !!el && !el.closest("[hidden]");

  it("keeps a flagged line unchecked inside a closed More options", async () => {
    const { root } = await draft();
    expect(head(root).getAttribute("aria-expanded")).toBe("false");
    const flagged = [...root.querySelectorAll<HTMLElement>(".excerpt")].find((l) => l.textContent?.includes("hunter2"));
    expect(must(flagged?.querySelector<HTMLInputElement>('input[type="checkbox"]')).checked).toBe(false);
    expect(shown(flagged)).toBe(false);
    root.remove();
  });

  it("shows a line that will not be shared as unticked, says why, and ticking it brings it back", async () => {
    const { root } = await draft();
    const row = () => must([...root.querySelectorAll<HTMLElement>(".line-row")].find((r) => r.querySelector("textarea")?.value.includes("hunter2")));
    const tick = () => must(row().querySelector<HTMLInputElement>('input[type="checkbox"]'));
    expect(tick().checked).toBe(false);
    expect(row().textContent).toContain("Left out: it looks like a secret");
    await act(() => tick().click());
    expect(tick().checked).toBe(true);
    expect(row().textContent).not.toContain("Left out");
    root.remove();
  });

  it("says so when there is no project to share to, and reads the projects again when the person comes back", async () => {
    let list: { id: string; name: string }[] = [];
    const { root } = await draft({ projects: async () => list });
    expect(root.textContent).toContain("Voice found no team projects in Board");
    list = [{ id: "prj_1", name: "Apollo" }];
    await act(() => { window.dispatchEvent(new Event("focus")); });
    await flush();
    expect(root.textContent).not.toContain("Voice found no team projects in Board");
    expect(must(root.querySelector<HTMLSelectElement>('select[aria-label="Project"]')).disabled).toBe(false);
    root.remove();
  });

  it("reaches the name fix and the transcript switch through More options", async () => {
    const { root } = await draft();
    for (const label of ["Heard as", "Should be"]) expect(shown(root.querySelector(`[aria-label="${label}"]`))).toBe(false);
    await act(() => head(root).click());
    expect(head(root).getAttribute("aria-expanded")).toBe("true");
    for (const label of ["Heard as", "Should be"]) expect(shown(root.querySelector(`[aria-label="${label}"]`))).toBe(true);
    expect(shown(button(root, "Replace everywhere"))).toBe(true);
    expect(shown(root.querySelector('[role="switch"][aria-label="Include the transcript in what is shared"]'))).toBe(true);
    root.remove();
  });

  it("leaves one Share button after a failed share", async () => {
    const { root } = await draft({ createItem: async () => { throw new Error("offline"); } });
    const project = must(root.querySelector<HTMLSelectElement>('select[aria-label="Project"]'));
    await act(() => { project.value = "prj_1"; project.dispatchEvent(new Event("change", { bubbles: true })); });
    await flush();
    await act(() => must(button(root, "Preview what will be shared")).click());
    await act(() => must(button(root, "Share")).click());
    await flush();
    const sharers = [...root.querySelectorAll("button")].filter((b) => /^(Share|Try sharing again)/.test(b.textContent?.trim() ?? ""));
    expect(sharers.map((b) => b.textContent?.trim())).toEqual(["Share"]);
    root.remove();
  });
});

describe("debrief host adapter", () => {
  it("creates tasks only through Teamboard, on the named project, and has no transcriber that sends audio anywhere", async () => {
    const calls: Array<[string, any]> = [];
    const mini = { invoke: async (a: string, i: any) => { calls.push([a, i]); return { status: "ok", output: a.endsWith("list.v1") ? { projects: [{ id: "prj_1", name: "Apollo" }] } : { task: { id: "tsk_1" } } }; } } as any;
    const p = createDebriefPlatform(mini);
    expect(p.transcribeLocally).toBeUndefined();
    expect(await p.projects()).toEqual([{ id: "prj_1", name: "Apollo" }]);
    expect(await p.createItem("prj_1", { key: "k", kind: "task", title: "Write the runbook", notes: "n", assignee: { id: "u1", name: "Priya" }, labels: [] })).toEqual({ id: "tsk_1" });
    expect(calls[1]).toEqual(["teamboard.task.create.v1", { project: "prj_1", title: "Write the runbook", notes: "n", assignee: "user:u1" }]);
  });

  it("turns a denied or failed portal call into an error with a code", async () => {
    const mini = { invoke: async () => ({ status: "denied" }) } as any;
    await expect(createDebriefPlatform(mini).projects()).rejects.toThrow(/denied/);
  });
});

function must<T>(value: T | null | undefined): T {
  if (value == null) throw new Error("expected element");
  return value;
}
