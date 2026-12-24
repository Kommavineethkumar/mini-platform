// @vitest-environment happy-dom
// Focus from the keyboard alone: starting, pausing and ending a block never leaves the person without focus.
import { afterEach, expect, it, vi } from "vitest";
import { render } from "preact";
import { act } from "preact/test-utils";

const mocks = vi.hoisted(() => ({ status: {} as Record<string, unknown>, calls: [] as string[], hold: undefined as Promise<void> | undefined }));
vi.mock("@mini/sdk", async (orig) => ({ ...(await orig<typeof import("@mini/sdk")>()), mini: {
  context: { workspace: "local:one" }, visible: true, activeInterval: () => () => {}, on: () => () => {}, ui: { setTitle() {} }, actions: { did() {} },
  call: async (name: string) => {
    mocks.calls.push(name);
    const session = { title: "Write spec", durationMin: 25, startedAt: "2026-12-12T10:00:00Z", endsAt: "2026-12-12T10:25:00Z" };
    if (name === "focus.session.start.v1" || name === "focus.session.resume.v1") mocks.status = { status: "active", remainingSeconds: 1500, progress: 0, todayCount: 0, session: { ...session, status: "active" } };
    if (name === "focus.session.pause.v1") { await mocks.hold; mocks.status = { status: "paused", remainingSeconds: 1500, progress: 0, todayCount: 0, session: { ...session, status: "paused" } }; }
    if (name === "focus.session.cancel.v1") mocks.status = { status: "idle", remainingSeconds: 0, progress: 0, todayCount: 0 };
    return name === "focus.presets.list.v1" ? { presets: [{ title: "Deep work", minutes: 25 }] } : name === "focus.session.digest.v1" ? { recent: [], days: [] } : mocks.status;
  },
} }));
import { App } from "../src/App";

const host = document.createElement("div"); document.body.append(host);
const settle = async () => { for (let i = 0; i < 5; i++) await act(async () => { await new Promise((r) => setTimeout(r, 0)); }); };
const button = (text: string) => { const b = [...host.querySelectorAll<HTMLButtonElement>("button")].find((x) => x.textContent?.startsWith(text)); if (!b) throw new Error(`Missing ${text}`); return b; };
const press = async (b: HTMLElement) => { act(() => b.focus()); await act(async () => b.click()); await settle(); };
const timer = () => host.querySelector('[aria-label="Focus timer"]');

afterEach(() => { render(null, host); });

it("lands on the running timer after Start, where Space pauses it, and on Start again after Cancel", async () => {
  mocks.status = { status: "idle", remainingSeconds: 0, progress: 0, todayCount: 0 };
  await act(async () => { render(<App />, host); });
  await settle();
  await press(button("Start 25m"));
  expect(timer()).not.toBeNull();
  expect(document.activeElement).toBe(timer());
  await act(async () => { document.activeElement?.dispatchEvent(new KeyboardEvent("keydown", { key: " ", code: "Space", bubbles: true, cancelable: true })); });
  await settle();
  expect(mocks.calls).toContain("focus.session.pause.v1");
  expect(host.querySelector(".cta")?.textContent).toBe("Resume");
  await press(button("Cancel"));
  expect(document.activeElement).toBe(button("Start 25m"));
});

it("gives focus back to Pause once the pause is confirmed", async () => {
  mocks.status = { status: "active", remainingSeconds: 1500, progress: 0, todayCount: 0, session: { title: "Write spec", status: "active", durationMin: 25, startedAt: "2026-12-12T10:00:00Z", endsAt: "2026-12-12T10:25:00Z" } };
  await act(async () => { render(<App />, host); });
  await settle();
  let go = () => {};
  mocks.hold = new Promise<void>((r) => { go = r; });
  const pause = button("Pause");
  await press(pause);
  expect(pause.disabled).toBe(true);
  // A browser takes focus from a control that is turned off; happy-dom leaves it there.
  pause.removeAttribute("disabled"); pause.blur(); pause.setAttribute("disabled", "");
  expect(document.activeElement).toBe(document.body);
  go();
  await settle();
  expect(document.activeElement).toBe(button("Resume"));
});

it("leaves focus to the other parts of the page once it has gone there", async () => {
  mocks.status = { status: "idle", remainingSeconds: 0, progress: 0, todayCount: 0 };
  await act(async () => { render(<App />, host); });
  await settle();
  act(() => button("Start 25m").focus());
  const other = document.body.appendChild(document.createElement("button"));
  other.focus();
  other.remove();
  expect(document.activeElement).toBe(document.body);
  const title = host.querySelector<HTMLInputElement>("input");
  if (!title) throw new Error("Missing the intention");
  await act(async () => { title.value = "Read"; title.dispatchEvent(new Event("input", { bubbles: true })); });
  await settle();
  expect(document.activeElement).toBe(document.body);
});
