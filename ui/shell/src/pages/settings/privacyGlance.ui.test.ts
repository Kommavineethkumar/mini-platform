// @vitest-environment happy-dom
// Settings › Privacy and data › Who's looking (Glance-safe, Labs): only with the lab on; the audience switches from here, the
// away time is kept on this device, and the page says plainly what Mini notices by itself and what is yours to set.
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { api } from "../../api/client";
import { labGlance } from "../../state/labSignals";
import { GLANCE_PREFS_KEY } from "../../state/glanceSafe";
import { glanceAudience, glancePrefs, resetGlanceForTest } from "../../state/glanceSafeStore";
import { GlanceSection } from "./PrivacyGlance";

let root: HTMLElement;
beforeEach(() => {
  localStorage.clear();
  resetGlanceForTest();
  vi.spyOn(api, "saveCoreSettings").mockResolvedValue(undefined as never);
  root = document.createElement("div");
  document.body.appendChild(root);
});
afterEach(() => { act(() => { render(null, root); }); root.remove(); labGlance.value = false; resetGlanceForTest(); vi.restoreAllMocks(); });

it("is hidden with the lab off", () => {
  act(() => { render(h(GlanceSection, {}), root); });
  expect(root.innerHTML).toBe("");
});

it("switches the audience and keeps the away time on this device", () => {
  labGlance.value = true;
  act(() => { render(h(GlanceSection, {}), root); });
  expect(root.querySelector('[data-setting="glance-audience"]')).toBeTruthy();
  expect(root.querySelector('[data-setting="glance-away-after"]')).toBeTruthy();
  const beside = [...root.querySelectorAll<HTMLButtonElement>("button")].find((b) => b.textContent === "Beside")!;
  act(() => { beside.click(); });
  expect(glanceAudience.value).toBe("beside");
  expect(root.textContent).toContain("You said someone is beside you.");
  const sel = root.querySelector<HTMLSelectElement>("select")!;
  act(() => { sel.value = "10"; sel.dispatchEvent(new Event("change", { bubbles: true })); sel.dispatchEvent(new Event("input", { bubbles: true })); });
  expect(glancePrefs.value.awayAfterMin).toBe(10);
  expect(JSON.parse(localStorage.getItem(GLANCE_PREFS_KEY)!)).toMatchObject({ awayAfterMin: 10 });
});
