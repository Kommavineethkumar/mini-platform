// @vitest-environment happy-dom
import { render } from "preact";
import { act } from "preact/test-utils";
import { expect, it, vi } from "vitest";
import { MilestoneManager } from "../src/Milestones";
import { boardApi, type BoardApi } from "../src/portal";
import type { Milestone, Task } from "../src/core";

const must = <T,>(v: T | undefined | null, what = "value"): T => {
  if (v == null) throw new Error(`missing ${what}`);
  return v;
};

vi.mock("@mini/sdk", async original => ({ ...(await original<object>()), mini: { context: { workspace: "fixture" }, ui: {}, call: async () => ({}) } }));

it.each(["cancel", "delete", "save"] as const)("keeps the intended milestone operation when choosing %s", async first => {
  const root = document.body.appendChild(document.createElement("div"));
  const milestone: Milestone = { id: "one", title: "Milestone one", dueDate: null, status: "open" };
  let settle!: (error: Error) => void;
  const gate = new Promise<never>((_, reject) => { settle = reject; });
  const remove = vi.fn<BoardApi["deleteMilestone"]>(() => gate);
  const save = vi.fn<BoardApi["updateMilestone"]>(() => gate);
  const api = { ...boardApi({ request: vi.fn() }, { account: "acct", workspace: "work", project: "proj" }), deleteMilestone: remove, updateMilestone: save };
  const close = vi.fn(), changed = vi.fn();
  const button = (scope: ParentNode, label: string) => [...scope.querySelectorAll("button")].find(b => b.textContent?.trim() === label) as HTMLButtonElement;
  try {
    await act(() => render(<MilestoneManager milestones={[milestone]} tasks={[]} doneColumn={undefined} api={api} canWrite focus="one" onClose={close} onChanged={changed} onOpenTask={() => {}} />, root));
    const title = root.querySelector("#ms-title") as HTMLInputElement;
    await act(() => { title.value = "Draft title"; title.dispatchEvent(new Event("input", { bubbles: true })); });
    const sheet = root.querySelector(".mini-sheet") as Element;
    if (first === "save") {
      await act(() => { button(sheet, "Save").click(); button(sheet, "Save").click(); button(sheet, "Delete").click(); });
      expect(save).toHaveBeenCalledExactlyOnceWith("one", expect.objectContaining({ title: "Draft title" }));
      expect(root.querySelector('[aria-label="Delete this milestone?"]')).toBeNull();
    } else {
      await act(() => button(sheet, "Delete").click());
      const dialog = root.querySelector('[aria-label="Delete this milestone?"]') as Element;
      await act(() => { if (first === "cancel") button(dialog, "Cancel").click(); button(dialog, "Delete").click(); button(dialog, "Delete").click(); });
      if (first === "delete") expect(remove).toHaveBeenCalledExactlyOnceWith("one");
      else expect(remove).not.toHaveBeenCalled();
      expect(save).not.toHaveBeenCalled();
    }
    expect(changed).not.toHaveBeenCalled();
    await act(async () => { settle(new Error("Fixture refused the write")); await gate.catch(() => {}); });
    expect(title.value).toBe("Draft title");
    if (first !== "cancel") expect(root.textContent).toContain("Fixture refused the write");
    expect(button(sheet, "Save").disabled).toBe(false);
  } finally {
    settle(new Error("Fixture released"));
    await gate.catch(() => {});
    await act(() => render(null, root));
    root.remove();
  }
});

it.each(["missing", "different", "exact"] as const)("checks the milestone edit reply (%s) before leaving the draft", async outcome => {
  const root = document.body.appendChild(document.createElement("div"));
  const milestone: Milestone = { id: "one", title: "Old title", dueDate: null, status: "open" };
  const edited = { ...milestone, title: "Edited title" };
  const request = vi.fn(async () => outcome === "missing" ? {} : { milestone: outcome === "exact" ? edited : { ...edited, id: "two" } });
  const api = boardApi({ request } as Parameters<typeof boardApi>[0], { account: "acct", workspace: "work", project: "proj" });
  const changed = vi.fn();
  try {
    await act(() => render(<MilestoneManager milestones={[milestone]} tasks={[]} doneColumn={undefined} api={api}
      canWrite focus="one" onClose={() => {}} onChanged={changed} onOpenTask={() => {}} />, root));
    const title = must(root.querySelector<HTMLInputElement>("#ms-title"));
    await act(() => { title.value = edited.title; title.dispatchEvent(new Event("input", { bubbles: true })); });
    const save = must([...root.querySelectorAll("button")].find(button => button.textContent?.trim() === "Save"));
    await act(async () => { save.click(); save.click(); });
    expect(request).toHaveBeenCalledExactlyOnceWith("PATCH", "/milestones/one", { title: edited.title });
    if (outcome === "exact") expect(changed).toHaveBeenCalledTimes(1);
    else {
      await vi.waitFor(() => expect(root.textContent).toContain("Check the milestone before saving again."));
      expect(root.querySelector<HTMLInputElement>("#ms-title")?.value).toBe(edited.title);
      expect(changed).not.toHaveBeenCalled();
    }
  } finally {
    await act(() => render(null, root));
    root.remove();
  }
});

it.each(["shared different field", "shared same field", "personal"] as const)(
  "preserves milestone edits and requires a current shared read after a failed refresh: %s", async scenario => {
    const root = document.body.appendChild(document.createElement("div"));
    const initial: Milestone = { id: "one", title: "Milestone title", status: "open", dueDate: null };
    const draft = "My planned title";
    const conflict = scenario === "shared same field";
    const current: Milestone = { ...initial, ...(conflict ? { title: "Team's renamed milestone" } : { dueDate: "2040-04-05" }) };
    const save = vi.fn<BoardApi["updateMilestone"]>(async () => ({ ...current, title: draft }));
    const create = vi.fn<BoardApi["createMilestone"]>(), remove = vi.fn<BoardApi["deleteMilestone"]>();
    const api = { ...boardApi({ request: vi.fn() }, { account: "acct", workspace: "work", project: "proj" }),
      updateMilestone: save, createMilestone: create, deleteMilestone: remove };
    const changed = vi.fn(), retry = vi.fn();
    const shared = scenario !== "personal";
    const failed = "Could not load the current milestone list";
    const show = (milestone: Milestone, readError?: string, retrying?: boolean) => act(() => render(
      <MilestoneManager milestones={[milestone]} tasks={[]} doneColumn={undefined} api={api} canWrite focus="one"
        onClose={() => {}} onChanged={changed} onOpenTask={() => {}} onRetry={retry} readError={readError} retrying={retrying}
        {...{ shared }} />, root));
    const button = (label: string) => [...root.querySelectorAll("button")].find(b => b.textContent?.trim() === label);

    try {
      await show(initial);
      const input = must(root.querySelector<HTMLInputElement>("#ms-title"));
      await act(() => { input.value = draft; input.dispatchEvent(new Event("input", { bubbles: true })); });
      const oldSave = must(button("Save"));
      await show(initial, failed);
      expect(input.value).toBe(draft);
      expect(input.readOnly).toBe(false);
      if (!shared) {
        expect(button("Retry milestones")).toBeUndefined();
        expect(oldSave.disabled).toBe(false);
        await act(() => oldSave.click());
        expect(save).toHaveBeenCalledExactlyOnceWith(initial.id, { title: draft });
        expect(changed).toHaveBeenCalledTimes(1);
        expect(retry).not.toHaveBeenCalled();
        return;
      }

      expect(root.textContent).toContain(failed);
      expect(oldSave.disabled).toBe(true);
      await act(() => { oldSave.click(); must(button("Retry milestones")).click(); });
      expect(retry).toHaveBeenCalledTimes(1);
      await show(initial, failed, true);
      const pending = must(button("Checking milestones…"));
      expect(pending.disabled).toBe(true);
      await act(() => { pending.click(); pending.click(); oldSave.click(); });
      expect(retry).toHaveBeenCalledTimes(1);
      expect(save).not.toHaveBeenCalled();
      expect(input.value).toBe(draft);

      await show(current);
      expect(root.textContent).not.toContain(failed);
      expect(input.value).toBe(draft);
      expect(save).not.toHaveBeenCalled();
      await act(() => must(button("Save")).click());
      if (conflict) {
        expect(root.textContent).toContain(current.title);
        expect(input.value).toBe(draft);
        expect(save).not.toHaveBeenCalled();
        expect(changed).not.toHaveBeenCalled();
      } else {
        expect(save).toHaveBeenCalledExactlyOnceWith(initial.id, { title: draft });
        expect(changed).toHaveBeenCalledTimes(1);
      }
      expect(create).not.toHaveBeenCalled();
      expect(remove).not.toHaveBeenCalled();
    } finally {
      await act(() => render(null, root));
      root.remove();
    }
  },
);

