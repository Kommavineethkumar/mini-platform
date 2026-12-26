// @vitest-environment happy-dom
// Choosing between kept versions: one line and one press; every version is shown whole and named; keeping one says which, and
// closing keeps them all.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { VersionsPrompt } from "./versions";

const host = document.createElement("div");
document.body.append(host);
const onKeep = vi.fn();
const press = async (label: string) => {
  const b = [...document.querySelectorAll("button")].find((x) => (x.getAttribute("aria-label") ?? x.textContent) === label);
  if (!b) throw new Error(`missing: ${label}`);
  await act(async () => { b.click(); });
};
const dialog = () => document.querySelector('[role="dialog"]');
const show = (before?: () => boolean) => act(async () => {
  render(<VersionsPrompt line="Changed in two places." press="Choose a version" title="Which version?" sub="The others are removed." before={before} onKeep={onKeep}
    versions={[{ label: "Shown now", text: "one" }, { label: "From Notes", text: " " }]} />, host);
});

describe("VersionsPrompt", () => {
  beforeEach(() => { onKeep.mockClear(); });
  afterEach(() => { render(null, host); });

  it("opens on the press, names each version, and gives back the one kept", async () => {
    await show();
    expect(host.querySelector('[role="status"]')?.textContent).toBe("Changed in two places.");
    expect(dialog()).toBeNull();
    await press("Choose a version");
    expect([...document.querySelectorAll("blockquote")].map((q) => q.textContent)).toEqual(["one", "No words"]);
    await press("Keep this version: From Notes");
    expect(onKeep.mock.calls).toEqual([[1]]);
    expect(dialog()).toBeNull();
  });

  it("'Decide later' keeps nothing and drops nothing, and it stays closed when what must run first fails", async () => {
    await show();
    await press("Choose a version");
    await press("Decide later");
    expect(dialog()).toBeNull();
    expect(onKeep).not.toHaveBeenCalled();
    await show(() => false);
    await press("Choose a version");
    expect(dialog()).toBeNull();
  });
});
