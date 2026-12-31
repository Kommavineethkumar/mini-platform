// @vitest-environment happy-dom
import { render } from "preact";
import { act } from "preact/test-utils";
import { describe, expect, it, vi } from "vitest";
import { mini } from "@mini/sdk";
import { Debrief } from "../src/ui/Debrief";
import { createDebriefPlatform } from "../src/platform/debrief-host";
import { keepAll, nothingKept } from "../src/core/debriefKeep";
import { answer, overInvoke } from "./waits";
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
  it("opens a long draft and its preview at their first line, when the button was far down", async () => {
    const root = await mount(fake().p), shown: string[] = [];
    // What stands above the page is what was scrolled past.
    const rect = vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(function (this: HTMLElement) { return { top: this.classList.contains("deb-step") ? -900 : 0 } as DOMRect; });
    const into = vi.spyOn(HTMLElement.prototype, "scrollIntoView").mockImplementation(function (this: HTMLElement, o) { shown.push(`${this.getAttribute("aria-label")} ${(o as ScrollIntoViewOptions).block}`); });
    try {
      await type(root.querySelector("textarea")!, TEXT);
      await act(() => button(root, "Make a draft")!.click());
      await flush();
      expect(shown).toEqual(["Draft debrief start"]);
      rect.mockReturnValue({ top: 0 } as DOMRect);
      const project = root.querySelector<HTMLSelectElement>('select[aria-label="Project"]')!;
      await act(() => { project.value = "prj_1"; project.dispatchEvent(new Event("change", { bubbles: true })); });
      await flush();
      await act(() => button(root, "Preview what will be shared")!.click());
      // In sight already: nothing moves.
      expect(shown).toEqual(["Draft debrief start"]);
    } finally { rect.mockRestore(); into.mockRestore(); root.remove(); }
  });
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
    expect(said()).toEqual(["Draft discarded. Nothing was shared."]);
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

  it("sends the draft to any app when there is no project, with Send to… as the one primary button", async () => {
    const send = vi.spyOn(mini.intents, "send").mockResolvedValue({ ok: true, handler: "dev.mini.notes/view:capture" });
    const { root } = await draft({ projects: async () => [] });
    expect(root.querySelector('select[aria-label="Project"]')).toBeNull();
    expect([...root.querySelectorAll("button.primary")].map((b) => b.textContent?.trim())).toEqual(["Send to…"]);
    await act(() => must(button(root, "Send to…")).click());
    await flush();
    expect(send).toHaveBeenCalledTimes(1);
    const sent = must(send.mock.calls[0])[0] as { intent: string; choose: boolean; data: { title: string; text: string } };
    expect(sent).toMatchObject({ intent: "share.text", choose: true });
    expect(Object.keys(sent.data).sort()).toEqual(["back", "text", "title"]);
    expect((sent.data as unknown as { back: unknown }).back).toEqual({ view: "main", params: { debrief: expect.any(String) } });
    expect(sent.data.title).toMatch(/^Debrief /);
    expect(sent.data.text).toContain("## Open questions\n\n- Who owns the on-call rota?");
    expect(sent.data.text).toContain("## Tasks\n\n- [ ] Priya will write the runbook");
    expect(sent.data.text).not.toMatch(/hunter2|4111/);
    expect(root.textContent).toContain("Sent. The draft stays here until you discard it.");
    await act(() => must(button(root, "Close draft")).click()); await flush();
    expect(root.textContent).toContain("Draft closed. What you kept or sent is in the app it went to.");
    expect(root.textContent).not.toContain("Nothing was shared");
    send.mockRestore();
    root.remove();
  });

  it("does not send a draft that still holds a secret, and says why", async () => {
    const send = vi.spyOn(mini.intents, "send").mockResolvedValue({ ok: true, handler: null });
    const { root } = await draft({ projects: async () => [] });
    const row = must([...root.querySelectorAll<HTMLElement>(".line-row")].find((r) => r.querySelector("textarea")?.value.includes("hunter2")));
    await act(() => must(row.querySelector<HTMLInputElement>('input[type="checkbox"]')).click());
    await act(() => must(button(root, "Send to…")).click());
    await flush();
    expect(send).not.toHaveBeenCalled();
    expect(root.textContent).toContain("looks like a secret, number or contact detail is still in the text");
    send.mockRestore();
    root.remove();
  });

  it("brings the project picker forward when a project turns up, and keeps Send to… beside it", async () => {
    let list: { id: string; name: string }[] = [];
    const { root } = await draft({ projects: async () => list });
    list = [{ id: "prj_1", name: "Apollo" }];
    await act(() => { window.dispatchEvent(new Event("focus")); });
    await flush();
    expect(must(root.querySelector<HTMLSelectElement>('select[aria-label="Project"]')).disabled).toBe(false);
    expect([...root.querySelectorAll("button.primary")].map((b) => b.textContent?.trim())).toEqual(["Preview what will be shared"]);
    expect(button(root, "Send to…")).toBeTruthy();
    root.remove();
  });

  it("the keyboard goes to the step a press led to, never to its Share or to the page", async () => {
    const { p } = fake({ members: async () => [] });
    const root = await mount(p);
    const push = async (label: string) => { const b = must([...root.querySelectorAll("button")].find((x) => x.textContent?.trim() === label)); b.focus(); await act(() => b.click()); await flush(); };
    const at = () => document.activeElement?.getAttribute("aria-label") ?? document.activeElement?.textContent;
    await type(must(root.querySelector("textarea")), TEXT);
    await push("Make a draft from this text");
    expect(at()).toBe("Draft debrief");
    const project = must(root.querySelector<HTMLSelectElement>('select[aria-label="Project"]'));
    await act(() => { project.value = "prj_1"; project.dispatchEvent(new Event("change", { bubbles: true })); });
    await flush();
    await push("Preview what will be shared");
    expect(at()).toBe("Preview");
    await push("Back to the draft");
    expect(at()).toBe("Draft debrief");
    await push("Discard draft");
    expect(at()).toBe("Undo");
    root.remove();
  });

  it("replacing a name says so, and goes back to the first box", async () => {
    const { root } = await draft();
    await act(() => head(root).click());
    const box = (label: string) => must(root.querySelector<HTMLInputElement>(`[aria-label="${label}"]`));
    for (const [label, v] of [["Heard as", "Priya"], ["Should be", "Pria"]] as const) await act(() => { box(label).value = v; box(label).dispatchEvent(new Event("input", { bubbles: true })); });
    must(button(root, "Replace everywhere")).focus();
    await act(() => { must(root.querySelector("form.deb-fix")).dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })); });
    expect(document.activeElement).toBe(box("Heard as"));
    expect(must(root.querySelector('.deb-fix + [role="status"]')).textContent).toBe("“Priya” is now “Pria” in 1 place.");
    root.remove();
  });

  it("says when a name to replace is not there, and leaves it to be put right", async () => {
    const { root } = await draft();
    await act(() => head(root).click());
    const box = (label: string) => must(root.querySelector<HTMLInputElement>(`[aria-label="${label}"]`));
    for (const [label, v] of [["Heard as", "Prya"], ["Should be", "Priya"]] as const) await act(() => { box(label).value = v; box(label).dispatchEvent(new Event("input", { bubbles: true })); });
    await act(() => { must(root.querySelector("form.deb-fix")).dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })); });
    const said = must(root.querySelector('.deb-fix + [role="status"]'));
    expect(said.textContent).toContain("“Prya” is not in this draft"); expect(said.classList.contains("sr-only")).toBe(false); expect(box("Heard as").value).toBe("Prya");
    root.remove();
  });

  it("takes a task, a question and a line that were not said, by hand", async () => {
    const { root } = await draft();
    const lines = (group: string) => [...root.querySelectorAll<HTMLTextAreaElement>(`[data-group="${group}"] textarea`)].map((x) => x.value);
    const was = lines("tasks").length;
    const press = async (label: string) => { await act(async () => { must(button(root, label)).click(); }); await act(async () => { await new Promise((r) => requestAnimationFrame(() => r(null))); }); };
    await press("Add a task");
    const box = must(root.querySelector<HTMLTextAreaElement>('[aria-label="Add a task"]'));
    expect(document.activeElement).toBe(box);
    const key = (k: string) => act(async () => { box.dispatchEvent(new KeyboardEvent("keydown", { key: k, bubbles: true, cancelable: true })); });
    await type(box, "Book the room"); await key("Enter");
    expect(lines("tasks").slice(was)).toEqual(["Book the room"]);
    // Ready for the next, and one left in the box when a button is pressed is added too.
    expect(box.value).toBe(""); await type(box, "Tell Sam"); await act(async () => { box.blur(); });
    expect(lines("tasks").slice(was)).toEqual(["Book the room", "Tell Sam"]);
    expect(root.querySelector('[aria-label="Add a task"]')).toBeNull();
    // Escape puts an empty or unwanted one away.
    await press("Add a question");
    const q = must(root.querySelector<HTMLTextAreaElement>('[aria-label="Add a question"]')), had = lines("questions").length;
    await type(q, "Who"); await act(async () => { q.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true })); });
    expect(lines("questions")).toHaveLength(had); expect(root.querySelector('[aria-label="Add a question"]')).toBeNull();
    root.remove();
  });

  it("reaches the name fix and the transcript switch through More options", async () => {
    const { root } = await draft();
    for (const label of ["Heard as", "Should be"]) expect(shown(root.querySelector(`[aria-label="${label}"]`))).toBe(false);
    await act(() => head(root).click());
    expect(head(root).getAttribute("aria-expanded")).toBe("true");
    for (const label of ["Heard as", "Should be"]) expect(shown(root.querySelector(`[aria-label="${label}"]`))).toBe(true);
    expect(shown(button(root, "Replace everywhere"))).toBe(true);
    expect(shown(root.querySelector('[role="switch"][aria-label="Include the transcript in what is sent"]'))).toBe(true);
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
    const calls: Array<[string, unknown]> = [];
    const mini = { invokeOrWait: async (a: string, i: unknown) => { calls.push([a, i]); return { status: "ok", output: a.endsWith("list.v1") ? { projects: [{ id: "prj_1", name: "Apollo" }] } : { task: { id: "tsk_1" } } }; } } as never;
    const p = createDebriefPlatform(mini);
    expect(p.transcribeLocally).toBeUndefined();
    expect(await p.projects()).toEqual([{ id: "prj_1", name: "Apollo" }]);
    expect(await p.createItem("prj_1", { key: "k", kind: "task", title: "Write the runbook", notes: "n", assignee: { id: "u1", name: "Priya" }, labels: [] })).toEqual({ id: "tsk_1" });
    expect(calls[1]).toEqual(["teamboard.task.create.v1", { project: "prj_1", title: "Write the runbook", notes: "n", assignee: "user:u1" }]);
    await p.createItem("prj_1", { key: "k", kind: "task", title: "Call the shop tomorrow", notes: "", assignee: null, labels: [], due: { start: "2026-12-25", said: "Fri, Dec 25" } });
    expect(calls[2]).toEqual(["teamboard.task.create.v1", { project: "prj_1", title: "Call the shop tomorrow", notes: "", due: "2026-12-25" }]);
  });

  it("turns a denied or failed portal call into an error with a code, and never names the action by its id", async () => {
    const mini = { invokeOrWait: async () => ({ status: "denied", error: { code: "forbidden" } }) } as never;
    const e = await createDebriefPlatform(mini).projects().catch((e: unknown) => e as Error & { code?: string }) as Error & { code?: string };
    expect([e.code, e.message.includes("teamboard.")]).toEqual(["forbidden", false]);
  });

  const asking = () => {
    const calls: string[] = [], now = { asks: true };
    const mini = { invokeOrWait: overInvoke(async (a) => { calls.push(a); return now.asks ? { status: "pending", request: "r" } : { status: "ok", output: a.startsWith("notes.") ? { id: "n1" } : a.endsWith("list.v1") ? { projects: [{ id: "prj_1", name: "Apollo" }] } : { task: { id: `t${calls.length}` } } }; }), actions: { list: async ({ ids }: { ids: string[] }) => ids.map((id) => ({ id })) } } as never;
    return { calls, now, host: createDebriefPlatform(mini) };
  };
  it("a share says that it waits when Mini asks first, says a no in plain words, and is made once after Allow", async () => {
    const { calls, now, host } = asking();
    const root = await mount({ ...fake().p, createItem: host.createItem });
    await type(must(root.querySelector("textarea")), "Priya will write the runbook.");
    await act(() => must(button(root, "Make a draft")).click()); await flush();
    const project = must(root.querySelector<HTMLSelectElement>('select[aria-label="Project"]'));
    await act(() => { project.value = "prj_1"; project.dispatchEvent(new Event("change", { bubbles: true })); }); await flush();
    await act(() => must(button(root, "Preview what will be shared")).click());
    const items = root.querySelectorAll(".deb-items li").length;
    await act(() => must(button(root, "Share")).click()); await flush();
    expect(root.textContent).toContain("It waits for your approval in Mini.");
    await act(async () => answer("denied")); await flush();
    expect(root.textContent).toContain("That was not allowed."); expect(root.textContent).not.toContain("It waits for");
    await act(() => must(button(root, "Share")).click()); await flush();
    now.asks = false;
    await act(async () => answer("allowed")); await flush();
    // Two that waited, and each item once.
    expect(calls).toHaveLength(2 + items);
    expect(root.textContent).toMatch(/Shared|shared with Apollo/);
    root.remove();
  });
  it("keeping a note and a task says that it waits, and makes each once after Allow", async () => {
    const { calls, now, host } = asking(), apps = must(await host.keepApps?.());
    const waits: string[] = [], plan = { note: "N", tasks: [{ id: "a", title: "Call Ana", notes: "" }] };
    const done = keepAll(plan, nothingKept("d1"), apps, undefined, () => waits.push("asked"));
    await flush(); expect(waits).toEqual(["asked"]);
    now.asks = false; answer("allowed");
    expect(await done).toMatchObject({ why: "", kept: { note: "n1" } });
    expect(calls).toEqual(["notes.create.v1", "notes.create.v1", "teamboard.task.create.v1"]);
  });
});

