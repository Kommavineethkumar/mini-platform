// @vitest-environment happy-dom
// Settings, Privacy and data: the row of kept copies, there only while there is one, and what can be done with a copy (KeptCopies.tsx).
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { api } from "../../api/client";
import { readSnippets, SNIPPETS_KEY } from "../../frame/palette/content";
import { toasts } from "../../state/store";
import { sectionEntries } from "./nav";
import { BackupSection } from "./PrivacyBackup";
import { hitName } from "./rowNames";
import { nearSettings, searchSettings } from "./search";

const COPY = `mini.damaged.${SNIPPETS_KEY}.1`;
const all = sectionEntries({ cairn: false }).map((e) => ({ value: e.section as string, label: e.path, icon: e.icon }));
let root: HTMLDivElement;
beforeEach(() => {
  localStorage.clear(); toasts.value = [];
  root = document.createElement("div"); document.body.appendChild(root);
  vi.spyOn(api, "dpBackupStatus").mockResolvedValue({ lastAt: null, undo: null });
  vi.spyOn(api, "removedApps").mockResolvedValue({ apps: [] });
  vi.spyOn(api, "dpAutoBackup").mockRejectedValue(new Error("not here"));
});
afterEach(() => { render(null, root); root.remove(); vi.restoreAllMocks(); });
const settle = async () => { await act(async () => { await new Promise((r) => setTimeout(r, 20)); }); };
const show = async () => { await act(() => { render(h(BackupSection, {}), root); }); await settle(); };
const words = () => document.body.textContent ?? "";
const click = async (label: string) => {
  const b = [...document.querySelectorAll("button")].find((x) => (x.getAttribute("aria-label") ?? x.textContent) === label);
  expect(b, label).toBeDefined();
  await act(() => { b?.click(); }); await settle();
};

it("is on no page and in no search while there is no copy", async () => {
  await show();
  expect(words()).not.toContain("Kept copies");
  expect(searchSettings(all, "kept copies").map((x) => x.row)).not.toContain("backup-kept");
  expect(nearSettings(all, "kept copyes").map((x) => x.row)).not.toContain("backup-kept");
});

it("is found by search, and brings back what can be read", async () => {
  localStorage.setItem(COPY, JSON.stringify([{ id: "a", title: "Address", text: "12 Lake Road" }, { id: "b" }]));
  const [first] = searchSettings(all, "kept copies");
  expect([first?.value, first?.row, first && hitName(first)]).toEqual(["privacy", "backup-kept", "Kept copies"]);
  await show();
  expect(document.querySelector('[data-setting="backup-kept"]')).not.toBeNull();
  await click("See copies");
  expect(words()).toContain("1 snippet can come back. 1 more cannot be read.");
  await click("Bring back: Your saved snippets");
  expect(words()).toContain("Brought back 1 snippet. 1 more cannot be read.");
  expect(words()).toContain("What can be read in it is here already.");
  expect(readSnippets().map((s) => s.title)).toEqual(["Address"]);
});

it("saves a copy that cannot be read as a file, and asks before it deletes one", async () => {
  localStorage.setItem(COPY, '[{"id":"a","ti');
  localStorage.setItem("mini.damagedAt", JSON.stringify({ [COPY]: new Date(2026, 11, 20, 9).getTime() }));
  await show();
  await click("See copies");
  expect(words()).toMatch(/Kept on .*2026.*\. This version of Mini cannot read it\. A later one may\./);
  let file: Blob | undefined;
  vi.spyOn(URL, "createObjectURL").mockImplementation((b) => { file = b as Blob; return "blob:x"; });
  await click("Save as a file: Your saved snippets");
  expect(await file?.text()).toBe('[{"id":"a","ti');
  expect(words()).toContain("Saved saved-snippets-copy.json.");
  await click("Delete: Your saved snippets");
  expect(localStorage.getItem(COPY)).not.toBeNull();
  await click("Delete copy");
  expect(localStorage.getItem(COPY)).toBeNull();
  expect(words()).not.toContain("Kept copies");
  expect(toasts.value.map((t) => t.text)).toEqual(["Deleted the copy: Your saved snippets."]);
});

it("says so when it could not be saved, and keeps the copy", async () => {
  localStorage.setItem(COPY, JSON.stringify([{ id: "a", title: "Address", text: "12 Lake Road" }]));
  await show();
  await click("See copies");
  const real = localStorage;
  vi.stubGlobal("localStorage", { get length() { return real.length; }, key: (i: number) => real.key(i), getItem: (k: string) => real.getItem(k), setItem: () => { throw new Error("full"); } });
  await click("Bring back: Your saved snippets");
  vi.unstubAllGlobals();
  expect(document.querySelector('[role="dialog"] [role="alert"]')?.textContent).toContain("nothing was brought back");
  expect(localStorage.getItem(COPY)).not.toBeNull();
});
