// @vitest-environment happy-dom
import { signal } from "@preact/signals";
import { render, type ComponentChildren, type JSX } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { EngineInfo } from "../engines/model";

const unexpected = () => { throw new Error("Unexpected Lens fixture action"); };
const turn = vi.fn(unexpected);
const remember = vi.fn(unexpected);
const more = vi.fn(unexpected);
const done = vi.fn(unexpected);
const builtin: EngineInfo = { id: "system", family: "webkit", label: "Built-in", builtIn: true, installed: true, downloaded: true, available: true };
const chromium: EngineInfo = { id: "chromium", family: "chromium", label: "Chromium", builtIn: false, installed: true, downloaded: true, available: true };
const engines = signal<EngineInfo[]>([]);
let parked = false;
const tab = { id: "fixture", url: "https://fixture.example.invalid/paper", private: false, agent: false, control: "person" as const, engine: null };

vi.mock("@mini/sdk", () => { throw new Error("Unexpected Lens fixture SDK"); });
vi.mock("@mini/kit", () => ({
  frameHidden: () => parked,
  Button: ({ role, onClick, children }: { role?: JSX.HTMLAttributes<HTMLButtonElement>["role"]; onClick?: () => void; children: ComponentChildren }) =>
    <button type="button" role={role} onClick={onClick}>{children}</button>,
  Checkbox: ({ label, disabled, role }: { label: string; disabled?: boolean; role?: JSX.HTMLAttributes<HTMLButtonElement>["role"] }) =>
    <button type="button" role={role} disabled={disabled}>{label}</button>,
}));
vi.mock("../engines/registry", () => ({
  engines, engineById: (id?: string | null) => engines.value.find(engine => engine.id === id),
}));
vi.mock("./engineTabPresentation", () => ({
  currentEngineTab: (reviewed: typeof tab) => reviewed.url === tab.url && reviewed.id === tab.id ? tab : undefined,
  profileIssue: () => undefined, profileUnconfirmed: "Not confirmed for this tab.",
}));
vi.mock("../lens", () => ({
  driving: () => false, lensLabel: unexpected,
  lensView: () => ({ name: "Built-in", here: "system", why: "Fixture view.", only: engines.value.length <= 1 }),
  rememberSite: remember, turnLens: turn,
}));
vi.mock("../live", () => ({ quietToast: unexpected }));
const { LensPanel } = await import("./EngineLens");

let root: HTMLDivElement;
let outside: HTMLButtonElement;
const need = <T extends Element>(el: T | null | undefined): T => {
  if (!el) throw new Error("Missing Lens fixture control");
  return el;
};
const option = () => [...root.querySelectorAll<HTMLButtonElement>(".lens-opt")].find(button => button.textContent?.includes("Chromium"));
const footer = () => need(root.querySelector<HTMLButtonElement>(".lens-foot button"));
const say = () => root.querySelector(".lens-change")?.textContent;

beforeEach(() => {
  root = document.body.appendChild(document.createElement("div"));
  outside = document.body.appendChild(document.createElement("button"));
  parked = false;
  engines.value = [builtin, chromium];
  vi.spyOn(document, "hasFocus").mockReturnValue(true);
});
afterEach(async () => {
  await act(() => render(null, root));
  root.remove();
  outside.remove();
  vi.restoreAllMocks();
});

it.each(["owned", "outside", "parked"] as const)("keeps keyboard focus when an engine is retired (%s)", async (owner) => {
  await act(() => render(<LensPanel tab={tab} onDone={done} onMore={more} />, root));
  const first = need(option());
  const moreButton = footer();
  await act(() => first.focus());
  expect(document.activeElement).toBe(first);
  expect(say()).toContain("This tab reloads in Chromium");

  await act(() => { engines.value = [{ ...builtin }, { ...chromium }]; });
  expect(option()).toBe(first);
  expect(document.activeElement).toBe(first);
  if (owner === "outside") {
    await act(() => outside.focus());
    expect(document.activeElement).toBe(outside);
  }
  if (owner === "parked") parked = true;

  await act(() => { engines.value = [builtin]; });
  expect(first.isConnected).toBe(false);
  expect(option()).toBeUndefined();
  expect(footer()).toBe(moreButton);
  expect(say()).toContain("Only one engine can run on this computer");
  if (owner === "owned") expect(document.activeElement).toBe(moreButton);
  else if (owner === "outside") expect(document.activeElement).toBe(outside);
  else expect(document.activeElement).not.toBe(moreButton);

  const beforeRelist = document.activeElement;
  parked = false;
  await act(() => { engines.value = [builtin, chromium]; });
  const fresh = need(option());
  expect(fresh).not.toBe(first);
  expect(document.activeElement).toBe(beforeRelist);
  expect(say()).toBe("Point at a lens to see what changes before you turn it.");
  await act(() => fresh.focus());
  expect(say()).toContain("This tab reloads in Chromium");
  expect(turn).not.toHaveBeenCalled();
  expect(remember).not.toHaveBeenCalled();
  expect(more).not.toHaveBeenCalled();
  expect(done).not.toHaveBeenCalled();
});
