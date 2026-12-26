// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { render } from "preact";
import { act } from "preact/test-utils";
import { BoardSettings } from "../src/BoardSettings";
import type { BoardData } from "../src/core";
import { boardApi, type BoardApi } from "../src/portal";
const must = <T,>(value: T | null | undefined, what = "value"): T => {
  if (value == null) throw new Error(`missing ${what}`);
  return value;
};


const sdk = vi.hoisted(() => ({ ui: { toast: vi.fn() } }));
vi.mock("@mini/sdk", async (original) => ({ ...(await original<object>()), mini: sdk }));

const root = document.createElement("div");
document.body.append(root);
const board = { id: "board", orgId: "org", workspace: { id: "work", name: "Workshop" },
  project: { id: "proj", name: "Release" }, columns: [{ id: "review", name: "Review" }, { id: "done", name: "Done" }],
  fields: [], cardFields: [], reviewWorkflow: { reviewColumn: "review", doneColumn: "done", reviewerId: "ada", revision: "rw1" },
};
const data = (value: BoardData["board"]): BoardData => ({ board: value, tasks: [],
  people: [{ id: "ada", name: "Ada", email: "ada@fixture.test", role: "member" }],
  can: { write: true, delete: true, columns: true, levels: { project: true, org: false, workspace: false } },
});
const control = () => [...root.querySelectorAll("label")].find((label) => label.textContent?.startsWith("Require review of the exact task version"))?.querySelector("input");
const save = () => [...root.querySelectorAll("button")].find((b) => b.textContent?.trim() === "Save");
const expectControl = () => {
  const input = control();
  if (!input) throw new Error("Missing exact review option");
  return input;
};
/** What each save says it was made from, beside `put`, which is given the place and the values. */
let bases: (Record<string, unknown> | undefined)[] = [];
beforeEach(() => { bases = []; });
function mount(d: BoardData, put = vi.fn<(...a: [Parameters<BoardApi["putConfig"]>[0], Record<string, unknown>]) => Promise<unknown>>(async () => ({}))) {
  const api = { ...boardApi({ request: vi.fn() }, { account: "acct", workspace: "work", project: "proj" }), putConfig: (t: Parameters<BoardApi["putConfig"]>[0], values: Record<string, unknown>, base?: Record<string, unknown>) => { bases.push(base); return put(t, values); } } as BoardApi;
  const props = { api, today: "2026-12-03", onClose: vi.fn(), onSaved: vi.fn() };
  render(<BoardSettings {...props} data={d} />, root);
  return { put, close: props.onClose, saved: props.onSaved, update: (next: BoardData) => render(<BoardSettings {...props} data={next} />, root) };
}
const check = async () => await act(async () => { expectControl().click(); });
const submit = async () => await act(async () => {
  const button = save();
  expect(button?.disabled).toBe(false);
  button?.click();
});
afterEach(() => render(null, root));

it("reads out that a field's name is taken, and ties it to the name", async () => {
  mount(data(board));
  await act(() => must([...root.querySelectorAll("button")].find(b => b.textContent?.trim() === "Add field"), "Add field").click());
  const name = must(root.querySelector<HTMLInputElement>("#fe-name"), "name input");
  await act(() => { name.value = "Status"; name.dispatchEvent(new InputEvent("input", { bubbles: true })); });
  const said = must(document.getElementById(name.getAttribute("aria-describedby") ?? ""), "what is wrong");
  expect(said.textContent).toBe('"Status" is already built in.');
  expect(said.getAttribute("role")).toBe("alert");
});

it("lets the keyboard select a custom field type using radio-group arrows", async () => {
  const { put } = mount(data(board));
  const add = [...root.querySelectorAll("button")].find(button => button.textContent?.trim() === "Add field");
  if (!add) throw new Error("Expected Add field");
  await act(() => add.click());
  const radios = [...root.querySelectorAll<HTMLButtonElement>('.types [role="radio"]')];
  const first = radios[0];
  const last = radios.at(-1);
  if (!first || !last || first === last) throw new Error("Expected the field types");
  expect(first.getAttribute("aria-checked")).toBe("true");
  first.focus();
  const press = (button: HTMLButtonElement, key: string) => button.dispatchEvent(new KeyboardEvent(
    "keydown", { key, bubbles: true, cancelable: true },
  ));
  await act(() => { press(first, "ArrowLeft"); });
  expect(document.activeElement).toBe(last);
  expect(last.getAttribute("aria-checked")).toBe("true");
  expect(radios.filter(button => button.tabIndex === 0)).toEqual([last]);
  await act(() => { press(last, "ArrowDown"); });
  expect(document.activeElement).toBe(first);
  expect(first.getAttribute("aria-checked")).toBe("true");
  expect(radios.filter(button => button.tabIndex === 0)).toEqual([first]);
  expect(put).not.toHaveBeenCalled();
});

