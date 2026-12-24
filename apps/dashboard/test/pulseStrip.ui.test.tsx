// @vitest-environment happy-dom
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, expect, it } from "vitest";
import type { ActivityRow } from "../src/client";
import { labHost, mountLab } from "./labKit";

const root = document.createElement("div");
const greeting = { id: "g", ref: { t: "builtin" as const, id: "greeting" }, size: "xl" as const };
const activity = { id: "a", ref: { t: "builtin" as const, id: "activity" }, size: "l" as const };
const did = (): ActivityRow => ({ id: "1", at: Date.now(), kind: "action.invoked", action: "notes.create.v1", appId: "dev.mini.notes", side: "local", summary: "You: Created a note", result: "ok", actorKind: "user" });

beforeEach(() => { document.body.append(root); });
afterEach(async () => { await act(async () => { render(null, root); }); root.remove(); });

it("counts today's activity above the greeting only when no Recent activity tile lists it", async () => {
  const host = labHost([], { async activity() { return [did()]; } });
  await mountLab(root, { host, items: [greeting] });
  expect(root.querySelector(".pulse")?.textContent).toMatch(/Activity\s*1/);
  await act(async () => { render(null, root); });
  await mountLab(root, { host, items: [greeting, activity] });
  expect(root.querySelector(".pulse")).toBeNull();
});
