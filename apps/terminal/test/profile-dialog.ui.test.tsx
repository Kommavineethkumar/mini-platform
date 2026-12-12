// @vitest-environment happy-dom
import { render } from "preact";
import { act } from "preact/test-utils";
import { expect, it, vi } from "vitest";
import { ProfileDialog } from "../src/ProfileDialog";

it("keeps Terminal profile edits open when saving fails and retries only when asked", async () => {
  const root = document.body.appendChild(document.createElement("div"));
  let reject!: (reason: Error) => void;
  const pending = new Promise<void>((_, no) => { reject = no; });
  void pending.catch(() => {});
  const save = vi.fn().mockReturnValueOnce(pending).mockResolvedValueOnce(undefined);
  const close = vi.fn();
  const profile = { id: "fixture", name: "Initial profile", shell: "", args: [], cwd: "", env: {}, scheme: "" as const };
  const button = (label: string) => [...root.querySelectorAll("button")].find(b => b.textContent?.trim() === label);
  try {
    await act(() => render(<ProfileDialog profiles={[profile]} onSave={save} onClose={close} />, root));
    await act(() => button("Edit")?.click());
    const name = root.querySelector<HTMLInputElement>('input[placeholder="Node REPL"]');
    if (!name) throw new Error("Missing profile name");
    await act(() => { name.value = "Edited profile"; name.dispatchEvent(new Event("input", { bubbles: true })); button("Keep")?.click(); });
    const first = button("Save");
    await act(() => { first?.click(); first?.click(); });
    expect(save).toHaveBeenCalledExactlyOnceWith([{ ...profile, name: "Edited profile" }]);
    expect(close).not.toHaveBeenCalled();
    await act(async () => { reject(new Error("Fixture storage unavailable")); await pending.catch(() => {}); });
    expect(root.textContent).toContain("Couldn’t save Terminal profiles");
    expect(root.textContent).toContain("Edited profile");
    expect(close).not.toHaveBeenCalled();
    await act(async () => button("Save")?.click());
    expect(save).toHaveBeenCalledTimes(2);
    expect(close).toHaveBeenCalledOnce();
  } finally {
    reject(new Error("Fixture cleanup"));
    await act(() => render(null, root));
    root.remove();
  }
});

it("keeps the final composed profile arguments without waiting for another input event", async () => {
  const root = document.body.appendChild(document.createElement("div"));
  const onSave = vi.fn();
  const profile = { id: "fixture", name: "Fixture profile", shell: "", args: [], cwd: "", env: {}, scheme: "" as const };
  const button = (label: string) => {
    const el = [...document.querySelectorAll("button")].find(b => b.textContent?.trim() === label);
    if (!el) throw new Error(`Missing profile control: ${label}`);
    return el;
  };
  try {
    await act(() => render(<ProfileDialog profiles={[profile]} onSave={onSave} onClose={() => {}} />, root));
    await act(() => button("Edit").click());
    const args = document.querySelector<HTMLInputElement>('input[placeholder="-l"]');
    if (!args) throw new Error("Missing arguments");
    const type = (value: string) => { args.value = value; args.dispatchEvent(new Event("input", { bubbles: true })); };
    await act(() => {
      args.dispatchEvent(new Event("compositionstart", { bubbles: true }));
      type("と");
      button("Keep").click();
    });
    expect(document.body.contains(args)).toBe(true);
    expect(onSave).not.toHaveBeenCalled();
    await act(() => {
      args.value = '"東京 駅"';
      args.dispatchEvent(new CompositionEvent("compositionend", { bubbles: true, data: "東京 駅" }));
      button("Keep").click();
    });
    await act(() => button("Save").click());
    expect(onSave).toHaveBeenCalledExactlyOnceWith([{ ...profile, args: ["東京 駅"] }]);
  } finally {
    await act(() => render(null, root));
    root.remove();
  }
});