it("saves the current milestone fields together even before repaint", async () => {
  const root = document.body.appendChild(document.createElement("div"));
  const milestone: Milestone = { id: "one", title: "Early title", description: "Early notes", dueDate: "2040-04-05", status: "open" };
  const save = vi.fn<BoardApi["updateMilestone"]>(async () => { throw new Error("Fixture refused the save"); });
  const api = { ...boardApi({ request: vi.fn() }, { account: "acct", workspace: "work", project: "proj" }), updateMilestone: save };
  const button = (name: string) => [...root.querySelectorAll("button")].find(b => b.textContent?.trim() === name);
  try {
    await act(() => render(<MilestoneManager milestones={[milestone]} tasks={[]} doneColumn={undefined} api={api} canWrite focus="one" onClose={() => {}} onChanged={() => {}} onOpenTask={() => {}} />, root));
    const title = root.querySelector<HTMLInputElement>("#ms-title");
    const notes = root.querySelector<HTMLTextAreaElement>("#ms-desc");
    const status = root.querySelector<HTMLSelectElement>("#ms-status");
    if (!title || !notes || !status) throw new Error("Milestone controls missing");
    const edit = (control: HTMLInputElement | HTMLTextAreaElement, value: string) => {
      control.value = value;
      control.dispatchEvent(new Event("input", { bubbles: true }));
    };
    await act(() => edit(title, "Intermediate title"));
    await act(() => { edit(title, "   "); button("Save")?.click(); });
    expect(save).not.toHaveBeenCalled();
    await act(() => edit(title, "Intermediate title"));
    await act(() => {
      edit(title, "Last title"); edit(notes, "Last notes");
      status.value = "closed"; status.dispatchEvent(new Event("change", { bubbles: true }));
      button("Clear")?.click();
      button("Save")?.click(); button("Save")?.click();
    });
    expect(save).toHaveBeenCalledExactlyOnceWith("one", { title: "Last title", description: "Last notes", dueDate: null, status: "closed" });
    await vi.waitFor(() => expect(root.textContent).toContain("Fixture refused the save"));
    expect(title.value).toBe("Last title");
  } finally {
    await act(() => render(null, root));
    root.remove();
  }
});

it("waits for composed milestone text and saves only the finished draft", async () => {
  const root = document.body.appendChild(document.createElement("div"));
  const milestone: Milestone = { id:"one", title:"Release", dueDate:null, status:"open" };
  const save = vi.fn<BoardApi["updateMilestone"]>(async () => milestone);
  const api = { ...boardApi({ request:vi.fn() }, { account:"acct", workspace:"work", project:"proj" }), updateMilestone:save };
  const button = () => [...root.querySelectorAll("button")].find(b => b.textContent?.trim() === "Save");
  try {
    await act(() => render(<MilestoneManager milestones={[milestone]} tasks={[]} doneColumn={undefined} api={api} canWrite focus="one"
      onClose={() => {}} onChanged={() => {}} onOpenTask={() => {}} />, root));
    const notes = root.querySelector<HTMLTextAreaElement>("#ms-desc");
    if (!notes) throw new Error("Missing milestone description");
    await act(() => { notes.value = "Earlier draft"; notes.dispatchEvent(new Event("input", { bubbles:true })); });
    await act(() => {
      notes.dispatchEvent(new Event("compositionstart", { bubbles:true }));
      notes.value = "途中";
      notes.dispatchEvent(new Event("input", { bubbles:true }));
      button()?.click();
    });
    expect(save).not.toHaveBeenCalled();
    expect(button()?.disabled).toBe(true);
    await act(() => {
      notes.value = "完成した説明";
      notes.dispatchEvent(new Event("compositionend", { bubbles:true }));
    });
    await act(async () => { button()?.click(); button()?.click(); });
    expect(save).toHaveBeenCalledExactlyOnceWith("one", { description:"完成した説明" });
  } finally {
    await act(() => render(null, root));
    root.remove();
  }
});

it("does not resend unchanged milestone fields over a teammate's newer edits", async () => {
  const root = document.body.appendChild(document.createElement("div"));
  const original: Milestone = { id: "one", title: "Initial title", description: "Initial notes", dueDate: "2040-04-05", status: "open" };
  let saved = { ...original };
  const changed = vi.fn();
  const save = vi.fn<BoardApi["updateMilestone"]>(async (_id, patch) => { saved = { ...saved, ...patch }; return saved; });
  const api = { ...boardApi({ request: vi.fn() }, { account: "acct", workspace: "work", project: "proj" }), updateMilestone: save };
  const show = () => act(() => render(<MilestoneManager milestones={[saved]} tasks={[]} doneColumn={undefined} api={api} canWrite focus="one"
    onClose={() => {}} onChanged={changed} onOpenTask={() => {}} />, root));
  try {
    await show();
    const title = must(root.querySelector<HTMLInputElement>("#ms-title"), "the title field");
    await act(() => { title.value = "My title"; title.dispatchEvent(new Event("input", { bubbles: true })); });
    saved = { ...saved, description: "Teammate’s notes", dueDate: "2040-04-12", status: "closed" };
    await show();
    const submit = must([...root.querySelectorAll("button")].find(b => b.textContent?.trim() === "Save"), "the Save button");
    await act(async () => { submit.click(); });
    expect(save).toHaveBeenCalledExactlyOnceWith("one", { title: "My title" });
    expect(saved).toMatchObject({ title: "My title", description: "Teammate’s notes", dueDate: "2040-04-12", status: "closed" });
    expect(changed).toHaveBeenCalledOnce();
  } finally {
    await act(() => render(null, root));
    root.remove();
  }
});

it.each([
  { before: "open", current: "closed", local: "title" },
  { before: "closed", current: "open", local: "title" },
  { before: "open", current: "open", local: "status" },
] as const)("shows confirmed milestone status $before → $current while preserving the local $local draft", async ({ before, current, local }) => {
  const root = document.body.appendChild(document.createElement("div"));
  let latest: Milestone = { id: "one", title: "Release", dueDate: null, status: before };
  const save = vi.fn<BoardApi["updateMilestone"]>(async (_id, patch) => { latest = { ...latest, ...patch }; return latest; });
  const changed = vi.fn();
  const api = { ...boardApi({ request: vi.fn() }, { account: "acct", workspace: "work", project: "proj" }), updateMilestone: save };
  const show = () => act(() => render(<MilestoneManager milestones={[latest]} tasks={[]} doneColumn={undefined} api={api} canWrite focus="one"
    onClose={() => {}} onChanged={changed} onOpenTask={() => {}} />, root));
  try {
    await show();
    const status = must(root.querySelector<HTMLSelectElement>("#ms-status"));
    const title = must(root.querySelector<HTMLInputElement>("#ms-title"));
    expect(status.value).toBe(before);
    await act(() => {
      if (local === "title") {
        title.value = "Release for the support team";
        title.dispatchEvent(new Event("input", { bubbles: true }));
      } else {
        status.value = "closed";
        status.dispatchEvent(new Event("change", { bubbles: true }));
      }
    });
    latest = { ...latest, status: current, description: "Teammate's changed checklist" };
    await show();
    expect(root.querySelector("#ms-status")).toBe(status);
    expect(status.value).toBe(local === "title" ? current : "closed");
    expect(title.value).toBe(local === "title" ? "Release for the support team" : "Release");
    expect(save).not.toHaveBeenCalled();

    const submit = must([...root.querySelectorAll("button")].find(b => b.textContent?.trim() === "Save"));
    await act(() => submit.click());
    expect(save).toHaveBeenCalledExactlyOnceWith("one", local === "title" ?
      { title: "Release for the support team" } : { status: "closed" });
    expect(latest.description).toBe("Teammate's changed checklist");
    expect(changed).toHaveBeenCalledOnce();
  } finally {
    await act(() => render(null, root));
    root.remove();
  }
});