describe("Team Board custom field draft dismissal", () => {
  const field = { id: "risk-bucket", name: "Risk bucket", type: "select" as const,
    options: [{ id: "check", label: "Check", color: "blue" }] };
  const editor = () => root.querySelector<HTMLElement>('.mini-dialog[aria-label="Edit Risk bucket"]');
  const option = () => editor()?.querySelector<HTMLInputElement>('input[aria-label="Option 1 label"]');
  const open = () => act(() => must(root.querySelector<HTMLButtonElement>('button[aria-label="Edit Risk bucket"]'), "Edit Risk bucket").click());
  const dismiss = (gesture: "Escape" | "backdrop" | "header Close") => act(() => {
    if (gesture === "Escape") document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }));
    else (gesture === "backdrop" ? editor()?.previousElementSibling as HTMLElement | undefined :
      editor()?.querySelector<HTMLButtonElement>('button[aria-label="Close"]'))?.click();
  });

  it.each(["Escape", "backdrop", "header Close"] as const)("retains an unsent option edit through %s", async gesture => {
    const { put, close } = mount(data({ ...board, fields: [field] }));
    await open();
    const input = must(option(), "option input");
    const edit = "  Check with both teams  ";
    await act(() => { input.value = edit; input.dispatchEvent(new Event("input", { bubbles: true })); });
    await dismiss(gesture);
    expect(option()).toBe(input);
    expect(input.value).toBe(edit);
    expect(editor()?.querySelector('p[role="alert"]')?.textContent).toBe("Choose Done to keep these field edits or Cancel to discard them.");
    expect(close).not.toHaveBeenCalled();
    expect(put).not.toHaveBeenCalled();

    await act(() => must([...must(editor(), "editor").querySelectorAll("button")].find(button => button.textContent === "Cancel"), "Cancel").click());
    expect(editor()).toBeNull();
    await open();
    expect(option()?.value).toBe("Check");
    expect(put).not.toHaveBeenCalled();
  });

  it("leaves a composing field untouched on passive close, and still closes a clean field", async () => {
    const { put, close } = mount(data({ ...board, fields: [field] }));
    await open();
    await dismiss("header Close");
    expect(editor()).toBeNull();
    await open();
    const name = must(must(editor(), "editor").querySelector<HTMLInputElement>("#fe-name"), "name input");
    await act(() => { name.dispatchEvent(new CompositionEvent("compositionstart", { bubbles: true })); });
    name.value = "入力中";
    await dismiss("backdrop");
    expect(editor()?.querySelector("#fe-name")).toBe(name);
    expect(name.value).toBe("入力中");
    await act(() => { name.value = "共同レビュー"; name.dispatchEvent(new CompositionEvent("compositionend", { bubbles: true })); });
    await dismiss("Escape");
    expect(editor()?.querySelector<HTMLInputElement>("#fe-name")?.value).toBe("共同レビュー");
    expect(close).not.toHaveBeenCalled();
    expect(put).not.toHaveBeenCalled();

    await act(() => must([...must(editor(), "editor").querySelectorAll("button")].find(button => button.textContent === "Done"), "Done").click());
    expect(editor()).toBeNull();
    expect(root.querySelector('button[aria-label="Edit 共同レビュー"]')).not.toBeNull();
    expect(put).not.toHaveBeenCalled();
  });
});

it("opts a project in explicitly on supporting Portal and pins the rule shown", async () => {
  const supported: BoardData["board"] = { ...board, exactReviewVersion: 1 };
  const { put } = mount(data(supported));
  expect(expectControl().checked).toBe(false);
  expect(save()?.disabled).toBe(true);
  await check();
  await submit();
  expect(put).toHaveBeenCalledWith(expect.objectContaining({ level: "project" }), expect.objectContaining({
    reviewWorkflow: { reviewColumn: "review", doneColumn: "done", reviewerId: "ada", requireExactReview: true, expectedRevision: "rw1" },
  }));
});

