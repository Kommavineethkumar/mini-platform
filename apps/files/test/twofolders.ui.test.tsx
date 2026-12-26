// @vitest-environment happy-dom
// The way in and out of two folders side by side: kept for the workspace, and out of the way when a place was asked for.
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

const sdk = vi.hoisted(() => ({ params: undefined as unknown, get: vi.fn(), set: vi.fn(async () => undefined) }));
vi.mock("@mini/sdk", () => ({ mini: { kv: { get: sdk.get, set: sdk.set }, view: { get params() { return sdk.params; } } } }));
vi.mock("../src/twofolders/TwoView", () => ({ TwoView: ({ kept, open }: { kept: { left: { path: string } }; open: (path: string) => void }) => <button type="button" class="two" onClick={() => open("a/x.md")}>{kept.left.path}</button> }));

const { useTwoFolders } = await import("../src/twofolders/useTwoFolders");
let host: HTMLElement, two: ReturnType<typeof useTwoFolders>;
const show = vi.fn();
const Probe = () => { two = useTwoFolders({ folder: "a", workspace: "w", narrow: false, jobs: {} as never, available: () => true, guard: (go) => go(), show, keys: () => {} }); return <div>{two.view}{two.back}</div>; };
const mount = async () => { await act(async () => { render(h(Probe, {}), host); }); await act(async () => { await Promise.resolve(); }); };
const press = async (go: () => void) => { await act(async () => go()); };
const saved = { on: true, left: { path: "a", order: { by: "name", back: false } }, right: { path: "b", order: { by: "name", back: false } }, part: 0.5, side: "left" };

beforeEach(() => { host = document.createElement("div"); document.body.append(host); sdk.params = undefined; sdk.get.mockReset().mockResolvedValue(null); sdk.set.mockClear(); show.mockClear(); });
afterEach(() => { render(null, host); host.remove(); });

it("opens on the folder on screen and is kept for the workspace", async () => {
  await mount();
  expect(host.querySelector(".two")).toBeNull();
  await press(() => two.rows[0]?.onSelect());
  await vi.waitFor(() => expect(host.querySelector(".two")?.textContent).toBe("a"));
  expect(sdk.set).toHaveBeenLastCalledWith(expect.any(String), expect.objectContaining({ on: true }), "w");
});

it("comes back as it was, unless Files was asked for one place", async () => {
  sdk.get.mockResolvedValue(saved);
  await mount();
  await vi.waitFor(() => expect(host.querySelector(".two")).not.toBeNull());
  render(null, host);
  sdk.params = { path: "c.md" };
  await mount();
  expect(host.querySelector(".two")).toBeNull();
});

it("waits behind a file it opened, and makes way for a link", async () => {
  sdk.get.mockResolvedValue(saved);
  await mount();
  await vi.waitFor(() => expect(host.querySelector(".two")).not.toBeNull());
  await press(() => host.querySelector<HTMLButtonElement>(".two")?.click());
  expect(show).toHaveBeenCalledWith("a/x.md", "file");
  await press(() => [...host.querySelectorAll("button")].find((b) => b.textContent?.includes("Two folders"))?.click());
  expect(host.querySelector(".two")).not.toBeNull();
  await press(() => two.leave());
  expect(host.textContent).toBe("");
});