it.each([
  { update: "moves", due: "2040-04-12" },
  { update: "clears", due: null },
  { update: "moves again after a local edit", due: "2040-04-12" },
])("keeps the milestone target date current when a teammate $update it", async ({ update, due }) => {
  const root = document.body.appendChild(document.createElement("div"));
  let latest: Milestone = { id: "one", title: "Release", dueDate: "2040-04-05", status: "open" };
  const save = vi.fn<BoardApi["updateMilestone"]>(async (_id, patch) => { latest = { ...latest, ...patch }; return latest; });
  const request = vi.fn();
  const changed = vi.fn();
  const api = { ...boardApi({ request }, { account: "acct", workspace: "work", project: "proj" }), updateMilestone: save };
  const show = () => act(() => render(<MilestoneManager milestones={[latest]} tasks={[]} doneColumn={undefined} api={api} canWrite focus="one"
    onClose={() => {}} onChanged={changed} onOpenTask={() => {}} />, root));
  const dateInput = () => must(root.querySelector<HTMLInputElement>('input[aria-label="Target date"]'));
  const edit = (node: HTMLInputElement, value: string) => {
    node.value = value;
    node.dispatchEvent(new Event("input", { bubbles: true }));
  };
  const submit = () => must([...root.querySelectorAll("button")].find(b => b.textContent?.trim() === "Save"));
  try {
    await show();
    const date = dateInput();
    expect(date.value).toBe("2040-04-05");
    const title = must(root.querySelector<HTMLInputElement>("#ms-title"));
    await act(() => edit(title, "Coordinate release review"));
    latest = { ...latest, dueDate: due };
    await show();

    expect(dateInput()).toBe(date);
    expect.soft(date.value).toBe(due ?? "");
    expect(title.value).toBe("Coordinate release review");
    expect(save).not.toHaveBeenCalled();
    expect(request).not.toHaveBeenCalled();
    if (update === "moves again after a local edit") {
      await act(() => edit(date, "2040-04-15"));
      latest = { ...latest, dueDate: "2040-04-19" };
      await show();
      expect(date.value).toBe("2040-04-15");
      await act(() => submit().click());
      const comparison = must(root.querySelector('[aria-label="Compare target date"]'));
      expect([...comparison.querySelectorAll("dd")].map(cell => cell.textContent)).toEqual(["2040-04-12", "2040-04-15", "2040-04-19"]);
      expect(save).not.toHaveBeenCalled();
      expect(changed).not.toHaveBeenCalled();
    } else {
      await act(() => { const button = submit(); button.click(); button.click(); });
      expect(save).toHaveBeenCalledExactlyOnceWith("one", { title: "Coordinate release review" });
      expect(latest.dueDate).toBe(due);
      expect(changed).toHaveBeenCalledOnce();
    }
    expect(request).not.toHaveBeenCalled();
  } finally {
    await act(() => render(null, root));
    root.remove();
  }
});

it("keeps the milestone draft when a teammate already changed the same field", async () => {
  const root = document.body.appendChild(document.createElement("div"));
  let latest: Milestone = { id: "one", title: "Original title", description: "Original notes", dueDate: null, status: "open" };
  const save = vi.fn<BoardApi["updateMilestone"]>(async (_id, patch) => { latest = { ...latest, ...patch }; return latest; });
  const api = { ...boardApi({ request: vi.fn() }, { account: "acct", workspace: "work", project: "proj" }), updateMilestone: save };
  const show = () => act(() => render(<MilestoneManager milestones={[latest]} tasks={[]} doneColumn={undefined} api={api} canWrite focus="one"
    onClose={() => {}} onChanged={() => {}} onOpenTask={() => {}} />, root));
  const edit = (field: HTMLInputElement | HTMLTextAreaElement, value: string) => {
    field.value = value; field.dispatchEvent(new Event("input", { bubbles: true }));
  };
  const submit = () => must([...root.querySelectorAll("button")].find(b => b.textContent?.trim() === "Save"), "the Save button").click();
  try {
    await show();
    const title = must(root.querySelector<HTMLInputElement>("#ms-title"), "the title field");
    const notes = must(root.querySelector<HTMLTextAreaElement>("#ms-desc"), "the notes field");
    await act(() => { edit(title, "My draft"); edit(notes, "My new notes"); });
    latest = { ...latest, title: "Teammate’s title" };
    await show();
    await act(async () => { submit(); });
    expect(save).not.toHaveBeenCalled();
    expect(title.value).toBe("My draft");
    expect(notes.value).toBe("My new notes");
    expect(root.textContent).toContain("Milestone changed since you opened it: title.");
    const values = () => [...must(root.querySelector('[aria-label="Compare title"]'), "the title comparison").querySelectorAll("dt, dd")]
      .map(cell => cell.textContent);
    expect(values()).toEqual(["Original", "Original title", "Your draft", "My draft", "Last seen on board", "Teammate’s title"]);
    expect(root.querySelector('[aria-label="Compare description"]')).toBeNull();

    latest = { ...latest, title: "Teammate's second title" };
    await show();
    expect(values()).toEqual(["Original", "Original title", "Your draft", "My draft", "Last seen on board", "Teammate's second title"]);
    expect(notes.value).toBe("My new notes");
    expect(save).not.toHaveBeenCalled();
    await act(() => { edit(title, "Original title"); submit(); });
    expect(save).toHaveBeenCalledExactlyOnceWith("one", { description: "My new notes" });
    expect(latest.title).toBe("Teammate's second title");
  } finally {
    await act(() => render(null, root));
    root.remove();
  }
});

it("compares only conflicting fields, with a cleared target date, and does not expose old comparison controls after access changes", async () => {
  const root = document.body.appendChild(document.createElement("div"));
  let latest: Milestone = { id: "one", title: "Start", description: "Original description", dueDate: "2040-04-05", status: "open" };
  let canWrite = true;
  const request = vi.fn();
  const api = boardApi({ request }, { account: "acct", workspace: "work", project: "proj" });
  const show = () => act(() => render(<MilestoneManager milestones={[latest]} tasks={[]} doneColumn={undefined} api={api} canWrite={canWrite} focus="one"
    onClose={() => {}} onChanged={() => {}} onOpenTask={() => {}} />, root));
  const button = (name: string) => [...root.querySelectorAll("button")].find(b => b.textContent?.trim() === name);
  const values = (field: string) => [...must(root.querySelector(`[aria-label="Compare ${field}"]`), `the ${field} comparison`).querySelectorAll("dt, dd")]
    .map(cell => cell.textContent);
  try {
    await show();
    const notes = must(root.querySelector<HTMLTextAreaElement>("#ms-desc"));
    await act(() => {
      notes.value = "My notes\nSecond line"; notes.dispatchEvent(new Event("input", { bubbles: true }));
      must(button("Clear")).click();
    });
    latest = { ...latest, title: "Teammate’s unedited title", description: "Teammate’s notes", dueDate: "2040-04-12" };
    await show();
    expect(root.querySelector('[aria-label="Conflicting milestone fields"]')).toBeNull();
    await act(() => must(button("Save")).click());
    expect(values("target date")).toEqual(["Original", "2040-04-05", "Your draft", "No target date", "Last seen on board", "2040-04-12"]);
    expect(values("description")).toEqual(["Original", "Original description", "Your draft", "My notes\nSecond line", "Last seen on board", "Teammate’s notes"]);
    expect(root.querySelector('[aria-label="Compare title"]')).toBeNull();
    expect(request).not.toHaveBeenCalled();
    canWrite = false;
    await show();
    expect(root.querySelector('[aria-label="Conflicting milestone fields"]')).toBeNull();
    expect(notes.value).toBe("My notes\nSecond line");
    expect(button("Save")).toBeUndefined();
    expect(request).not.toHaveBeenCalled();
  } finally {
    await act(() => render(null, root));
    root.remove();
  }
});

