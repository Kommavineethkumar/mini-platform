// @vitest-environment happy-dom
// Editor shortcut hints follow the platform: Windows and Linux people see Ctrl, not ⌘ (their keys already work).
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, expect, it, vi } from "vitest";
import { QuickOpen } from "../src/QuickOpen";

const root = document.createElement("div");
afterEach(() => { act(() => render(null, root)); root.remove(); vi.unstubAllGlobals(); });

it("writes the Quick open footer shortcuts with Ctrl on Windows", async () => {
  vi.stubGlobal("navigator", { platform: "Win32", userAgent: "Windows" });
  document.body.append(root);
  await act(() => { render(<QuickOpen files={[]} open={[]} truncated={false} loading={false} onPick={() => {}} onClose={() => {}} />, root); });
  const foot = root.querySelector(".qo-foot");
  // The footer keeps three hints; the editor keys wait in its tooltip.
  const tip = foot?.getAttribute("title") ?? "";
  expect(tip).toContain("Ctrl+G");
  expect(tip).toContain("Ctrl+F");
  expect(`${tip} ${foot?.textContent ?? ""}`).not.toContain("⌘");
  expect(foot?.textContent).not.toContain("go to line");
});
