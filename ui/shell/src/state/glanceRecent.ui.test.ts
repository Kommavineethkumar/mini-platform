// @vitest-environment happy-dom
// "Pick up where you left off" in the menu bar window, as the shell keeps it (glanceBoot.ts).
import { effect } from "@preact/signals";
import { afterEach, expect, it, vi } from "vitest";
import { api } from "../api/client";
import { asker, glanceNow } from "./glanceBoot";
import { AGENT_APP } from "./pointerTail";
import { sidebarEntries } from "./sidebar";
import { apps } from "./store";

afterEach(() => { vi.restoreAllMocks(); sidebarEntries.value = []; apps.value = []; });

it("lists the chat that was put away in the window at once, also when its row has long been in the sidebar", async () => {
  apps.value = [{ id: AGENT_APP, enabled: true, scope: { kind: "user" }, manifest: { id: AGENT_APP, name: "Agent", views: [], actions: [{ id: "agent.ask.v1" }] } }] as never;
  sidebarEntries.value = [{ appId: AGENT_APP, id: "c1", kind: "chat", title: "Hello there", lastActiveAt: Date.now() }];
  vi.spyOn(api, "invoke").mockResolvedValue({ status: "ok", output: { text: "Hello!", conversationId: "c1", status: "done" } } as never);
  // The desktop is told of every change, so what was worked out before is kept until something it read changes.
  const seen: (string | undefined)[] = [], stop = effect(() => { seen.push(glanceNow.value.recent?.map((r) => r.title).join()); });
  expect(seen.at(-1)).toBe("Hello there");
  asker.ask("agent", "Hello there");
  await vi.waitFor(() => expect(glanceNow.value.chat?.busy).toBeUndefined());
  expect(seen.at(-1)).toBeUndefined(); // it is on screen: not something to go back to
  asker.clearChat();
  expect(seen.at(-1)).toBe("Hello there");
  stop();
});