it.each([
  ["title", "typed"], ["description", "typed"],
  ["title", "composing"], ["description", "composing"],
] as const)("follows untouched milestone wording while the reviewer is %s (%s)", async (field, mode) => {
  const root = document.body.appendChild(document.createElement("div"));
  const original: Milestone = { id: "one", title: "Original title", description: "Original notes", dueDate: null, status: "open" };
  const published = { title: "Teammate’s new title", description: "Teammate’s new notes" };
  const local = field === "title" ? "My unfinished title" : "My unfinished notes";
  let latest = original;
  const request = vi.fn();
  const save = vi.fn<BoardApi["updateMilestone"]>(async (_id, patch) => ({ ...latest, ...patch }));
  const api = { ...boardApi({ request }, { account: "acct", workspace: "work", project: "proj" }), updateMilestone: save };
  const show = () => act(() => render(<MilestoneManager milestones={[latest]} tasks={[]} doneColumn={undefined} api={api}
    canWrite focus="one" onClose={() => {}} onChanged={() => {}} onOpenTask={() => {}} />, root));
  try {
    await show();
    const fields = {
      title: must(root.querySelector<HTMLInputElement>("#ms-title")),
      description: must(root.querySelector<HTMLTextAreaElement>("#ms-desc")),
    };
    const current = fields[field];
    const other = field === "title" ? "description" : "title";
    await act(() => {
      if (mode === "composing") current.dispatchEvent(new Event("compositionstart", { bubbles: true }));
      else { current.value = local; current.dispatchEvent(new Event("input", { bubbles: true })); }
    });
    latest = { ...original, ...published, ...(mode === "typed" ? { [field]: original[field] } : {}) };
    await show();
    expect.soft(fields[other].value).toBe(published[other]);
    expect(current.value).toBe(mode === "typed" ? local : original[field]);
    expect(current.isConnected).toBe(true);
    expect(request).not.toHaveBeenCalled();
    expect(save).not.toHaveBeenCalled();

    if (mode === "composing") await act(() => {
      current.value = local;
      current.dispatchEvent(new Event("compositionend", { bubbles: true }));
    });
    const submit = must([...root.querySelectorAll("button")].find(button => button.textContent?.trim() === "Save"));
    await act(async () => submit.click());
    if (mode === "typed") {
      expect(save).toHaveBeenCalledExactlyOnceWith(original.id, { [field]: local });
    } else {
      expect(save).not.toHaveBeenCalled();
      expect(root.querySelector(`[aria-label="Compare ${field}"]`)?.textContent).toContain(published[field]);
      expect(root.querySelector(`[aria-label="Compare ${other}"]`)).toBeNull();
      expect(current.value).toBe(local);
    }
    expect(request).not.toHaveBeenCalled();
  } finally { await act(() => render(null, root)); root.remove(); }
});

it.each(["failed before review", "failed after review", "retrying after review", "personal"] as const)(
  "requires a current milestone before deleting from the reviewed editor: %s", async phase => {
    const root = document.body.appendChild(document.createElement("div"));
    const original: Milestone = { id: "one", title: "Design review", description: "Original notes", dueDate: null, status: "open" };
    const neighbor: Milestone = { ...original, id: "another" };
    const teammate: Milestone = { ...original, title: "Teammate’s updated review", dueDate: "2040-04-05" };
    const privateDraft = "A private milestone draft";
    const failed = "Fixture: milestone read failed";
    const deleteMilestone = vi.fn<BoardApi["deleteMilestone"]>(async () => ({ ok: true }));
    const request = vi.fn();
    const api = { ...boardApi({ request }, { account: "acct", workspace: "work", project: "proj" }), deleteMilestone };
    const retry = vi.fn(), changed = vi.fn();
    const show = (visible: Milestone, readError?: string, retrying?: boolean) => act(() => render(
      <MilestoneManager milestones={[visible, neighbor]} tasks={[]} doneColumn={undefined} api={api} canWrite focus="one"
        shared={phase !== "personal"} {...{ readError, retrying }} onRetry={retry} onChanged={changed}
        onClose={() => {}} onOpenTask={() => {}} />, root));
    const dialog = () => root.querySelector('[role="dialog"][aria-label="Delete this milestone?"]');
    const button = (where: ParentNode, label: string) => must([...where.querySelectorAll("button")].find(b => b.textContent?.trim() === label), label);
    const openDelete = () => button(must(root.querySelector(".mini-sheet")), "Delete");
    const click = (element: HTMLElement) => { element.dispatchEvent(new MouseEvent("click", { bubbles: true })); };

    try {
      await show(original);
      const title = must(root.querySelector<HTMLInputElement>("#ms-title"));
      await act(() => { title.value = privateDraft; title.dispatchEvent(new Event("input", { bubbles: true })); });
      const oldOpener = openDelete();
      let oldConfirm: HTMLButtonElement | undefined;
      if (phase !== "failed before review") {
        await act(() => oldOpener.click());
        expect(dialog()?.textContent).toContain(original.title);
        oldConfirm = button(must(dialog()), "Delete");
      }
      if (phase === "retrying after review") await show(original, undefined, true);
      else await show(original, failed);

      if (phase === "personal") {
        expect(dialog()?.textContent).toContain(original.title);
        await act(() => click(must(oldConfirm)));
        expect(deleteMilestone).toHaveBeenCalledExactlyOnceWith(original.id);
        expect(changed).toHaveBeenCalledTimes(1);
        expect(retry).not.toHaveBeenCalled();
        expect(request).not.toHaveBeenCalled();
        return;
      }

      // A real teammate may already have changed this exact milestone while this view still has
      // the old row. Retry is the only ordinary read that will confirm the new row in this fixture.
      if (oldConfirm) await act(() => click(must(oldConfirm)));
      else {
        await act(() => click(oldOpener));
        const staleDialog = dialog();
        if (staleDialog) await act(() => click(button(staleDialog, "Delete")));
      }
      expect(deleteMilestone, "a known unconfirmed milestone must not be deleted").not.toHaveBeenCalled();
      expect(openDelete().disabled).toBe(true);
      expect(dialog()).toBeNull();
      expect(title.value).toBe(privateDraft);
      expect(title.readOnly).toBe(false);
      if (phase === "retrying after review") {
        expect(button(root, "Checking milestones…").disabled).toBe(true);
        expect(retry).not.toHaveBeenCalled();
      } else {
        await act(() => button(root, "Retry milestones").click());
        expect(retry).toHaveBeenCalledTimes(1);
        await show(original, failed, true);
        expect(deleteMilestone).not.toHaveBeenCalled();
      }

      await show(teammate);
      if (oldConfirm) await act(() => click(must(oldConfirm)));
      expect(dialog()).toBeNull();
      expect(title.value).toBe(privateDraft);
      expect(deleteMilestone).not.toHaveBeenCalled();
      await act(() => openDelete().click());
      expect(dialog()?.textContent).toContain(teammate.title);
      await act(() => button(must(dialog()), "Delete").click());
      expect(deleteMilestone).toHaveBeenCalledExactlyOnceWith(original.id);
      expect(changed).toHaveBeenCalledTimes(1);
      expect(request).not.toHaveBeenCalled();
    } finally { await act(() => render(null, root)); root.remove(); }
  },
);