it("does not show or send the new setting to legacy Portal", async () => {
  const { put } = mount(data(board));
  expect(control()).toBeUndefined();
  expect(save()?.disabled).toBe(true);
  const rename = [...root.querySelectorAll<HTMLInputElement>("input")].find((input) => input.value === "Review");
  if (!rename) throw new Error("Missing review column name");
  rename.value = "Ready to review";
  await act(async () => { rename.dispatchEvent(new Event("input", { bubbles: true })); });
  await submit();
  expect(put.mock.calls[0]?.[1]).not.toHaveProperty("reviewWorkflow");
});

it("does not opt out from a teammate's update unless explicitly unchecked", async () => {
  const supported: BoardData["board"] = { ...board, exactReviewVersion: 1 };
  const { put, update } = mount(data(supported));
  update(data({ ...supported, reviewWorkflow: { ...board.reviewWorkflow, requireExactReview: true, revision: "rw2" } }));
  expect(expectControl().checked).toBe(true);
  expect(save()?.disabled).toBe(true);
  expect(put).not.toHaveBeenCalled();
});

it("explicitly disables exact review without disabling the review workflow", async () => {
  const supported: BoardData["board"] = {
    ...board, exactReviewVersion: 1, reviewWorkflow: { ...board.reviewWorkflow, requireExactReview: true },
  };
  const { put } = mount(data(supported));
  expect(expectControl().checked).toBe(true);
  await check();
  await submit();
  expect(put).toHaveBeenCalledWith(expect.objectContaining({ level: "project" }), expect.objectContaining({
    reviewWorkflow: { reviewColumn: "review", doneColumn: "done", reviewerId: "ada", requireExactReview: false, expectedRevision: "rw1" },
  }));
});

const footerButton = (name: string) => [...root.querySelectorAll("button")].find(b => b.textContent?.trim() === name) as HTMLButtonElement;

it("saves the reviewed settings once despite a second Save and Cancel before repaint", async () => {
  const { put, close, saved } = mount(data({ ...board, exactReviewVersion: 1 }));
  await check();
  await act(async () => { const commit = save() as HTMLButtonElement; commit.click(); commit.click(); footerButton("Cancel").click(); });
  expect(put).toHaveBeenCalledTimes(1);
  expect(saved).toHaveBeenCalledTimes(1);
  expect(close).toHaveBeenCalledTimes(1);
  expect(root.textContent).not.toContain("Discard your changes?");
});

it("keeps the draft when Keep editing retires the old Discard", async () => {
  const { put, close } = mount(data({ ...board, exactReviewVersion: 1 }));
  await check();
  await act(() => { const staleSave = save() as HTMLButtonElement; footerButton("Cancel").click(); staleSave.click(); });
  await act(() => { const stale = footerButton("Discard"); footerButton("Keep editing").click(); stale.click(); });
  expect(close).not.toHaveBeenCalled();
  expect(put).not.toHaveBeenCalled();
  expect(expectControl().checked).toBe(true);
  await act(() => footerButton("Cancel").click());
  await act(() => { const discard = footerButton("Discard"); discard.click(); discard.click(); });
  expect(close).toHaveBeenCalledTimes(1);
  expect(put).not.toHaveBeenCalled();
});