it("keeps the latest profile fields even when Keep is pressed before repaint", async () => {
  const root = document.body.appendChild(document.createElement("div"));
  const onSave = vi.fn();
  const profile = { id: "fixture", name: "Old fixture", shell: "old-program", args: [], cwd: "", env: {}, scheme: "" as const };
  const button = (label: string) => {
    const el = [...document.querySelectorAll("button")].find(b => b.textContent?.trim() === label);
    if (!el) throw new Error(`Missing profile control: ${label}`);
    return el;
  };
  const type = (placeholder: string, text: string) => {
    const input = [...document.querySelectorAll<HTMLInputElement | HTMLTextAreaElement>("input, textarea")]
      .find(el => el.placeholder === placeholder);
    if (!input) throw new Error(`Missing profile field: ${placeholder}`);
    input.value = text;
    input.dispatchEvent(new Event("input", { bubbles: true }));
  };
  try {
    await act(() => render(<ProfileDialog profiles={[profile]} onSave={onSave} onClose={() => {}} />, root));
    await act(() => button("Edit").click());
    await act(() => {
      type("Node REPL", "Reviewed fixture");
      type("Empty for your login shell, or e.g. fish, /usr/local/bin/bash, node", "fixture-program");
      type("-l", '--name "synthetic value"');
      type("NODE_ENV=development (one per line)", "FIXTURE_MODE=sample");
      const keep = button("Keep"); keep.click(); keep.click();
    });
    await act(() => button("Save").click());
    expect(onSave).toHaveBeenCalledExactlyOnceWith([{
      ...profile, name: "Reviewed fixture", shell: "fixture-program", args: ["--name", "synthetic value"], env: { FIXTURE_MODE: "sample" },
    }]);
  } finally {
    await act(() => render(null, root));
    root.remove();
  }
});

it.each(["cancel", "keep removal"] as const)("does not save a stale Terminal profile list after %s", async action => {
  const root = document.body.appendChild(document.createElement("div"));
  const onSave = vi.fn(), onClose = vi.fn();
  const profile = { id: "fixture", name: "Fixture profile", shell: "", args: [], cwd: "", env: {}, scheme: "" as const };
  const button = (label: string) => {
    const el = [...document.querySelectorAll("button")].find(b => b.textContent?.trim() === label);
    if (!el) throw new Error(`Missing profile control: ${label}`);
    return el;
  };
  try {
    await act(() => render(<ProfileDialog profiles={[profile]} onSave={onSave} onClose={onClose} />, root));
    await act(() => {
      const save = button("Save");
      button(action === "cancel" ? "Cancel" : "Delete").click();
      save.click(); save.click();
    });
    expect(onClose).toHaveBeenCalledTimes(1);
    if (action === "cancel") expect(onSave).not.toHaveBeenCalled();
    else expect(onSave).toHaveBeenCalledExactlyOnceWith([]);
  } finally {
    await act(() => render(null, root));
    root.remove();
  }
});

it("does not let stale row controls reopen a deleted profile or change which profile is being edited", async () => {
  const root = document.body.appendChild(document.createElement("div"));
  const onSave = vi.fn();
  const one = { id: "first", name: "Delete fixture", shell: "", args: [], cwd: "", env: {}, scheme: "" as const };
  const two = { ...one, id: "second", name: "Edit fixture" };
  const three = { ...one, id: "third", name: "Other fixture" };
  const control = (scope: ParentNode, name: string) => [...scope.querySelectorAll("button")].find(b => b.textContent?.trim() === name) as HTMLButtonElement;
  const row = (name: string) => [...root.querySelectorAll(".prow")].find(r => r.querySelector("b")?.textContent === name) as HTMLElement;
  try {
    await act(() => render(<ProfileDialog profiles={[one, two, three]} onSave={onSave} onClose={() => {}} />, root));
    const deleted = row(one.name);
    await act(() => { control(deleted, "Delete").click(); control(deleted, "Edit").click(); });
    expect(row(one.name)).toBeUndefined();
    expect(root.querySelector('input[placeholder="Node REPL"]')).toBeNull();

    const edit = control(row(two.name), "Edit");
    const otherEdit = control(row(three.name), "Edit");
    const otherDelete = control(row(three.name), "Delete");
    await act(() => { edit.click(); otherEdit.click(); otherDelete.click(); });
    expect(root.querySelector<HTMLInputElement>('input[placeholder="Node REPL"]')?.value).toBe(two.name);
    await act(() => control(root, "Keep").click());
    await act(() => control(root, "Save").click());
    expect(onSave).toHaveBeenCalledExactlyOnceWith([two, three]);
  } finally {
    await act(() => render(null, root));
    root.remove();
  }
});

