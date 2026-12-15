// @vitest-environment happy-dom
import { render } from "preact";
import { act } from "preact/test-utils";
import { describe, expect, it, vi } from "vitest";
import { ProfileDialog } from "../src/ProfileDialog";
import type { Profile } from "../src/profiles";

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
    await act(() => button("New profile").click());
    const runsOn = [...document.querySelectorAll<HTMLLabelElement>("label.pfield")].find((l) => l.firstElementChild?.textContent === "Runs on")?.querySelector("select");
    if (!runsOn) throw new Error("Missing Runs on");
    await act(() => { runsOn.value = "ssh"; runsOn.dispatchEvent(new Event("change", { bubbles: true })); });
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

describe("profile form, simple first", () => {
  const button = (label: string) => {
    const el = [...document.querySelectorAll("button")].find(b => b.textContent?.trim() === label);
    if (!el) throw new Error(`Missing profile control: ${label}`);
    return el;
  };
  const fieldLabel = (title: string) => [...document.querySelectorAll<HTMLLabelElement>("label.pfield")].find((l) => l.firstElementChild?.textContent === title);
  const visible = (el: Element | null | undefined) => !!el && !el.closest("[hidden]");
  const mount = async (profiles: Profile[]) => {
    const root = document.body.appendChild(document.createElement("div"));
    const onSave = vi.fn();
    await act(() => render(<ProfileDialog profiles={profiles} onSave={onSave} onClose={() => {}} />, root));
    return { root, onSave, done: () => { render(null, root); root.remove(); } };
  };

  it("New profile can make an SSH host via Runs on", async () => {
    const { onSave, done } = await mount([]);
    try {
      expect([...document.querySelectorAll("button")].some((b) => b.textContent?.trim() === "New SSH host")).toBe(false);
      await act(() => button("New profile").click());
      const select = fieldLabel("Runs on")?.querySelector("select");
      if (!select) throw new Error("Missing Runs on");
      expect([...select.options].map((o) => o.textContent)).toEqual(["This computer", "Another computer (SSH)"]);
      expect(fieldLabel("Program")).toBeTruthy();
      expect(fieldLabel("Host")).toBeUndefined();
      await act(() => { select.value = "ssh"; select.dispatchEvent(new Event("change", { bubbles: true })); });
      expect(fieldLabel("Host")).toBeTruthy();
      expect(fieldLabel("Program")).toBeUndefined();
      const name = document.querySelector<HTMLInputElement>('input[placeholder="Build server"]');
      const host = fieldLabel("Host")?.querySelector("input");
      if (!name || !host) throw new Error("Missing SSH fields");
      await act(() => { name.value = "Box"; name.dispatchEvent(new Event("input", { bubbles: true })); host.value = "box.example.com"; host.dispatchEvent(new Event("input", { bubbles: true })); });
      await act(() => button("Keep").click());
      await act(() => button("Save").click());
      expect(onSave.mock.calls[0]?.[0]?.[0]).toMatchObject({ name: "Box", shell: "ssh" });
    } finally { done(); }
  });

  it("Runs on shows only for a new profile", async () => {
    const { done } = await mount([{ id: "p1", name: "Node", shell: "node", args: [], cwd: "", env: {}, scheme: "" }]);
    try {
      await act(() => button("Edit").click());
      expect(fieldLabel("Runs on")).toBeUndefined();
    } finally { done(); }
  });

  it("More options is closed for a new profile and open when Arguments, Environment or Colours has a value", async () => {
    const plain: Profile = { id: "plain", name: "Plain", shell: "", args: [], cwd: "", env: {}, scheme: "" };
    const filled: Profile[] = [
      { ...plain, id: "args", name: "With args", args: ["-l"] },
      { ...plain, id: "env", name: "With env", env: { A: "1" } },
      { ...plain, id: "scheme", name: "With colours", scheme: "paper" },
    ];
    const more = () => button("More options");
    let m = await mount([plain]);
    try {
      await act(() => button("New profile").click());
      expect(more().getAttribute("aria-expanded")).toBe("false");
      expect(visible(fieldLabel("Arguments"))).toBe(false);
      expect(visible(fieldLabel("Environment"))).toBe(false);
      expect(visible(fieldLabel("Colours"))).toBe(false);
      await act(() => more().click());
      expect(visible(fieldLabel("Arguments"))).toBe(true);
      expect(visible(fieldLabel("Environment"))).toBe(true);
      expect(visible(fieldLabel("Colours"))).toBe(true);
      await act(() => button("Back").click());
      await act(() => button("Edit").click());
      expect(more().getAttribute("aria-expanded")).toBe("false");
    } finally { m.done(); }
    for (const p of filled) {
      m = await mount([p]);
      try {
        await act(() => button("Edit").click());
        expect(more().getAttribute("aria-expanded"), p.id).toBe("true");
      } finally { m.done(); }
    }
  });

  it("Delete is still a button in every row", async () => {
    const { root, done } = await mount([
      { id: "a", name: "One", shell: "", args: [], cwd: "", env: {}, scheme: "" },
      { id: "b", name: "Two", shell: "", args: [], cwd: "", env: {}, scheme: "" },
    ]);
    try {
      const rows = [...root.querySelectorAll(".plist .prow")].slice(1);
      expect(rows).toHaveLength(2);
      for (const row of rows) {
        const del = [...row.querySelectorAll("button")].find((b) => b.textContent?.trim() === "Delete");
        expect(del?.classList.contains("pdel")).toBe(true);
        expect(del?.hasAttribute("disabled")).toBe(false);
      }
    } finally { done(); }
  });
});