it.each(["close", "save", "templates", "clean control"] as const)(
  "handles a hidden Project workflow draft when another settings level is selected: %s", async action => {
    const source = data({ ...board, exactReviewVersion:1, sources:{ fields:"project" } });
    const { put, close } = mount({
      ...source, can:{ ...source.can, levels:{ org:true, workspace:true, project:true } },
    });
    const level = must(root.querySelector<HTMLSelectElement>('select[aria-label="Save changes for"]'), "save level");
    const choose = (value: "workspace" | "project") => act(() => {
      level.value = value;
      level.dispatchEvent(new Event("change", { bubbles:true }));
    });
    expect(level.value).toBe("project");
    if (action !== "clean control") await check();
    await choose("workspace");
    expect(control()).toBeUndefined();

    if (action === "close") {
      await act(() => (footerButton("Cancel") ?? footerButton("Close")).click());
      expect(close).not.toHaveBeenCalled();
      expect(root.textContent).toContain("Discard your changes?");
      await act(() => footerButton("Keep editing").click());
      await choose("project");
      expect(expectControl().checked).toBe(true);
      expect(put).not.toHaveBeenCalled();
      return;
    }

    if (action === "templates") {
      expect(footerButton("Templates…").disabled).toBe(true);
      expect(footerButton("Save as template").disabled).toBe(true);
      expect(put).not.toHaveBeenCalled();
      return;
    }

    const column = must(root.querySelector<HTMLInputElement>('[aria-label="Column 1 name"]'), "column name");
    await act(() => { column.value = "New review column label"; column.dispatchEvent(new Event("input", { bubbles:true })); });
    if (action === "clean control") {
      await submit();
      expect(put).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ level:"workspace" }),
        expect.not.objectContaining({ reviewWorkflow:expect.anything() }));
    } else {
      await act(() => save()?.click());
      expect(put).not.toHaveBeenCalled();
      expect(close).not.toHaveBeenCalled();
      expect(root.textContent).toContain("Return to the project to review its unsaved workflow changes before saving here.");
      await choose("project");
      expect(expectControl().checked).toBe(true);
      expect(column.value).toBe("New review column label");
      await submit();
      expect(put).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ level:"project", projectId:"proj" }), expect.objectContaining({
        reviewWorkflow:{ reviewColumn:"review", doneColumn:"done", reviewerId:"ada", requireExactReview:true, expectedRevision:"rw1" },
      }));
    }
  },
);

it("locks the reviewed settings and target while the save is pending, then allows corrections after a refusal", async () => {
  let refuse!: (error: Error) => void;
  const put = vi.fn<BoardApi["putConfig"]>(async () => ({}))
    .mockImplementationOnce(() => new Promise((_resolve, reject) => { refuse = reject; }));
  const { close } = mount(data({ ...board, exactReviewVersion: 1 }), put);
  await check();
  await submit();
  await check();
  expect(expectControl().checked).toBe(true);
  const frozen = expectControl().closest("fieldset");
  expect(frozen?.disabled).toBe(true);
  expect(root.querySelector('[aria-label="Column 1 name"]')?.closest("fieldset")).toBe(frozen);
  expect(put.mock.calls[0]?.[1]).toMatchObject({ reviewWorkflow: { requireExactReview: true } });

  await act(async () => refuse(new Error("The board changed")));
  expect(frozen?.disabled).toBe(false);
  expect(close).not.toHaveBeenCalled();
  expect(expectControl().checked).toBe(true);
  expect(root.textContent).toContain("The board changed");
  await submit();
  expect(put).toHaveBeenCalledTimes(2);
  expect(close).toHaveBeenCalledTimes(1);
});

it("does not save an organisation-wide edit after changing the target to this project", async () => {
  const source = data({ ...board, sources: { fields: "org" } });
  const { put, close } = mount({ ...source, can: { ...source.can, levels: { org: true, workspace: true, project: true } } });
  const level = [...root.querySelectorAll("select")].find(el => Array.from(el.options).some(option => option.value === "org"));
  const column = root.querySelector<HTMLInputElement>('[aria-label="Column 1 name"]');
  if (!level || !column) throw new Error("Missing Board settings controls");
  expect(level.value).toBe("org");
  await act(() => { column.value = "Project review"; column.dispatchEvent(new Event("input", { bubbles: true })); });
  const stale = save();
  if (!stale || stale.disabled) throw new Error("Missing enabled Save");
  await act(async () => {
    level.value = "project";
    level.dispatchEvent(new Event("change", { bubbles: true }));
    stale.click();
  });
  expect(put).not.toHaveBeenCalled();
  expect(close).not.toHaveBeenCalled();
  await submit();
  expect(put).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ level: "project", projectId: "proj" }), expect.objectContaining({
    columns: expect.arrayContaining([expect.objectContaining({ id: "review", name: "Project review" })]),
  }));
  expect(close).toHaveBeenCalledTimes(1);
});

