// @vitest-environment happy-dom
// Settings, Privacy and data: what removed apps left here, and deleting it (RemovedApps.tsx).
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { api, type RemovedApp } from "../../api/client";
import { RemovedApps } from "./RemovedApps";

let root: HTMLDivElement;
beforeEach(() => { root = document.createElement("div"); document.body.appendChild(root); });
afterEach(() => { render(null, root); root.remove(); vi.restoreAllMocks(); });
const settle = async () => { await act(async () => { await new Promise((r) => setTimeout(r, 20)); }); };
const show = async () => { await act(() => { render(h(RemovedApps, {}), root); }); await settle(); };
const words = () => document.body.textContent ?? "";
const click = async (label: string) => {
  const b = [...document.querySelectorAll("button")].find((x) => (x.getAttribute("aria-label") ?? x.textContent) === label);
  expect(b, label).toBeDefined();
  await act(() => { b?.click(); }); await settle();
};
const NOTES: RemovedApp = { id: "dev.mini.notes", name: "Notes", removedAt: new Date(2026, 11, 20).getTime(), bytes: 2048 };
const OLD: RemovedApp = { id: "dev.old.thing", name: "dev.old.thing", removedAt: null, bytes: 10 };

it("lists what is left, and deletes it only after asking", async () => {
  let left = [NOTES, OLD];
  vi.spyOn(api, "removedApps").mockImplementation(async () => ({ apps: left }));
  const gone = vi.spyOn(api, "removedAppDelete").mockImplementation(async (id) => { left = left.filter((a) => a.id !== id); return { ok: true }; });
  await show();
  expect(words()).toContain("2 apps that you uninstalled left 2.0 KB here.");
  await click("See apps");
  expect(words()).toMatch(/Uninstalled on .*2026.*\. 2\.0 KB\./);
  await click("Delete: Notes");
  expect(words()).toContain("Delete the data of Notes?");
  expect(gone).not.toHaveBeenCalled();
  await click("Delete data");
  expect(gone).toHaveBeenCalledExactlyOnceWith("dev.mini.notes");
  expect(words()).toContain("Deleted the data of Notes.");
  expect(words()).toContain("1 app that you uninstalled left 10 bytes here.");
});

it("says why it could not delete, and says nothing on a host that cannot tell", async () => {
  vi.spyOn(api, "removedApps").mockResolvedValue({ apps: [NOTES] });
  vi.spyOn(api, "removedAppDelete").mockRejectedValue(new Error("That app is installed. Uninstall it to delete its data."));
  await show();
  await click("See apps");
  await click("Delete: Notes");
  await click("Delete data");
  expect(words()).toContain("That app is installed.");
  render(null, root);
  vi.mocked(api.removedApps).mockRejectedValue(new Error("Not found"));
  await show();
  expect(words()).not.toContain("Data of removed apps");
});