describe("the end of a debrief of one's own", () => {
  const made: string[] = [];
  const keepApps = async () => ({ note: async (t: string) => { made.push(t.split("\n")[0]); return "n1"; }, task: async (t: { title: string; due?: string }) => { made.push(`${t.title} ${t.due ?? ""}`.trim()); return "t1"; } });
  const drafted = async (over: Partial<DebriefPlatform>) => {
    const root = await mount(fake({ projects: async () => [], ...over }).p); await flush();
    await type(must(root.querySelector("textarea")), "We met the supplier. Who tells the shop? I will send the contract. The first delivery will be big.");
    await act(() => must(button(root, "Make a draft")).click()); await flush();
    return root;
  };

  it("is one note and a task for each ticked line, in one press, and never twice", async () => {
    made.length = 0;
    const root = await drafted({ keepApps });
    expect([...root.querySelectorAll("button.primary")].map((b) => b.textContent?.trim())).toEqual(["Keep a note and 2 tasks"]);
    // The last one is no task: it goes to the summary, and the keyboard goes with it.
    await act(() => must(root.querySelector<HTMLButtonElement>('[aria-label="Move “The first delivery will be big”"]')).click());
    await act(() => must([...document.querySelectorAll<HTMLElement>('[role="menuitem"]')].find((x) => x.textContent?.includes("Move to Summary"))).click()); await flush();
    expect([...root.querySelectorAll('[data-group="summary"] textarea')].map((t) => (t as HTMLTextAreaElement).value)).toEqual(["We met the supplier.", "The first delivery will be big"]);
    await act(() => must(button(root, "Keep a note and one task")).click()); await flush();
    expect(made).toEqual([expect.stringMatching(/^Debrief /), "Send the contract"]);
    expect(root.textContent).toContain("Kept as a note and one task."); expect(button(root, "Open the note")).toBeDefined(); expect(button(root, "Keep a note")).toBeUndefined();
    // Closed and had back: what was made is still known.
    await act(() => must(button(root, "Close draft")).click()); await act(() => must(button(root, "Undo")).click()); await flush();
    expect(root.textContent).toContain("Kept as a note and one task."); expect(button(root, "Keep a note")).toBeUndefined();
    root.remove();
  });

  it("is not offered where Notes or Board is not here, and a discarded draft comes back whole", async () => {
    const root = await drafted({ keepApps: async () => null });
    expect(button(root, "Keep a note")).toBeUndefined(); expect([...root.querySelectorAll("button.primary")].map((b) => b.textContent?.trim())).toEqual(["Send to…"]);
    await act(() => must(button(root, "Discard draft")).click()); await flush();
    expect(root.textContent).toContain("Draft discarded. Nothing was shared.");
    await act(() => must(button(root, "Undo")).click()); await flush();
    expect(root.querySelectorAll(".line-row")).toHaveLength(4);
    root.remove();
  });
});

function must<T>(value: T | null | undefined): T {
  if (value == null) throw new Error("expected element");
  return value;
}
