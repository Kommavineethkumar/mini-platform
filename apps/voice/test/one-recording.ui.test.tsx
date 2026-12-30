// @vitest-environment happy-dom
// A highlight of a recording can go to Notes for anybody, and to the Board only for somebody the Board takes tasks from here.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({ canWrite: true }));
vi.mock("@mini/sdk", async (load) => ({ ...(await load<object>()), mini: { context: {}, on: () => () => {}, ui: { toast: () => {}, openView: () => {} },
  collab: { teamScope: () => ({ role: h.canWrite ? "member" : "viewer", capabilities: { canWrite: h.canWrite } }) } } }));
import { OneRecording } from "../src/recordings/OneRecording";
import type { Library } from "../src/recordings/library";
import type { Recording } from "../src/recordings/model";
import type { Recordings } from "../src/recordings/useRecordings";

const mark = { id: "m1", start: 0, end: 900, color: "yellow", text: "Send the brief", note: "" };
const r = { id: "r1", at: 1, title: "Standup", parts: [], marks: [mark], live: false, gone: 0, ms: 0, size: 0 } as unknown as Recording;
const host = document.createElement("div");
document.body.append(host);
afterEach(async () => { await act(async () => { render(null, host); }); });

const menu = async () => {
  await act(async () => { render(<OneRecording r={r} t={undefined} rec={{ now: { phase: "off", writing: [] } } as unknown as Recordings} library={{} as Library} sentTo={null} open={{ id: "r1" } as never} onBack={() => {}} onMore={() => {}} onRename={() => {}} onRemove={() => {}} />, host); });
  await act(async () => { host.querySelector<HTMLElement>('[aria-label^="More for the highlight"]')?.click(); });
  return [...document.querySelectorAll('[role="menuitem"]')].map((x) => x.textContent);
};

it("goes to Notes and to the Board for a member", async () => {
  h.canWrite = true;
  const rows = await menu();
  expect(rows).toContain("Send to Notes");
  expect(rows).toContain("Put on the Board");
});

it("goes to Notes, and not to a board they can only view", async () => {
  h.canWrite = false;
  const rows = await menu();
  expect(rows).toContain("Send to Notes");
  expect(rows).not.toContain("Put on the Board");
});