it("requires a fresh delete review after a teammate changes the milestone", async () => {
  const root = document.body.appendChild(document.createElement("div"));
  let latest: Milestone = { id: "one", title: "Original milestone", description: "Original notes", dueDate: null, status: "open" };
  const remove = vi.fn<BoardApi["deleteMilestone"]>(async () => ({ ok: true }));
  const api = { ...boardApi({ request: vi.fn() }, { account: "acct", workspace: "work", project: "proj" }), deleteMilestone: remove };
  const show = () => act(() => render(<MilestoneManager milestones={[latest]} tasks={[]} doneColumn={undefined} api={api} canWrite focus="one"
    onClose={() => {}} onChanged={() => {}} onOpenTask={() => {}} />, root));
  const dialog = () => must(root.querySelector('[aria-label="Delete this milestone?"]'), "the delete dialog");
  const removeButton = (where: ParentNode) => must([...where.querySelectorAll("button")].find(b => b.textContent?.trim() === "Delete"), "the Delete button");
  try {
    await show();
    await act(() => removeButton(must(root.querySelector(".mini-sheet"), "the sheet")).click());
    expect(dialog().textContent).toContain("Original milestone");
    latest = { ...latest, title: "Teammate’s milestone" };
    await show();
    await act(() => removeButton(dialog()).click());
    expect(remove).not.toHaveBeenCalled();
    expect(root.textContent).toContain("Milestone changed. Review it again before deleting.");
    await act(() => removeButton(must(root.querySelector(".mini-sheet"), "the sheet")).click());
    expect(dialog().textContent).toContain("Teammate’s milestone");
    await act(async () => { removeButton(dialog()).click(); });
    expect(remove).toHaveBeenCalledExactlyOnceWith("one");
  } finally {
    await act(() => render(null, root));
    root.remove();
  }
});

it("does not save a milestone from a retained control after Back", async () => {
  const root = document.body.appendChild(document.createElement("div"));
  const milestone: Milestone = { id: "one", title: "Milestone one", dueDate: null, status: "open" };
  const save = vi.fn<BoardApi["updateMilestone"]>(async () => milestone);
  const api = { ...boardApi({ request: vi.fn() }, { account: "acct", workspace: "work", project: "proj" }), updateMilestone: save };
  const button = (label: string) => must([...root.querySelectorAll<HTMLButtonElement>("button")].find(b => b.textContent?.trim() === label));
  const edit = (value: string) => {
    const input = must(root.querySelector<HTMLInputElement>("#ms-title"));
    input.value = value; input.dispatchEvent(new Event("input", { bubbles: true }));
  };
  try {
    await act(() => render(<MilestoneManager milestones={[milestone]} tasks={[]} doneColumn={undefined} api={api}
      canWrite focus="one" onClose={() => {}} onChanged={() => {}} onOpenTask={() => {}} />, root));
    await act(() => edit("Earlier draft"));
    const old = button("Save");
    await act(() => { button("Back").click(); old.click(); });
    expect(save).not.toHaveBeenCalled();
    await act(() => button("Discard changes").click());

    await act(() => must(root.querySelector<HTMLButtonElement>(".ms-row")).click());
    await act(() => edit("Fresh draft"));
    await act(() => button("Save").click());
    expect(save).toHaveBeenCalledExactlyOnceWith("one", { title: "Fresh draft" });
  } finally {
    await act(() => render(null, root));
    root.remove();
  }
});

it.each(["during discard", "after reopening"] as const)("does not let an earlier milestone save close the next view (%s)", async settleWhen => {
  const root = document.body.appendChild(document.createElement("div"));
  const first: Milestone = { id: "one", title: "First milestone", dueDate: null, status: "open" };
  const second: Milestone = { ...first, id: "two", title: "Second milestone" };
  let resolve!: (value: Milestone) => void;
  const pending = new Promise<Milestone>(finish => { resolve = finish; });
  const save = vi.fn<BoardApi["updateMilestone"]>(async (_id, patch) => ({ ...second, ...patch })).mockReturnValueOnce(pending);
  const changed = vi.fn();
  const api = { ...boardApi({ request: vi.fn() }, { account: "acct", workspace: "work", project: "proj" }), updateMilestone: save };
  const button = (label: string) => must([...root.querySelectorAll<HTMLButtonElement>("button")].find(b => b.textContent?.trim() === label));
  const input = () => root.querySelector<HTMLInputElement>("#ms-title");
  const edit = (value: string) => { const field = must(input()); field.value = value; field.dispatchEvent(new Event("input", { bubbles: true })); };
  const show = (milestones: Milestone[]) => act(() => render(<MilestoneManager milestones={milestones} tasks={[]} doneColumn={undefined}
    api={api} canWrite focus="one" onClose={() => {}} onChanged={changed} onOpenTask={() => {}} />, root));
  try {
    await show([first, second]);
    await act(() => edit("Submitted earlier"));
    await act(() => button("Save").click());
    expect(save).toHaveBeenCalledExactlyOnceWith("one", { title: "Submitted earlier" });

    await show([second]);
    expect(input()?.value).toBe("Submitted earlier");
    const settle = () => act(async () => { resolve({ ...first, title: "Submitted earlier" }); await pending; });
    await act(() => button("Back").click());
    if (settleWhen === "during discard") await settle();
    await act(() => button("Discard changes").click());
    await act(() => must(root.querySelector<HTMLButtonElement>(".ms-row")).click());
    await act(() => edit("New unsent title"));
    if (settleWhen === "after reopening") await settle();
    await vi.waitFor(() => expect(input()?.value).toBe("New unsent title"));
    expect(changed).not.toHaveBeenCalled();

    await act(async () => button("Save").click());
    expect(save).toHaveBeenLastCalledWith("two", { title: "New unsent title" });
    expect(changed).toHaveBeenCalledTimes(1);
  } finally {
    resolve(first);
    await act(() => render(null, root));
    root.remove();
  }
});

