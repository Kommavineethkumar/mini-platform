// @vitest-environment happy-dom
// Check-ins from the keyboard alone: focus stays with the list as sign-offs and checks change, and the removal question takes it,
// answers Escape and gives it back.
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { render } from "preact";
import { act } from "preact/test-utils";
const mocks = vi.hoisted(() => ({ call: vi.fn(), store: new Map<string, unknown>() }));
vi.mock("@mini/sdk", () => ({ mini: { context: { workspace: "local:one" }, on: () => () => {}, ui: {}, call: mocks.call,
  cap: async (cap: string, op: string, a: { key: string; keys: string[]; replacement?: { value: unknown } }) => {
    if (cap === "actions.invoke") return { actions: [{ id: "teamboard.tasks.list.v1" }] };
    if (op === "getMany") return { values: Object.fromEntries(a.keys.filter((k) => mocks.store.has(k)).map((k) => [k, mocks.store.get(k)])) };
    if (op === "compareExchange") { mocks.store.set(a.key, a.replacement?.value); return { swapped: true }; }
    return { value: mocks.store.get(a.key) };
  } } }));
import { applyMotion } from "@mini/kit";
import { App } from "../src/App";
import { CheckPanel } from "../src/CheckPanel";
import { key } from "../src/service";
if (!globalThis.ResizeObserver) globalThis.ResizeObserver = class { observe() {} disconnect() {} unobserve() {} } as typeof ResizeObserver;

const host = document.createElement("div"); document.body.append(host);
const flush = async () => { for (let i = 0; i < 8; i++) await act(async () => { await new Promise((r) => setTimeout(r, 0)); }); };
const name = (b: Element | null) => b?.getAttribute("aria-label") ?? b?.textContent?.trim();
const button = (text: string) => { const b = [...document.querySelectorAll<HTMLButtonElement>("button")].find((x) => name(x) === text); if (!b) throw new Error(`Missing ${text}`); return b; };
/** Press it as a browser would: a control that is turned off while it works loses focus (happy-dom leaves it there). */
const press = async (b: HTMLButtonElement) => {
  act(() => b.focus());
  await act(async () => b.click());
  if (b.disabled && document.activeElement === b) { b.removeAttribute("disabled"); b.blur(); b.setAttribute("disabled", ""); }
  await flush();
};
beforeEach(() => mocks.call.mockReset());
afterEach(() => { render(null, host); mocks.store.clear(); });

it("goes to the next sign-off when one is removed, and to the field when none is left or one was added", async () => {
  const ctx = { workspace: "local:one" };
  mocks.store.set(key(ctx, "milestones"), [{ id: "m1", title: "Beta" }]);
  mocks.store.set(key(ctx, "signoffs:m1"), ["QA", "Docs"].map((title) => ({ id: title, title, reviewedAt: null })));
  mocks.call.mockResolvedValue({ tasks: [], doneColumn: "done", columns: [] });
  await act(async () => { render(<App />, host); });
  await flush();
  await act(async () => button("Release gates").click());
  await flush();
  await press(button("Remove QA"));
  expect(name(document.activeElement)).toBe("Remove Docs");
  await press(button("Remove Docs"));
  const field = host.querySelector<HTMLInputElement>('input[placeholder="Checked on a phone"]');
  if (!field) throw new Error("Missing the sign-off field");
  await act(async () => { field.value = "Smoke"; field.dispatchEvent(new Event("input", { bubbles: true })); });
  await press(button("Add sign-off"));
  expect(button("Remove Smoke")).toBeTruthy();
  expect(document.activeElement).toBe(field);
  // Enter in the field adds what is typed, as its button does.
  await act(async () => { field.value = "Release notes"; field.dispatchEvent(new Event("input", { bubbles: true })); });
  await act(async () => { field.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true })); });
  await flush();
  expect(button("Remove Release notes")).toBeTruthy();
  expect(document.activeElement).toBe(field);
});

const check = { id: "chk1", title: "Weekly check", owner: { userId: "u1", name: "Olive" }, status: "active", schedule: { weekday: 1, time: "09:00", timeZone: "Europe/Berlin" }, scope: { project: "prj_1", audience: [{ userId: "u1", name: "Olive" }] } };
const ctx = { account: "a", org: "org_1", workspace: "ws_1", project: "prj_1" };

it("keeps focus on a check while the list is read again, and asks before removing it with focus on Keep check", async () => {
  let checks: object[] = [{ check, when: { rule: "Every Monday", next: "Mon 30 Nov" }, seen: {}, runs: [] }];
  mocks.call.mockImplementation(async (action: string) => {
    if (action === "checkin.check.list.v1") return { checks };
    if (action === "checkin.check.remove.v1") { checks = []; return { removed: true }; }
    return {};
  });
  await act(async () => { render(<CheckPanel ctx={ctx} />, host); });
  await flush();
  await press(button("Run this week now"));
  expect(name(document.activeElement)).toBe("Run this week now");
  await press(button("More"));
  await press(button("Remove"));
  expect(name(document.activeElement)).toBe("Keep check");
  await act(async () => { document.activeElement?.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true })); });
  await flush();
  expect(host.querySelector(".confirm-removal")).toBeNull();
  expect(host.querySelector("article")?.contains(document.activeElement)).toBe(true);
  expect(mocks.call).not.toHaveBeenCalledWith("checkin.check.remove.v1", expect.anything());
  await press(button("More"));
  await press(button("Remove"));
  await press(button("Remove check"));
  expect(host.querySelector("article")).toBeNull();
  expect(host.querySelector('[aria-label="New recurring check"]')?.contains(document.activeElement)).toBe(true);
});

it("goes to the check that is left, never to the picture of the one that is fading out", async () => {
  const proto = HTMLElement.prototype as unknown as { animate?: unknown };
  proto.animate = () => ({ cancel() {} });
  const box = vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockReturnValue({ left: 0, top: 10, right: 100, bottom: 50, width: 100, height: 40, x: 0, y: 10, toJSON: () => ({}) } as DOMRect);
  applyMotion("full");
  try {
    let checks = [check, { ...check, id: "chk2", title: "Second check" }].map((c) => ({ check: c, when: { rule: "Every Monday", next: "Mon 30 Nov" }, seen: {}, runs: [] }));
    mocks.call.mockImplementation(async (action: string) => {
      if (action === "checkin.check.list.v1") return { checks };
      if (action === "checkin.check.remove.v1") checks = checks.slice(0, 1);
      return {};
    });
    await act(async () => { render(<CheckPanel ctx={ctx} />, host); });
    await flush();
    const more = [...host.querySelectorAll<HTMLButtonElement>("article button")].filter((b) => name(b) === "More").at(-1);
    if (!more) throw new Error("Missing More");
    await press(more);
    await press(button("Remove"));
    await press(button("Remove check"));
    expect(host.querySelectorAll("article:not([inert])")).toHaveLength(1);
    expect(document.activeElement?.closest("article:not([inert])")?.getAttribute("aria-label")).toBe("Weekly check");
  } finally { applyMotion("system"); box.mockRestore(); delete proto.animate; }
});