it("does not save a draft to a scope removed by a permission refresh", async () => {
  const source = data({ ...board, sources: { fields: "org" } });
  const { put, close, update } = mount({ ...source, can: { ...source.can, levels: { org: true, workspace: true, project: true } } });
  const column = root.querySelector<HTMLInputElement>('[aria-label="Column 1 name"]');
  if (!column) throw new Error("Missing editable column");
  await act(() => { column.value = "Draft review column"; column.dispatchEvent(new Event("input", { bubbles: true })); });
  expect(save()?.disabled).toBe(false);
  await act(() => update(source));
  await act(() => save()?.click());
  expect(put).not.toHaveBeenCalled();
  expect(close).not.toHaveBeenCalled();
  expect(save()?.disabled).toBe(true);
  const scope = [...root.querySelectorAll("select")].find(el => [...el.options].some(option => option.value === "project"));
  if (!scope) throw new Error("Missing settings target");
  expect(scope.value).toBe("");
  expect(column.value).toBe("Draft review column");
  await act(() => { scope.value = "project"; scope.dispatchEvent(new Event("change", { bubbles: true })); });
  await submit();
  expect(put).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ level: "project", projectId: "proj" }), expect.objectContaining({
    columns: expect.arrayContaining([expect.objectContaining({ id: "review", name: "Draft review column" })]),
  }));
});

it.each(["Save", "Close"] as const)(
  "keeps the latest shared column name when %s is activated before repaint", async action => {
    const { put, close, saved } = mount(data(board));
    const rename = root.querySelector<HTMLInputElement>('[aria-label="Column 1 name"]');
    if (!rename) throw new Error("Missing review column name");
    const name = (value: string) => {
      rename.value = value;
      rename.dispatchEvent(new Event("input", { bubbles: true }));
    };
    if (action === "Save") await act(() => name("Earlier review label"));
    const previous = footerButton(action);
    expect(previous.disabled).toBe(false);
    await act(async () => { name("Latest review label"); previous.click(); });
    expect(put).not.toHaveBeenCalled();
    expect(close).not.toHaveBeenCalled();
    expect(rename.value).toBe("Latest review label");

    if (action === "Close") {
      await act(() => footerButton("Cancel").click());
      expect(root.textContent).toContain("Discard your changes?");
      await act(() => footerButton("Keep editing").click());
      expect(rename.value).toBe("Latest review label");
    }
    await submit();
    expect(put).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ level: "project", projectId: "proj" }), {
      onboarded: true, columns: [{ id: "review", name: "Latest review label" }, { id: "done", name: "Done" }],
    });
    expect(saved).toHaveBeenCalledOnce();
    expect(close).toHaveBeenCalledOnce();
  },
);

it.each(["before composition repaints", "while the provisional name is visible"] as const)(
  "waits for the finished shared column name before saving %s", async attempt => {
    const { put, close, saved } = mount(data(board));
    const name = must(root.querySelector<HTMLInputElement>('[aria-label="Column 1 name"]'), "column name");
    const edit = (value: string) => {
      name.value = value;
      name.dispatchEvent(new Event("input", { bubbles: true }));
    };
    await act(() => edit("Earlier finished name"));
    const before = footerButton("Save");
    expect(before.disabled).toBe(false);
    await act(() => {
      name.dispatchEvent(new CompositionEvent("compositionstart", { bubbles: true }));
      if (attempt === "before composition repaints") before.click();
      edit("共同");
    });
    if (attempt === "while the provisional name is visible") await act(() => footerButton("Save").click());
    expect(put).not.toHaveBeenCalled();
    expect(close).not.toHaveBeenCalled();
    expect(footerButton("Save").disabled).toBe(true);

    const final = "共同レビュー";
    await act(() => {
      name.value = final;
      name.dispatchEvent(new CompositionEvent("compositionend", { bubbles: true }));
    });
    expect(name.value).toBe(final);
    expect(put).not.toHaveBeenCalled();
    await act(() => { const commit = footerButton("Save"); commit.click(); commit.click(); });
    expect(put).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ level: "project", projectId: "proj" }), {
      onboarded: true, columns: [{ id: "review", name: final }, { id: "done", name: "Done" }],
    });
    expect(saved).toHaveBeenCalledOnce();
    expect(close).toHaveBeenCalledOnce();
  },
);