it.each(["removed", "unlinked", "renamed"] as const)("rechecks the exact linked task before discarding a milestone draft when it was %s", async change => {
  const root = document.body.appendChild(document.createElement("div"));
  const milestone: Milestone = { id: "one", title: "Release", dueDate: null, status: "open" };
  const task: Task = {
    id: "t1", boardId: "b1", workspaceId: "w1", projectId: "p1", title: "Release checklist", notes: "",
    column: "todo", order: 0, assignee: null, assigneeLabel: null, due: null, labels: [], fields: {},
    createdBy: { id: "u1", name: "Teammate" }, via: null, createdAt: 1, updatedAt: 1, commentCount: 0, milestoneId: milestone.id,
  };
  const decoy = { ...task, id:"t2" };
  const request = vi.fn(), opened = vi.fn(), changed = vi.fn(), closed = vi.fn();
  const api = boardApi({ request }, { account:"acct", workspace:"work", project:"proj" });
  const show = (tasks: Task[]) => act(() => render(<MilestoneManager milestones={[milestone]} tasks={tasks} doneColumn="done"
    canWrite api={api} focus="one" onClose={closed} onChanged={changed} onOpenTask={opened} />, root));
  const notes = () => must(root.querySelector<HTMLTextAreaElement>("#ms-desc"));
  const link = () => must(root.querySelector<HTMLButtonElement>(".ms-task"));
  const discard = () => must([...root.querySelectorAll("button")].find(b => b.textContent === "Discard changes"));
  try {
    await show([task, decoy]);
    const input = notes();
    const rawDraft = "  Unsent milestone meeting notes  ";
    await act(() => {
      input.value = rawDraft;
      input.dispatchEvent(new Event("input", { bubbles:true }));
      link().click();
    });
    const confirm = discard();
    expect(opened).not.toHaveBeenCalled();

    if (change === "removed") await show([decoy]);
    else if (change === "unlinked") await show([{ ...task, milestoneId:"other-milestone", updatedAt:2 }, decoy]);
    else await show([{ ...task, title:"Renamed by teammate", updatedAt:2 }, decoy]);
    await act(() => { confirm.click(); confirm.click(); });
    if (change === "renamed") {
      expect(opened).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ id:task.id }));
    } else {
      expect(opened).not.toHaveBeenCalled();
      expect(notes()).toBe(input);
      expect(input.value).toBe(rawDraft);
      expect(root.textContent).toContain("That task is no longer linked to this milestone. Your draft is still here.");
      expect(request).not.toHaveBeenCalled();
      expect(changed).not.toHaveBeenCalled();
      expect(closed).not.toHaveBeenCalled();
      await act(() => link().click());
      const another = discard();
      await act(() => { confirm.click(); another.click(); another.click(); });
      expect(opened).toHaveBeenCalledExactlyOnceWith(decoy);
    }
    expect(request).not.toHaveBeenCalled();
    expect(changed).not.toHaveBeenCalled();
    expect(closed).not.toHaveBeenCalled();
  } finally {
    await act(() => render(null, root));
    root.remove();
  }
});

it("keeps a milestone open while saving even if its linked task is clicked before repaint", async () => {
  const root = document.body.appendChild(document.createElement("div"));
  const milestone: Milestone = { id: "one", title: "Release", dueDate: null, status: "open" };
  const task: Task = {
    id: "t1", boardId: "b1", workspaceId: "w1", projectId: "p1", title: "Linked checklist", notes: "",
    column: "todo", order: 0, assignee: null, assigneeLabel: null, due: null, labels: [], fields: {},
    createdBy: { id: "u1", name: "Teammate" }, via: null, createdAt: 1, updatedAt: 1, commentCount: 0, milestoneId: milestone.id,
  };
  let refuse!: (error: Error) => void;
  const held = new Promise<never>((_, reject) => { refuse = reject; });
  const save = vi.fn<BoardApi["updateMilestone"]>(() => held);
  const api = { ...boardApi({ request: vi.fn() }, { account: "acct", workspace: "work", project: "proj" }), updateMilestone: save };
  const opened = vi.fn();
  try {
    await act(() => render(<MilestoneManager milestones={[milestone]} tasks={[task]} doneColumn={undefined}
      api={api} canWrite focus="one" onClose={() => {}} onChanged={() => {}} onOpenTask={opened} />, root));
    const title = must(root.querySelector<HTMLInputElement>("#ms-title"));
    await act(() => { title.value = "Revised release"; title.dispatchEvent(new Event("input", { bubbles: true })); });
    const link = must(root.querySelector<HTMLButtonElement>(".ms-task"));
    const saveButton = must([...root.querySelectorAll("button")].find(b => b.textContent === "Save"));
    await act(() => { saveButton.click(); link.click(); });
    expect(save).toHaveBeenCalledExactlyOnceWith("one", { title: "Revised release" });
    expect(opened).not.toHaveBeenCalled();
    expect(link.disabled).toBe(true);
    await act(async () => { refuse(new Error("Save refused")); await held.catch(() => {}); });
    expect(title.value).toBe("Revised release");
    expect(root.textContent).toContain("Save refused");
    expect(link.disabled).toBe(false);
    await act(() => { link.click(); link.click(); });
    expect(opened).not.toHaveBeenCalled();
    const discard = must([...root.querySelectorAll("button")].find(b => b.textContent === "Discard changes"));
    await act(() => { discard.click(); discard.click(); });
    expect(opened).toHaveBeenCalledExactlyOnceWith(task);
  } finally {
    refuse(new Error("Fixture released"));
    await held.catch(() => {});
    await act(() => render(null, root));
    root.remove();
  }
});

it("does not accept unsavable edits while a milestone save is in flight", async () => {
  const root = document.body.appendChild(document.createElement("div"));
  const milestone: Milestone = { id: "one", title: "Release", description: "Planning", dueDate: "2040-04-05", status: "open" };
  let reject!: (error: Error) => void;
  const pending = new Promise<never>((_, fail) => { reject = fail; });
  void pending.catch(() => {});
  const save = vi.fn<BoardApi["updateMilestone"]>()
    .mockReturnValueOnce(pending).mockImplementationOnce(async (_id, patch) => ({ ...milestone, ...patch }));
  const api = { ...boardApi({ request: vi.fn() }, { account: "acct", workspace: "work", project: "proj" }), updateMilestone: save };
  const changed = vi.fn();
  const button = (label: string) => must([...root.querySelectorAll("button")].find(b => b.textContent?.trim() === label), label);
  try {
    await act(() => render(<MilestoneManager milestones={[milestone]} tasks={[]} doneColumn={undefined} api={api} canWrite focus="one"
      onClose={() => {}} onChanged={changed} onOpenTask={() => {}} />, root));
    const title = must(root.querySelector<HTMLInputElement>("#ms-title"));
    const notes = must(root.querySelector<HTMLTextAreaElement>("#ms-desc"));
    const status = must(root.querySelector<HTMLSelectElement>("#ms-status"));
    await act(() => { title.value = "Submitted draft"; title.dispatchEvent(new Event("input", { bubbles: true })); });
    await act(() => { button("Save").click(); button("Clear").click(); });
    expect(save).toHaveBeenCalledExactlyOnceWith("one", { title: "Submitted draft" });
    expect(title.readOnly).toBe(true);
    expect(notes.readOnly).toBe(true);
    expect(status.disabled).toBe(true);
    expect(button("Clear").disabled).toBe(true);
    await act(async () => { reject(new Error("Fixture refused the save")); await pending.catch(() => {}); });
    expect(title.value).toBe("Submitted draft");
    expect(title.readOnly).toBe(false);
    expect(notes.readOnly).toBe(false);
    expect(status.disabled).toBe(false);
    expect(button("Clear").disabled).toBe(false);
    await act(async () => { button("Save").click(); });
    expect(save.mock.calls).toEqual([["one", { title: "Submitted draft" }], ["one", { title: "Submitted draft" }]]);
    expect(changed).toHaveBeenCalledTimes(1);
  } finally {
    reject(new Error("Fixture released"));
    await act(() => render(null, root));
    root.remove();
  }
});

it("keeps a milestone draft when Back and the previous Discard are clicked after Keep editing", async () => {
  const root = document.body.appendChild(document.createElement("div"));
  const milestone: Milestone = { id: "one", title: "Release", dueDate: null, status: "open" };
  const save = vi.fn();
  const api = { ...boardApi({ request: vi.fn() }, { account: "acct", workspace: "work", project: "proj" }), updateMilestone: save };
  const button = (label: string) => must([...root.querySelectorAll("button")].find(b => b.textContent?.trim() === label), label);
  try {
    await act(() => render(<MilestoneManager milestones={[milestone]} tasks={[]} doneColumn={undefined} api={api} canWrite focus="one"
      onClose={() => {}} onChanged={() => {}} onOpenTask={() => {}} />, root));
    const notes = must(root.querySelector<HTMLTextAreaElement>("#ms-desc"), "description");
    const back = button("Back");
    await act(() => {
      notes.value = "Release checklist draft";
      notes.dispatchEvent(new Event("input", { bubbles: true }));
      back.click();
    });
    expect(notes.isConnected).toBe(true);
    const staleDiscard = button("Discard changes");
    await act(() => { button("Keep editing").click(); staleDiscard.click(); });
    expect(notes.isConnected).toBe(true);
    expect(notes.value).toBe("Release checklist draft");
    await act(() => back.click());
    await act(() => button("Discard changes").click());
    expect(notes.isConnected).toBe(false);
    expect(save).not.toHaveBeenCalled();
  } finally {
    await act(() => render(null, root));
    root.remove();
  }
});

