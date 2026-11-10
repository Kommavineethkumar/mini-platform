// @vitest-environment happy-dom
import { beforeEach, expect, it } from "vitest";
import { apps, focusedId, layout } from "./store";
import { entries, sidebarEntries } from "./sidebar";
import { presenting } from "./audience";

beforeEach(() => {
  presenting.value = false;
  apps.value = ["browser", "terminal", "agent"].map((id) => ({ id, enabled: true, manifest: { name: id, capabilities: [] } })) as never;
  sidebarEntries.value = [
    { appId: "browser", id: "google", kind: "tab", title: "Google", state: { active: true, audible: true } },
    { appId: "terminal", id: "shell", kind: "session", title: "Shell", state: { active: true } },
    { appId: "agent", id: "chat", kind: "chat", title: "Chat", state: { active: true } },
  ];
  layout.value = { mode: 1, items: [{ id: "term-view", appId: "terminal", viewId: "main", slot: "pane" }] };
  focusedId.value = "term-view";
});

it("selects only the focused app's published active row and follows focus across panes", () => {
  const selected = () => entries.value.filter((e) => e.selected).map((e) => e.id);
  expect(selected()).toEqual(["shell"]);
  expect(entries.value.map((e) => e.id)).toEqual(["google", "shell", "chat"]);
  expect(entries.value[0]?.state?.audible).toBe(true);
  layout.value = { mode: 2, items: [...layout.value.items, { id: "browser-view", appId: "browser", viewId: "main", slot: "pane" }] };
  focusedId.value = "browser-view";
  expect(selected()).toEqual(["google"]);
  focusedId.value = "term-view";
  expect(selected()).toEqual(["shell"]);
  layout.value = { mode: 1, items: [{ id: "settings", appId: "core", viewId: "settings", slot: "pane" }] };
  focusedId.value = "settings";
  expect(selected()).toEqual([]);
});

it("selects redacted active rows without leaking private text or trusting published selection", () => {
  sidebarEntries.value = [
    { appId: "terminal", id: "shell", kind: "session", title: "Secret", subtitle: "Sensitive", private: true, state: { active: true } },
    { appId: "browser", id: "tab", kind: "tab", title: "Public", selected: true, state: { active: true } },
  ];
  presenting.value = true;
  expect(entries.value[0]).toMatchObject({ title: "Private session", redacted: true, selected: true });
  expect(JSON.stringify(entries.value)).not.toMatch(/Secret|Sensitive/);
  expect(entries.value[1]?.selected).toBeUndefined();
  presenting.value = false;
});