it.each(["Save", "Close"] as const)(
  "keeps the latest Shown on cards draft when the previous %s is activated before repaint", async action => {
    const { put, close, saved } = mount(data({ ...board, fields: [
      { id: "priority", name: "Priority", type: "text" }, { id: "impact", name: "Impact", type: "text" },
    ] }));
    const firstCardField = root.querySelector<HTMLSelectElement>(".bs-card-pick select");
    if (!firstCardField) throw new Error("Missing first Shown on cards field");
    const choose = (id: string) => {
      firstCardField.value = id;
      firstCardField.dispatchEvent(new Event("change", { bubbles: true }));
    };
    if (action === "Save") await act(() => choose("priority"));
    const previous = footerButton(action);
    expect(previous.disabled).toBe(false);

    await act(async () => { choose("impact"); previous.click(); });
    expect(put).not.toHaveBeenCalled();
    expect(close).not.toHaveBeenCalled();
    expect(firstCardField.value).toBe("impact");

    if (action === "Close") {
      await act(() => footerButton("Cancel").click());
      expect(root.textContent).toContain("Discard your changes?");
      await act(() => footerButton("Keep editing").click());
      expect(firstCardField.value).toBe("impact");
    }
    await submit();
    expect(put).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ level: "project", projectId: "proj" }), {
      onboarded: true, cardFields: ["impact"],
    });
    expect(saved).toHaveBeenCalledOnce();
    expect(close).toHaveBeenCalledOnce();
  },
);

it("keeps fields added by a teammate while an admin is changing only a column", async () => {
  const { put, update } = mount(data(board));
  const rename = [...root.querySelectorAll<HTMLInputElement>("input")].find(input => input.value === "Review");
  if (!rename) throw new Error("Missing review column name");
  await act(() => { rename.value = "Ready to review"; rename.dispatchEvent(new Event("input", { bubbles: true })); });
  await act(() => update(data({ ...board, fields: [{ id: "priority", name: "Priority", type: "text" }], cardFields: ["priority"] })));
  await submit();
  expect(put).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ level: "project" }), {
    onboarded: true, columns: [{ id: "review", name: "Ready to review" }, { id: "done", name: "Done" }],
  });
});

it("does not overwrite newer shared columns that changed while the local draft was open", async () => {
  const { put, update } = mount(data(board));
  const rename = [...root.querySelectorAll<HTMLInputElement>("input")].find(input => input.value === "Review");
  if (!rename) throw new Error("Missing review column name");
  await act(() => { rename.value = "My review label"; rename.dispatchEvent(new Event("input", { bubbles: true })); });
  await act(() => update(data({ ...board, columns: [{ id: "review", name: "Team review label" }, { id: "done", name: "Done" }] })));
  await submit();
  expect(put).not.toHaveBeenCalled();
  expect(rename.value).toBe("My review label");
  expect(root.textContent).toContain("Columns changed since you opened settings.");
});

const label = (from: string, to: string) => act(() => {
  const input = must([...root.querySelectorAll<HTMLInputElement>(".bs-in")].find(i => i.value === from), from);
  input.value = to;
  input.dispatchEvent(new Event("input", { bubbles: true }));
});
const refusal = (conflicts: Record<string, unknown>) => {
  const field = Object.keys(conflicts)[0] ?? "";
  return Object.assign(new Error("A teammate changed these settings"), { code: "conflict", detail: { reason: "field_conflict", field, current: conflicts[field], conflicts } });
};
const theirs = [{ id: "review", name: "Review" }, { id: "legal", name: "Legal" }, { id: "done", name: "Done" }];

it("says what the columns were when the draft was started, and nothing of a level it cannot see", async () => {
  const levels = { project: true, workspace: true, org: false };
  const at = (sources: Record<string, string>) => ({ ...data({ ...board, reviewWorkflow: undefined, sources }), can: { write: true, delete: true, columns: true, levels } });
  mount(at({ columns: "workspace", fields: "workspace" }));
  await label("Done", "Shipped");
  await submit();
  expect(bases).toEqual([{ columns: board.columns }]);
  await act(() => render(null, root));
  // The project has its own columns. Those of the workspace are not on the screen, so nothing is claimed about them.
  mount(at({ columns: "project", fields: "workspace" }));
  await label("Done", "Shipped");
  await submit();
  expect(bases[1]).toEqual({});
});

it("keeps the draft when the portal has a teammate's newer columns, shows them, and saves over them only once they were seen", async () => {
  const put = vi.fn(async (_t: unknown, _v: Record<string, unknown>): Promise<unknown> => ({})).mockRejectedValueOnce(refusal({ columns: theirs }));
  const { close, update } = mount(data(board), put);
  await label("Done", "Shipped");
  await submit();
  expect(close).not.toHaveBeenCalled();
  expect([...root.querySelectorAll<HTMLInputElement>(".bs-in")].map(i => i.value)).toEqual(["Review", "Shipped"]);
  const alert = must(root.querySelector('.bs-problems[role="alert"]'), "the note");
  expect(alert.textContent).toContain("Columns changed since you opened settings. Now: Review, Legal, Done");
  expect(alert.textContent).toContain("Save again");
  // The board reads them a moment later: that is the change already shown, not another one.
  await act(() => update(data({ ...board, columns: theirs })));
  await submit();
  expect(bases).toEqual([{ columns: board.columns }, { columns: theirs }]);
  expect(put.mock.calls[1]?.[1].columns).toEqual([{ id: "review", name: "Review" }, { id: "done", name: "Shipped" }]);
  expect(close).toHaveBeenCalledOnce();
});