it.each(["stale title", "stale description", "old due date", "missing due date", "stale status", "exact"] as const)(
  "keeps the milestone edit until the same-ID reply confirms its changed fields (%s)", async outcome => {
    const root = document.body.appendChild(document.createElement("div"));
    const original: Milestone = { id: "one", title: "Original release", description: "Old plan", dueDate: "2040-04-05", status: "open" };
    const rawNotes = "  Align the two teams before release  ";
    const patched = { ...original, title: "Beta handoff", description: rawNotes.trim(), dueDate: null, status: "closed" as const };
    const reply = { milestone: {
      ...patched,
      ...(outcome === "stale title" ? { title: original.title } : {}),
      ...(outcome === "stale description" ? { description: original.description } : {}),
      ...(outcome === "old due date" ? { dueDate: original.dueDate } : {}),
      ...(outcome === "missing due date" ? { dueDate: undefined } : {}),
      ...(outcome === "stale status" ? { status: original.status } : {}),
    } };
    const request = vi.fn(async () => reply);
    const api = boardApi({ request } as Parameters<typeof boardApi>[0], { account: "acct", workspace: "work", project: "proj" });
    const changed = vi.fn();
    const button = (label: string) => must([...root.querySelectorAll("button")].find(b => b.textContent?.trim() === label));
    const input = (el: HTMLInputElement | HTMLTextAreaElement, value: string) => {
      el.value = value;
      el.dispatchEvent(new Event("input", { bubbles: true }));
    };
    try {
      await act(() => render(<MilestoneManager milestones={[original]} tasks={[]} doneColumn={undefined} api={api} canWrite focus="one"
        onClose={() => {}} onChanged={changed} onOpenTask={() => {}} />, root));
      const title = must(root.querySelector<HTMLInputElement>("#ms-title"));
      const notes = must(root.querySelector<HTMLTextAreaElement>("#ms-desc"));
      const status = must(root.querySelector<HTMLSelectElement>("#ms-status"));
      const date = must(root.querySelector<HTMLInputElement>('input[aria-label="Target date"]'));
      await act(() => {
        input(title, patched.title);
        input(notes, rawNotes);
        status.value = "closed";
        status.dispatchEvent(new Event("change", { bubbles: true }));
        button("Clear").click();
      });
      const save = button("Save");
      await act(async () => { save.click(); save.click(); });
      await vi.waitFor(() => expect(root.textContent).not.toContain("Saving…"));
      expect(request).toHaveBeenCalledExactlyOnceWith("PATCH", "/milestones/one", {
        title: patched.title, description: rawNotes, dueDate: null, status: "closed",
      });
      if (outcome === "exact") {
        expect(changed).toHaveBeenCalledOnce();
        expect(root.querySelector("#ms-title")).toBeNull();
      } else {
        expect(root.querySelector("#ms-title")).toBe(title);
        expect(root.querySelector("#ms-desc")).toBe(notes);
        expect([title.value, notes.value, date.value, status.value]).toEqual([patched.title, rawNotes, "", "closed"]);
        expect(root.textContent).toContain("could not confirm this save");
        expect(changed).not.toHaveBeenCalled();
        expect(save.disabled).toBe(false);
      }
    } finally {
      await act(() => render(null, root));
      root.remove();
    }
  },
);

it.each([
  "newer title", "newer date", "unrelated field", "same submitted value", "tied time",
  "unknown current time", "unknown reply time", "different milestone scope", "different reply scope", "personal",
] as const)("only keeps a saved milestone editor open for a later confirmed conflicting field: %s", async scenario => {
  const root = document.body.appendChild(document.createElement("div"));
  const focused = "release";
  const original: Milestone = { id: focused, workspaceId: "work", projectId: "proj", title: "Release review",
    description: "Existing rollout plan", dueDate: "2040-04-05", status: "open", updatedAt: 1_000 };
  const dateEdit = scenario === "newer date";
  const holdsDraft = scenario === "newer title" || dateEdit;
  const draftTitle = "My handoff milestone", draftDate = "2040-04-09";
  const patch = dateEdit ? { dueDate: draftDate } : { title: draftTitle };
  const saved = { ...original, ...patch, updatedAt: scenario === "unknown reply time" ? NaN : 2_000,
    ...(scenario === "different reply scope" ? { projectId: "other" } : {}) };
  const later: Milestone = { ...original, ...patch,
    title: dateEdit || scenario === "unrelated field" || scenario === "same submitted value"
      ? (dateEdit ? original.title : draftTitle) : "Teammate's newer milestone",
    description: scenario === "unrelated field" ? "Teammate changed only the rollout plan" : original.description,
    dueDate: dateEdit ? "2040-04-13" : original.dueDate,
    updatedAt: scenario === "tied time" ? 2_000 : scenario === "unknown current time" ? NaN : 3_000,
    ...(scenario === "different milestone scope" ? { projectId: "other" } : {}),
  };
  let confirm!: () => void;
  const held = new Promise<void>(resolve => { confirm = resolve; });
  const request = vi.fn(async () => { await held; return { milestone: saved }; });
  const api = boardApi({ request } as Parameters<typeof boardApi>[0], { account: "acct", workspace: "work", project: "proj" });
  const changed = vi.fn();
  const button = (label: string) => [...root.querySelectorAll("button")].find(b => b.textContent?.trim() === label);
  const control = () => root.querySelector<HTMLInputElement>(dateEdit ? 'input[aria-label="Target date"]' : "#ms-title");
  const show = (milestone: Milestone) => act(() => render(<MilestoneManager milestones={[milestone]} tasks={[]}
    doneColumn={undefined} api={api} canWrite focus={focused} shared={scenario !== "personal"}
    onClose={() => {}} onChanged={changed} onOpenTask={() => {}} />, root));
  const message = "The board showed a newer milestone with different values. Your draft is still here.";
  try {
    await show(original);
    const field = must(control());
    const draft = dateEdit ? draftDate : draftTitle;
    await act(() => { field.value = draft; field.dispatchEvent(new Event("input", { bubbles: true })); });
    await act(() => must(button("Save")).click());
    expect(request).toHaveBeenCalledExactlyOnceWith("PATCH", "/milestones/release", patch);
    expect(must(button("Saving…")).disabled).toBe(true);

    // This is the ordinary confirmed input from the Board's current shared milestone list, not a late write echo.
    await show(later);
    expect(field.value).toBe(draft);
    expect(must(button("Saving…")).disabled).toBe(true);
    await act(async () => { confirm(); await held; });
    await vi.waitFor(() => expect(button("Saving…")).toBeUndefined());
    expect(request).toHaveBeenCalledTimes(1);
    if (!holdsDraft) {
      expect(changed).toHaveBeenCalledOnce();
      expect(control()).toBeNull();
      expect(root.textContent).not.toContain(message);
      return;
    }
    expect.soft(changed).not.toHaveBeenCalled();
    expect.soft(control() === field, "the later exact board view must keep the original editor").toBe(true);
    expect.soft(root.textContent).toContain(message);
    if (control() !== field) return;
    expect(field.value).toBe(draft);
    const comparison = must(root.querySelector('[aria-label="Conflicting milestone fields"]'));
    expect(comparison.textContent).toContain(dateEdit ? later.dueDate : later.title);
    await act(() => must(button("Save")).click());
    expect(request).toHaveBeenCalledTimes(1);
    expect(changed).not.toHaveBeenCalled();
    expect(field.value).toBe(draft);
  } finally {
    confirm();
    await act(() => render(null, root));
    root.remove();
  }
});