it("saves an SSH host as a profile that shares one connection", async () => {
  const root = document.body.appendChild(document.createElement("div"));
  const onSave = vi.fn();
  const button = (label: string) => {
    const el = [...document.querySelectorAll("button")].find(b => b.textContent?.trim() === label);
    if (!el) throw new Error(`Missing profile control: ${label}`);
    return el;
  };
  const type = (placeholder: string, text: string) => {
    const input = document.querySelector<HTMLInputElement>(`input[placeholder="${placeholder}"]`);
    if (!input) throw new Error(`Missing profile field: ${placeholder}`);
    input.value = text;
    input.dispatchEvent(new Event("input", { bubbles: true }));
  };
  try {
    await act(() => render(<ProfileDialog profiles={[]} onSave={onSave} onClose={() => {}} />, root));
    await act(() => button("New SSH host").click());
    await act(() => type("Build server", "Build box"));
    await act(() => type("deploy@build.example.com, or a name from your ssh config", "-oProxyCommand=x"));
    expect(root.textContent).toContain("not starting with a dash");
    expect(button("Keep").hasAttribute("disabled")).toBe(true);
    await act(() => type("deploy@build.example.com, or a name from your ssh config", "deploy@build.example.com"));
    await act(() => button("Keep").click());
    await act(() => button("Save").click());
    const saved = onSave.mock.calls[0]?.[0]?.[0];
    expect(saved).toMatchObject({ name: "Build box", shell: "ssh", cwd: "" });
    expect(saved?.args).toContain("ControlMaster=auto");
    expect(saved.args.at(-1)).toBe("deploy@build.example.com");
  } finally {
    render(null, root);
    root.remove();
  }
});

it("keeps empty, quoted and backslash arguments when renaming a Terminal profile", async () => {
  const root = document.body.appendChild(document.createElement("div"));
  const onSave = vi.fn();
  const profile = {
    id: "argv-fixture", name: "Fixture", shell: "fixture-program",
    args: ["", "plain", '"quoted"', "'literal'", "C:\\Fixture Folder\\", 'two "words"'],
    cwd: "", env: {}, scheme: "" as const,
  };
  const click = (label: string) => {
    const control = [...root.querySelectorAll("button")].find(b => b.textContent?.trim() === label);
    if (!control) throw new Error(`Missing profile control: ${label}`);
    return control.click();
  };
  try {
    await act(() => render(<ProfileDialog profiles={[profile]} onSave={onSave} onClose={() => {}} />, root));
    await act(() => click("Edit"));
    const name = root.querySelector<HTMLInputElement>('input[placeholder="Node REPL"]');
    if (!name) throw new Error("Missing profile name");
    await act(() => {
      name.value = "Renamed fixture";
      name.dispatchEvent(new Event("input", { bubbles: true }));
      click("Keep");
    });
    await act(() => click("Save"));
    expect(onSave).toHaveBeenCalledExactlyOnceWith([{ ...profile, name: "Renamed fixture" }]);
  } finally {
    await act(() => render(null, root));
    root.remove();
  }
});

it("keeps literal spaces and equals signs in Terminal profile environment values", async () => {
  const root = document.body.appendChild(document.createElement("div"));
  const onSave = vi.fn();
  const profile = { id: "env-fixture", name: "Fixture", shell: "fixture-program", args: [], cwd: "",
    env: { SAMPLE: "  value=with spaces  ", BLANK: "", PADDING: "  " }, scheme: "" as const };
  const click = (label: string) => {
    const control = [...root.querySelectorAll("button")].find(b => b.textContent?.trim() === label);
    if (!control) throw new Error(`Missing profile control: ${label}`);
    control.click();
  };
  try {
    await act(() => render(<ProfileDialog profiles={[profile]} onSave={onSave} onClose={() => {}} />, root));
    await act(() => click("Edit"));
    const name = root.querySelector<HTMLInputElement>('input[placeholder="Node REPL"]');
    if (!name) throw new Error("Missing profile name");
    await act(() => {
      name.value = "Renamed fixture";
      name.dispatchEvent(new Event("input", { bubbles: true }));
      click("Keep");
    });
    await act(() => click("Save"));
    expect(onSave).toHaveBeenCalledExactlyOnceWith([{ ...profile, name: "Renamed fixture" }]);
  } finally {
    await act(() => render(null, root));
    root.remove();
  }
});