it("saves again after a refusal even while the board still shows the older columns", async () => {
  const put = vi.fn(async (_t: unknown, _v: Record<string, unknown>): Promise<unknown> => ({})).mockRejectedValueOnce(refusal({ columns: theirs }));
  const { close } = mount(data(board), put);
  await label("Done", "Shipped");
  await submit();
  await submit();
  expect(bases[1]).toEqual({ columns: theirs });
  expect(close).toHaveBeenCalledOnce();
});

it("lets a person save over newer columns that the board showed, once they were told", async () => {
  const { put, update } = mount(data(board));
  await label("Done", "Shipped");
  await act(() => update(data({ ...board, columns: theirs })));
  await submit();
  expect(put).not.toHaveBeenCalled();
  await submit();
  expect(put).toHaveBeenCalledOnce();
  expect(bases).toEqual([{ columns: theirs }]);
});

it("does not reinstate the old reviewer when saving an unrelated column label", async () => {
  const { put, update } = mount(data(board));
  const column = root.querySelector<HTMLInputElement>('[aria-label="Column 1 name"]');
  if (!column) throw new Error("Missing editable review column");
  await act(() => {
    column.value = "Ready to review";
    column.dispatchEvent(new Event("input", { bubbles: true }));
  });
  await act(() => update(data({ ...board, reviewWorkflow: { ...board.reviewWorkflow, reviewerId: "bea", revision: "rw2" } })));
  await submit();
  expect(put).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ level: "project" }), {
    onboarded: true, columns: [{ id: "review", name: "Ready to review" }, { id: "done", name: "Done" }],
  });
});

it("keeps a workflow draft without overwriting a teammate's newly assigned reviewer", async () => {
  const supported: BoardData["board"] = { ...board, exactReviewVersion: 1 };
  const { put, close, update } = mount(data(supported));
  await check();
  await act(() => update(data({ ...supported, reviewWorkflow: { ...board.reviewWorkflow, reviewerId: "bea", revision: "rw2" } })));
  await submit();
  expect(put).not.toHaveBeenCalled();
  expect(close).not.toHaveBeenCalled();
  expect(expectControl().checked).toBe(true);
  expect(root.textContent).toContain("The review workflow changed since you opened settings.");
});

it.each(["finished change", "reserved name", "unfinished composition"] as const)(
  "stages only the latest valid completed shared field: %s", async scenario => {
    const { put } = mount(data(board));
    const find = (label: string, container: ParentNode) =>
      must([...container.querySelectorAll<HTMLButtonElement>("button")].find(button => button.textContent?.trim() === label), label);
    await act(() => find("Add field", root).click());
    const dialog = () => root.querySelector<HTMLElement>('[aria-label="Add a field"]');
    const name = must(must(dialog(), "dialog").querySelector<HTMLInputElement>("#fe-name"), "name input");
    const edit = (s: string) => { name.value = s; name.dispatchEvent(new Event("input", { bubbles: true })); };
    await act(() => edit("Review notes"));
    const done = find("Add field", must(dialog(), "dialog"));
    const final = "Joint release review";
    await act(() => {
      if (scenario === "unfinished composition") name.dispatchEvent(new CompositionEvent("compositionstart", { bubbles: true }));
      edit(scenario === "reserved name" ? "Status" : scenario === "unfinished composition" ? "共同" : final);
      done.click();
      done.click();
    });
    expect(put).not.toHaveBeenCalled();
    if (scenario === "reserved name") {
      expect(dialog()).not.toBeNull();
      expect(dialog()?.textContent).toContain("already built in");
      expect(done.disabled).toBe(true);
      return;
    }
    if (scenario === "unfinished composition") {
      expect(dialog()).not.toBeNull();
      expect(done.disabled).toBe(true);
      await act(() => {
        name.value = final;
        name.dispatchEvent(new CompositionEvent("compositionend", { bubbles: true }));
      });
      await act(() => done.click());
    }
    expect(dialog()).toBeNull();
    expect(root.querySelectorAll('button[aria-label="Edit Joint release review"]')).toHaveLength(1);
    expect(root.querySelector('button[aria-label="Edit Review notes"]')).toBeNull();
    await submit();
    expect(put).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ level: "project", projectId: "proj" }),
      expect.objectContaining({ fields: [expect.objectContaining({ name: final })] }));
  },
);

