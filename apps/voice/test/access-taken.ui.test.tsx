// @vitest-environment happy-dom
// What it can touch, round ninety-four: the debrief view when the person takes the microphone away on Mini's map. One banner
// with Open in Library, typed text kept, Record offered again after the put-back without recording by itself.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, expect, it, vi } from "vitest";
import type { DebriefPlatform } from "../src/session/debrief";
import type { Clip, Recording } from "../src/platform/recorder";

const host = vi.hoisted(() => ({
  listeners: new Map<string, Set<(v: unknown) => void>>(),
  opened: [] as unknown[],
}));
vi.mock("@mini/sdk", () => ({ mini: {
  on: (name: string, fn: (v: unknown) => void) => {
    const set = host.listeners.get(name) ?? new Set();
    set.add(fn);
    host.listeners.set(name, set);
    return () => { set.delete(fn); };
  },
  activeInterval: () => () => {},
  ui: { openView: (t: unknown) => { host.opened.push(t); } },
} }));

const { Debrief } = await import("../src/ui/Debrief");

const say = async (lost: string[], back: string[] = []) => {
  await act(async () => { for (const fn of host.listeners.get("access") ?? []) fn({ lost, back }); });
};
const flush = async () => { for (let i = 0; i < 6; i++) await act(async () => { await Promise.resolve(); }); };
const button = (root: HTMLElement, label: string) => [...root.querySelectorAll("button")].find((b) => b.textContent?.includes(label));

let root: HTMLDivElement | undefined;
afterEach(() => {
  if (root) { act(() => render(null, root as HTMLDivElement)); root.remove(); root = undefined; }
  host.listeners.clear(); host.opened.length = 0;
});

function platform() {
  const log = { opened: 0, cancelled: 0 };
  const rec: Recording = { stop: async () => ({ mime: "audio/webm", audio: async () => "", durationMs: 10, peak: 0 }) as Clip, cancel() { log.cancelled++; } };
  const p: DebriefPlatform = {
    now: () => 1_000, newId: () => "d1", after: () => () => {}, canRecord: () => true,
    startRecording: async () => { log.opened++; return rec; },
    projects: async () => [], members: async () => [], createItem: async () => ({ id: "t" }),
  };
  return { p, log };
}

async function mount(p: DebriefPlatform) {
  root = document.createElement("div");
  document.body.append(root);
  await act(async () => { render(<Debrief platform={p} />, root as HTMLDivElement); });
  return root;
}

it("stops a recording, keeps what was typed, shows one banner, and records again only on a press after the put-back", async () => {
  const { p, log } = platform();
  const el = await mount(p);
  const box = el.querySelector("textarea") as HTMLTextAreaElement;
  await act(() => { box.value = "Priya will write the runbook."; box.dispatchEvent(new Event("input", { bubbles: true })); });
  await act(async () => { button(el, "Record a debrief")?.click(); });
  await flush();
  expect(el.textContent).toContain("Recording");

  await say(["device.microphone"]);
  await flush();
  expect(log.cancelled).toBe(1);
  const banners = el.querySelectorAll('[data-access-taken="microphone"]');
  expect(banners.length).toBe(1);
  expect(banners[0]?.textContent).toContain("Mini can no longer use the microphone.");
  expect(banners[0]?.textContent).toContain("The recording stopped, and its audio was not kept. What you typed stays here.");
  expect(el.querySelector('[role="alert"]')).toBeNull(); // no second message beside the banner
  expect((el.querySelector("textarea") as HTMLTextAreaElement).value).toBe("Priya will write the runbook.");
  expect(el.textContent).not.toContain("Stop and make a draft");

  await act(async () => { button(el, "Open in Library")?.click(); });
  expect(host.opened).toEqual([{ app: "core", view: "library", params: { appId: "dev.mini.voice", section: "granted", n: expect.any(Number) } }]);

  await say([], ["device.microphone"]);
  await flush();
  expect(el.querySelector('[data-access-taken="microphone"]')).toBeNull();
  expect(log.opened).toBe(1); // nothing started by itself
  const record = button(el, "Record a debrief");
  expect(record?.disabled).toBe(false);
  await act(async () => { record?.click(); });
  await flush();
  expect(log.opened).toBe(2);
  expect(el.textContent).toContain("Stop and make a draft");
});

it("ignores another area", async () => {
  const { p } = platform();
  const el = await mount(p);
  await say(["net.fetch"]);
  expect(el.querySelector('[data-access-taken="microphone"]')).toBeNull();
});