it.each([
  "missing milestone", "no reply record", "invalid id", "different date", "different description", "exact",
] as const)("keeps a new milestone draft unless its create reply is confirmed (%s)", async outcome => {
  const root = document.body.appendChild(document.createElement("div"));
  const title = "  Beta handoff  ", description = "  Get both teams ready  ", dueDate = "2040-04-05";
  const saved: Milestone = { id: "made", title: title.trim(), description: description.trim(), dueDate, status: "open" };
  const reply = outcome === "no reply record" ? null : outcome === "missing milestone" ? {} : { milestone: {
    ...saved,
    ...(outcome === "invalid id" ? { id: "  " } : {}),
    ...(outcome === "different date" ? { dueDate: "2040-04-06" } : {}),
    ...(outcome === "different description" ? { description: "Another team's milestone" } : {}),
  } };
  const request = vi.fn(async () => reply);
  const api = boardApi({ request } as Parameters<typeof boardApi>[0], { account: "acct", workspace: "work", project: "proj" });
  const changed = vi.fn(), close = vi.fn();
  const message = "Team Board could not confirm milestone creation. Your draft is still here. Check the milestone list before trying again.";
  try {
    await act(() => render(<MilestoneManager milestones={[]} tasks={[]} doneColumn={undefined} api={api}
      canWrite focus="new" onClose={close} onChanged={changed} onOpenTask={() => {}} />, root));
    const name = must(root.querySelector<HTMLInputElement>("#ms-title"));
    const notes = must(root.querySelector<HTMLTextAreaElement>("#ms-desc"));
    const date = must(root.querySelector<HTMLInputElement>('input[aria-label="Target date"]'));
    const add = must([...root.querySelectorAll("button")].find(button => button.textContent?.trim() === "Add milestone"));
    const input = (element: HTMLInputElement | HTMLTextAreaElement, value: string) => {
      element.value = value;
      element.dispatchEvent(new Event("input", { bubbles: true }));
    };
    await act(() => { input(name, title); input(notes, description); input(date, dueDate); });
    await act(async () => { add.click(); add.click(); });
    await vi.waitFor(() => expect(root.textContent).not.toContain("Saving…"));
    expect(request).toHaveBeenCalledExactlyOnceWith("POST", "/projects/proj/milestones", { title: title.trim(), description, dueDate });
    expect(close).not.toHaveBeenCalled();

    if (outcome === "exact") {
      expect(changed).toHaveBeenCalledOnce();
      expect(root.querySelector("#ms-title")).toBeNull();
      expect(root.textContent).not.toContain(message);
    } else {
      expect(root.textContent).toContain(message);
      expect(changed).not.toHaveBeenCalled();
      expect(root.querySelector("#ms-title")).toBe(name);
      expect(root.querySelector("#ms-desc")).toBe(notes);
      expect(root.querySelector('input[aria-label="Target date"]')).toBe(date);
      expect([name.value, notes.value, date.value]).toEqual([title, description, dueDate]);
      expect(add.disabled).toBe(false);
    }
  } finally {
    await act(() => render(null, root));
    root.remove();
  }
});

it("keeps private milestone wording to copy when a teammate removes the exact milestone", async () => {
  const root = document.body.appendChild(document.createElement("div"));
  const milestone: Milestone = { id: "one", title: "Release review", description: "Original notes", dueDate: null, status: "open" };
  const other = { ...milestone, id: "other" };
  const request = vi.fn();
  const api = boardApi({ request }, { account: "acct", workspace: "work", project: "proj" });
  const onChanged = vi.fn();
  const show = (items: Milestone[]) => act(() => render(<MilestoneManager milestones={items} tasks={[]} doneColumn={undefined}
    api={api} canWrite focus={milestone.id} onClose={() => {}} onChanged={onChanged} onOpenTask={() => {}} />, root));
  const button = (label: string) => must([...root.querySelectorAll("button")].find(b => b.textContent?.trim() === label), label);
  const title = () => must(root.querySelector<HTMLInputElement>("#ms-title"), "milestone draft title");
  const desc = () => must(root.querySelector<HTMLTextAreaElement>("#ms-desc"), "milestone draft description");
  const edit = (field: HTMLInputElement | HTMLTextAreaElement, value: string) => {
    field.value = value;
    field.dispatchEvent(new Event("input", { bubbles: true }));
  };
  try {
    await show([milestone, other]);
    await act(() => { edit(title(), "Review draft"); edit(desc(), "My unsent findings"); });
    const oldSave = button("Save");
    await show([other]);
    expect(title().value).toBe("Review draft");
    expect(desc().value).toBe("My unsent findings");
    expect(desc().readOnly).toBe(true);
    expect(root.textContent).toContain("This milestone is no longer on the board.");
    expect(button("Save").disabled).toBe(true);
    await act(() => oldSave.click());
    expect(request).not.toHaveBeenCalled();
    expect(onChanged).not.toHaveBeenCalled();
    await act(() => button("Back").click());
    await act(() => button("Keep editing").click());
    expect(desc().value).toBe("My unsent findings");
    await act(() => button("Back").click());
    await act(() => button("Discard changes").click());
    expect(root.querySelector("#ms-title")).toBeNull();
    expect(root.querySelectorAll(".ms-row")).toHaveLength(1);
    await act(() => must(root.querySelector<HTMLButtonElement>(".ms-row")).click());
    expect(desc().value).toBe(other.description);
    expect(request).not.toHaveBeenCalled();
  } finally {
    await act(() => render(null, root));
    root.remove();
  }
});

it.each([
  { description: "missing confirmation", reply: undefined },
  { description: "negative confirmation", reply: { ok: false } },
  { description: "invalid confirmation", reply: { ok: "true" } },
  { description: "confirmed success", reply: { ok: true } },
])("keeps the milestone editor unless deletion is acknowledged: $description", async ({ reply }) => {
  const root = document.body.appendChild(document.createElement("div"));
  const original: Milestone = { id: "one", title: "Shared launch", description: "Plan", dueDate: null, status: "open" };
  const other = { ...original, id: "another" };
  const request = vi.fn().mockResolvedValue(reply);
  const api = boardApi({ request }, { account: "acct", workspace: "work", project: "proj" });
  const changed = vi.fn();
  const button = (scope: ParentNode, label: string) => must([...scope.querySelectorAll("button")].find(b => b.textContent?.trim() === label));
  try {
    await act(() => render(<MilestoneManager milestones={[original, other]} tasks={[]} doneColumn={undefined} api={api}
      canWrite focus="one" onClose={() => {}} onChanged={changed} onOpenTask={() => {}} />, root));
    const details = must(root.querySelector<HTMLTextAreaElement>("#ms-desc"));
    await act(() => {
      details.value = "My unsaved launch notes";
      details.dispatchEvent(new Event("input", { bubbles: true }));
      button(must(root.querySelector(".mini-sheet")), "Delete").click();
    });
    const confirm = button(must(root.querySelector('[role="dialog"][aria-label="Delete this milestone?"]')), "Delete");
    await act(async () => { confirm.click(); confirm.click(); });
    expect(request).toHaveBeenCalledExactlyOnceWith("DELETE", "/milestones/one");
    if (reply?.ok === true) {
      expect(changed).toHaveBeenCalledOnce();
      expect(root.querySelector("#ms-desc")).toBeNull();
    } else {
      expect(changed).not.toHaveBeenCalled();
      expect(root.querySelector("#ms-desc")).toBe(details);
      expect(details.value).toBe("My unsaved launch notes");
      expect(root.textContent).toContain("Team Board could not confirm this milestone deletion.");
      expect(button(root, "Save").disabled).toBe(false);
    }
  } finally {
    await act(() => render(null, root));
    root.remove();
  }
});