it.each([
  { change: "Hide on cards and sheet", footer: "Save", initiallyHidden: false, ids: ["impact", "priority"], hidden: true },
  { change: "Show again", footer: "Close", initiallyHidden: true, ids: ["impact", "priority"], hidden: false },
  { change: "Move down", footer: "Save", initiallyHidden: false, ids: ["priority", "impact"], hidden: false },
] as const)(
  "keeps the latest shared custom field draft when $change is followed by an old $footer", async mode => {
    const { put, close, saved } = mount(data({ ...board, fields: [
      { id: "impact", name: "Impact", type: "text", ...(mode.initiallyHidden ? { hidden: true } : {}) },
      { id: "priority", name: "Priority", type: "text" },
    ] }));
    if (mode.footer === "Save") {
      const rename = must(root.querySelector<HTMLInputElement>('[aria-label="Column 1 name"]'), "column name");
      await act(() => { rename.value = "Draft review label"; rename.dispatchEvent(new Event("input", { bubbles: true })); });
    }
    const previous = footerButton(mode.footer);
    // The move, hide and remove actions live in the field row's More menu.
    await act(() => must(root.querySelector<HTMLButtonElement>('button[aria-label="More for Impact"]'), "More for Impact").click());
    const field = must([...document.querySelectorAll<HTMLButtonElement>('[role="menuitem"]')].find(b => b.textContent?.trim() === mode.change), mode.change);
    expect(previous.disabled).toBe(false);
    expect(field.disabled).toBe(false);
    await act(async () => { field.click(); previous.click(); });
    expect(put).not.toHaveBeenCalled();
    expect(close).not.toHaveBeenCalled();
    const fieldRows = () => [...root.querySelectorAll(".bs-list .bs-name")];
    const expectDraft = () => {
      expect(fieldRows().map(row => row.querySelector(".n")?.textContent)).toEqual(mode.ids.map(id => id === "impact" ? "Impact" : "Priority"));
      const impact = must([...root.querySelectorAll(".bs-list .bs-name")].find(row => row.querySelector(".n")?.textContent === "Impact"), "Impact row");
      expect(impact.textContent?.includes("Hidden")).toBe(mode.hidden);
    };
    expectDraft();

    if (mode.footer === "Close") {
      await act(() => footerButton("Cancel").click());
      expect(root.textContent).toContain("Discard your changes?");
      await act(() => footerButton("Keep editing").click());
      expectDraft();
    }
    await submit();
    const fields = mode.ids.map(id => expect.objectContaining(id === "impact" && mode.hidden ? { id, hidden: true } : { id }));
    expect(put).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ level: "project", projectId: "proj" }), {
      onboarded: true, fields,
      ...(mode.footer === "Save" ? { columns: [{ id: "review", name:"Draft review label" }, { id: "done", name: "Done" }] } : {}),
    });
    const sent = put.mock.calls[0]?.[1].fields as { id: string; hidden?: boolean }[];
    expect(!!sent.find(field => field.id === "impact")?.hidden).toBe(mode.hidden);
    expect(saved).toHaveBeenCalledOnce();
    expect(close).toHaveBeenCalledOnce();
  },
);

it("says where a column went after Move down, and what First and Second are of", async () => {
  mount(data(board));
  const said = [...root.querySelectorAll('.sr-only[role="status"]')].at(-1);
  expect(said?.textContent).toBe("");
  const more = must(root.querySelector<HTMLButtonElement>('button[aria-label="More for Review"]'), "column menu");
  await act(() => { more.focus(); more.click(); });
  await act(() => must([...document.querySelectorAll<HTMLElement>('[role="menuitem"]')].find(m => m.textContent === "Move down"), "Move down").click());
  expect(said?.textContent).toBe("Review is 2 of 2 now.");
  const first = [...root.querySelectorAll("label")].find(l => l.textContent === "First");
  expect(first?.closest('[role="group"]')?.getAttribute("aria-label")).toBe("Shown on cards");
});
