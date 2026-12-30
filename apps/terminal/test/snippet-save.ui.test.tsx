// @vitest-environment happy-dom
import { render } from "preact";
import { act } from "preact/test-utils";
import { expect, it, vi } from "vitest";
import { SnippetPicker } from "../src/SnippetPicker";

it.each(["cancel", "save"] as const)("honors %s for the active Terminal snippet draft", async action => {
  const root = document.body.appendChild(document.createElement("div"));
  const onSave = vi.fn(), onPick = vi.fn();
  try {
    await act(() => render(<SnippetPicker snippets={[]} ended={false} draft="fixture text" onSave={onSave} onPick={onPick} onClose={() => {}} />, root));
    const form = root.querySelector("form")!;
    const name = form.querySelector("input.inp") as HTMLInputElement;
    const text = form.querySelector("textarea")!;
    const emitInput = (field: HTMLInputElement | HTMLTextAreaElement, value: string) => {
      field.value = value;
      field.dispatchEvent(new Event("input", { bubbles: true }));
    };
    const submit = () => form.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
    await act(() => emitInput(name, "Earlier name"));
    await act(() => {
      if (action === "cancel") [...form.querySelectorAll("button")].find(button => button.textContent === "Cancel")!.click();
      else { emitInput(name, "Latest name"); emitInput(text, "Latest fixture text"); }
      submit(); submit();
    });
    if (action === "cancel") expect(onSave).not.toHaveBeenCalled();
    else expect(onSave).toHaveBeenCalledExactlyOnceWith([{ id: expect.any(String), name: "Latest name", text: "Latest fixture text", run: false }]);
    expect(onPick).not.toHaveBeenCalled();
  } finally {
    await act(() => render(null, root));
    root.remove();
  }
});

it("does not restore a previously deleted snippet when deleting a second one before repaint", async () => {
  const root = document.body.appendChild(document.createElement("div"));
  const onSave = vi.fn(), onPick = vi.fn();
  const snippets = [
    { id: "first", name: "First fixture", text: "first fixture text", run: false },
    { id: "second", name: "Second fixture", text: "second fixture text", run: false },
    { id: "third", name: "Third fixture", text: "third fixture text", run: false },
  ];
  try {
    await act(() => render(<SnippetPicker snippets={snippets} ended={false} onSave={onSave} onPick={onPick} onClose={() => {}} />, root));
    const row = (name: string) => {
      const option = [...root.querySelectorAll<HTMLElement>('[role="option"]')].find(row => row.textContent?.includes(name));
      const remove = [...(option?.querySelectorAll("button") ?? [])].find(b => b.textContent?.trim() === "Delete");
      if (!option || !remove) throw new Error(`Missing snippet: ${name}`);
      return { option, remove };
    };
    const first = row("First fixture"), second = row("Second fixture");
    await act(() => {
      first.remove.click(); first.remove.click();
      second.remove.click();
      first.option.click();
    });
    expect(onSave.mock.calls).toEqual([[snippets.slice(1)], [snippets.slice(2)]]);
    expect(onPick).not.toHaveBeenCalled();
  } finally {
    await act(() => render(null, root));
    root.remove();
  }
});

it.each(["name", "command"] as const)("keeps unfinished Terminal snippet %s private until Save", async fieldName => {
  const root = document.body.appendChild(document.createElement("div"));
  const onSave = vi.fn(), onPick = vi.fn();
  try {
    await act(() => render(<SnippetPicker snippets={[]} ended={false} draft="Fixture command" onSave={onSave} onPick={onPick} onClose={() => {}} />, root));
    const form = root.querySelector("form");
    if (!form) throw new Error("Missing snippet form");
    const name = form.querySelector<HTMLInputElement>("input.inp");
    const field = fieldName === "name" ? name : form.querySelector("textarea");
    if (!name || !field) throw new Error("Missing snippet field");
    await act(() => { name.value = "Fixture name"; name.dispatchEvent(new Event("input", { bubbles: true })); });
    const submit = () => form.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
    await act(() => {
      field.dispatchEvent(new Event("compositionstart", { bubbles: true }));
      field.value = "確";
      field.dispatchEvent(new Event("input", { bubbles: true }));
      submit();
    });
    expect(onSave).not.toHaveBeenCalled();
    await act(() => {
      field.value = "確定";
      field.dispatchEvent(new Event("compositionend", { bubbles: true }));
      submit(); submit();
    });
    expect(onSave).toHaveBeenCalledExactlyOnceWith([{
      id: expect.any(String), name: fieldName === "name" ? "確定" : "Fixture name",
      text: fieldName === "command" ? "確定" : "Fixture command", run: false,
    }]);
    expect(onPick).not.toHaveBeenCalled();
  } finally {
    await act(() => render(null, root));
    root.remove();
  }
});

const write = (field: HTMLInputElement | HTMLTextAreaElement, value: string) => { field.value = value; field.dispatchEvent(new Event("input", { bubbles: true })); };
const must = <T,>(v: T | null | undefined): T => { if (v == null) throw new Error("not on the page"); return v; };
const send = (root: Element) => must(root.querySelector("form")).dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));

it("has what was typed in its form again when it could not be kept", async () => {
  const root = document.body.appendChild(document.createElement("div"));
  let kept = false;
  const onSave = vi.fn(async () => kept);
  try {
    await act(() => render(<SnippetPicker snippets={[]} ended={false} draft="make deploy" onSave={onSave} onPick={() => {}} onClose={() => {}} />, root));
    await act(() => write(must(root.querySelector<HTMLInputElement>("form input.inp")), "Deploy"));
    await act(async () => { send(root); await Promise.resolve(); await Promise.resolve(); });
    expect([root.querySelector<HTMLInputElement>("form input.inp")?.value, root.querySelector("textarea")?.value]).toEqual(["Deploy", "make deploy"]);
    kept = true;
    await act(async () => { send(root); await Promise.resolve(); await Promise.resolve(); });
    expect([root.querySelector("form"), onSave.mock.calls.length]).toEqual([null, 2]);
  } finally { await act(() => render(null, root)); root.remove(); }
});

it("saves no snippet that would come back cut, and says so", async () => {
  const root = document.body.appendChild(document.createElement("div")), onSave = vi.fn();
  const many = Array.from({ length: 200 }, (_, i) => ({ id: `s${i}`, name: `Snippet ${i}`, text: "x", run: false }));
  try {
    await act(() => render(<SnippetPicker snippets={[]} ended={false} draft={"x".repeat(8193)} onSave={onSave} onPick={() => {}} onClose={() => {}} />, root));
    await act(() => write(must(root.querySelector<HTMLInputElement>("form input.inp")), "Long"));
    await act(() => { send(root); });
    expect(onSave).not.toHaveBeenCalled();
    expect(root.querySelector("form [role=alert]")?.textContent).toContain("8,192 characters at most");
    await act(() => render(<SnippetPicker key="2" snippets={many} ended={false} draft="make" onSave={onSave} onPick={() => {}} onClose={() => {}} />, root));
    expect(root.querySelector("form [role=alert]")?.textContent).toContain("You have 200 snippets");
  } finally { await act(() => render(null, root)); root.remove(); }
});
