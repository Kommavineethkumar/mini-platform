// @vitest-environment happy-dom
import { render } from "preact";
import { act } from "preact/test-utils";
import { expect, it, vi } from "vitest";
import { ProfileDialog } from "../src/ProfileDialog";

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
    if (!el) throw new Error("Missing profile control: " + label);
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
