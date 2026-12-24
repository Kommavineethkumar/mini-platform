// @vitest-environment happy-dom
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, expect, it, vi } from "vitest";
import { NameDialog } from "./sections/dialogs";
const must = <T,>(v: T | null | undefined, what = "value"): T => { if (v == null) throw new Error(`missing ${what}`); return v; };

const root = document.createElement("div");
document.body.append(root);
afterEach(() => render(null, root));

const button = (label: string) => must([...root.querySelectorAll("button")].find(b => b.textContent?.trim() === label), `button ${label}`);
async function mount(onSubmit: (value: { name:string; slug:string }) => Promise<boolean>, onClose = vi.fn()) {
  await act(() => render(h(NameDialog, { title:"New workspace", confirmLabel:"Create workspace", onSubmit, onClose }), root));
  const name = must(root.querySelector<HTMLInputElement>("input"), "name input");
  await act(() => { name.value = "Design team"; name.dispatchEvent(new Event("input", { bubbles:true })); });
  return { name, onClose };
}

it("keeps the exact workspace name pending and dispatches only once", async () => {
  let finish!: (value: boolean) => void;
  const result = new Promise<boolean>(resolve => { finish = resolve; });
  const submit = vi.fn(() => result);
  const { name, onClose } = await mount(submit);
  try {
    await act(() => {
      name.dispatchEvent(new KeyboardEvent("keydown", { key:"Enter", bubbles:true }));
      button("Create workspace").click();
    });
    expect(submit.mock.calls).toEqual([[{ name:"Design team", slug:"design-team" }]]);
    expect(name.disabled).toBe(true);
    expect(button("Cancel").disabled).toBe(true);
    expect(onClose).not.toHaveBeenCalled();
  } finally { await act(async () => { finish(true); await result; }); }
  expect(onClose).toHaveBeenCalledTimes(1);
});

it("retires a workspace name review immediately on Cancel", async () => {
  const submit = vi.fn(async () => true);
  const { name, onClose } = await mount(submit);
  name.focus();
  const create = button("Create workspace");
  await act(() => {
    button("Cancel").click();
    create.click();
    name.dispatchEvent(new KeyboardEvent("keydown", { key:"Enter", bubbles:true }));
  });
  expect(submit, "Canceled name dialog must ignore the old Create controls").not.toHaveBeenCalled();
  expect(onClose).toHaveBeenCalledTimes(1);
  await act(() => render(null, root));
  const fresh = await mount(submit);
  await act(() => {
    fresh.name.value = "Research team";
    fresh.name.dispatchEvent(new Event("input", { bubbles:true }));
    button("Create workspace").click();
  });
  expect(submit).toHaveBeenCalledExactlyOnceWith({ name: "Research team", slug: "research-team" });
  await vi.waitFor(() => expect(fresh.onClose).toHaveBeenCalledTimes(1));
});

it("keeps the reviewed name when the submit result is unconfirmed", async () => {
  const submit = vi.fn(async () => { throw new Error("Missing reply"); });
  const { name, onClose } = await mount(submit);
  await act(() => button("Create workspace").click());
  await vi.waitFor(() => expect(root.querySelector('[role="alert"]')?.textContent).toContain("Check the list before trying again"));
  expect(name.value).toBe("Design team");
  expect(name.disabled).toBe(false);
  expect(onClose).not.toHaveBeenCalled();
  expect(submit).toHaveBeenCalledTimes(1);
});

it.skipIf(!process.env.MINI_P196_URL)("creates one workspace on the disposable Portal", async () => {
  const base = new URL(must(process.env.MINI_P196_URL, "MINI_P196_URL"));
  expect(base.origin).toBe(`http://127.0.0.1:${base.port}`);
  expect(base.pathname).toBe("/portal/v1");
  const { MINI_P196_ADMIN:admin, MINI_P196_ORG:org } = process.env;
  if (!admin || !org) throw new Error("Missing disposable Portal fixture values");
  const submit = vi.fn(async (value: {name:string; slug:string}) => {
    const response = await fetch(`${base.href}/orgs/${encodeURIComponent(org)}/workspaces`, {
      method:"POST", headers:{ Authorization:`Bearer ${admin}`, "Content-Type":"application/json" },
      body:JSON.stringify(value), signal:AbortSignal.timeout(3000),
    });
    if (!response.ok) throw new Error(`Workspace fixture returned ${response.status}`);
    return true;
  });
  const { name, onClose } = await mount(submit);
  await act(() => {
    name.dispatchEvent(new KeyboardEvent("keydown", { key:"Enter", bubbles:true }));
    button("Create workspace").click();
  });
  await vi.waitFor(() => expect(onClose).toHaveBeenCalledTimes(1));
  expect(submit).toHaveBeenCalledExactlyOnceWith({ name:"Design team", slug:"design-team" });
});

it("uses the latest workspace name and short name before repaint", async () => {
  const submit = vi.fn(async () => false);
  const { name } = await mount(submit);
  const slug = root.querySelectorAll<HTMLInputElement>("input")[1];
  if (!slug) throw new Error("Missing workspace link field");
  await act(() => {
    slug.value = "MY-LINK";
    slug.dispatchEvent(new Event("input", { bubbles: true }));
    name.value = "Research team";
    name.dispatchEvent(new Event("input", { bubbles: true }));
    name.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
  });
  expect(submit).toHaveBeenCalledExactlyOnceWith({ name: "Research team", slug: "my-link" });
});


it.each(["name", "slug"] as const)("waits for the finished workspace %s before creating it", async field => {
  const submit = vi.fn(async () => false);
  const { name } = await mount(submit);
  const slug = must(root.querySelectorAll<HTMLInputElement>("input")[1], "slug input");
  const input = field === "name" ? name : slug;
  const save = button("Create workspace");
  await act(() => {
    input.dispatchEvent(new CompositionEvent("compositionstart", { bubbles: true }));
    input.value = field === "name" ? "Partial team" : "partial-link";
    input.dispatchEvent(new Event("input", { bubbles: true }));
    save.click();
    name.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
  });
  expect(submit, "unfinished workspace identities must not be submitted").not.toHaveBeenCalled();
  expect(save.disabled).toBe(true);
  await act(() => {
    input.value = field === "name" ? "共同 Design team" : "FINAL-LINK";
    input.dispatchEvent(new CompositionEvent("compositionend", { bubbles: true }));
  });
  expect(submit).not.toHaveBeenCalled();
  await act(() => { save.click(); save.click(); });
  expect(submit).toHaveBeenCalledExactlyOnceWith(field === "name"
    ? { name: "共同 Design team", slug: "design-team" } : { name: "Design team", slug: "final-link" });
});

it("asks before Escape drops a name that was typed, and Discard retires the review", async () => {
  const submit = vi.fn(async () => true);
  const { name, onClose } = await mount(submit);
  const pressEscape = () => act(() => { name.dispatchEvent(new KeyboardEvent("keydown", { key:"Escape", bubbles:true })); });
  await pressEscape();
  expect(onClose).not.toHaveBeenCalled();
  expect(document.body.textContent).toContain("Leave without saving?");
  await act(() => button("Keep editing").click());
  expect(name.value).toBe("Design team");
  await pressEscape();
  await act(() => button("Discard").click());
  await vi.waitFor(() => expect(onClose).toHaveBeenCalledTimes(1));
  await act(() => button("Create workspace").click());
  expect(submit).not.toHaveBeenCalled();
});
