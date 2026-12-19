// @vitest-environment happy-dom
// Starting a session on Home: the kind's hint cross-fades in a line that keeps its height, the title suggests the kind's
// title, Open session says "Starting…" at the same width and starts once, a failure is said beside the form with the
// title kept and the keyboard back in it, and coming back from a session returns the keyboard to what opened it.
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { CollabRoomState } from "@mini/kit";
import { Home } from "../src/Home";
import { defaultTitle, KIND_HINT, type SessionInfo } from "../src/model";
import type { Room } from "../src/rooms";

vi.mock("@mini/sdk", async original => ({ ...(await original<object>()), mini: { ui: {} } }));

const NOW = 1_800_000_000_000;
let root: HTMLDivElement;
beforeEach(() => { localStorage.clear(); root = document.body.appendChild(document.createElement("div")); });
afterEach(async () => { await act(() => render(null, root)); root.remove(); });

type Row = { id: string; value: SessionInfo };
const row = (id: string, title: string): Row => ({ id, value: { title, kind: "meeting", by: { id: "amy", name: "Amy Lee" }, at: NOW - 1000 } });

function show(update: (...a: unknown[]) => Promise<void>, opts: { entries?: Row[]; back?: string; backTo?: "title" } = {}) {
  const room = { scope: { kind: "personal", key: "k", label: { workspace: "k" } }, status: "ready", update, remove: vi.fn(async () => {}) } as unknown as Room<SessionInfo>;
  const state = { entries: opts.entries ?? [], peers: [], status: "ready", readOnly: false } as unknown as CollabRoomState<SessionInfo, unknown>;
  return act(() => render(<Home room={room} state={state} error={null} now={NOW} onOpen={() => {}} back={opts.back} backTo={opts.backTo} />, root));
}
const title = () => root.querySelector("form.new input:not([type=radio])") as HTMLInputElement;
const go = () => root.querySelector("form.new button[type=submit]") as HTMLButtonElement;
const radio = (k: string) => root.querySelector(`input[type="radio"][data-kind="${k}"]`) as HTMLInputElement;
const type = (v: string) => act(() => { title().value = v; title().dispatchEvent(new Event("input", { bubbles: true })); });
const submit = () => (root.querySelector("form") as HTMLFormElement).dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));

it("keeps every hint in one line and shows the chosen one; the title suggests that kind's title at once", async () => {
  await show(vi.fn(async () => {}), { entries: [row("s1", "Planning")] });
  const spans = [...root.querySelectorAll<HTMLElement>(".kind-pick-hint > span")];
  expect(spans).toHaveLength(4);
  const shown = () => spans.filter((s) => s.classList.contains("on"));
  expect(shown().map((s) => s.textContent)).toEqual([KIND_HINT.brainstorm]);
  expect(spans.filter((s) => s.getAttribute("aria-hidden") !== "true")).toEqual(shown());
  expect(title().placeholder).toBe(defaultTitle("brainstorm", NOW));
  await act(() => { radio("review").click(); });
  expect(shown().map((s) => s.textContent)).toEqual([KIND_HINT.review]);
  expect(document.getElementById(root.querySelector('[role="radiogroup"]')?.getAttribute("aria-describedby") ?? "")?.textContent).toBe(KIND_HINT.review);
  expect(title().placeholder).toBe(defaultTitle("review", NOW));
});

it("fades the hint with opacity only, and not at all under either reduced-motion switch", () => {
  const css = readFileSync(resolve(__dirname, "../src/styles.css"), "utf8").replace(/\/\*[\s\S]*?\*\//g, "");
  expect(css).toContain(".creative-app .kind-pick-hint > span { grid-area: 1 / 1; opacity: 0; transition: opacity var(--dur-base) var(--ease); }");
  const media = css.split("\n").filter((l) => l.startsWith("@media (prefers-reduced-motion: reduce)")).join("\n");
  expect(media).toMatch(/\.creative-app \.kind-pick-hint > span \{ transition: none; \}/);
  expect(css).toMatch(/:root\[data-motion="reduced"\] \.creative-app \.kind-pick-hint > span \{ transition: none; \}/);
});

it("says Starting… with a spinner at the same width and starts once on a double press", async () => {
  let finish!: () => void;
  const update = vi.fn(() => new Promise<void>((r) => { finish = r; }));
  await show(update);
  await type("Plan the launch");
  expect(go().textContent?.trim()).toBe("Open session");
  expect(go().querySelector(".start-go-words")?.getAttribute("data-alt")).toBe("Starting…");
  await act(() => { submit(); submit(); });
  expect(update).toHaveBeenCalledTimes(1);
  expect(go().disabled).toBe(true);
  expect(go().getAttribute("aria-busy")).toBe("true");
  expect(go().textContent?.trim()).toBe("Starting…");
  // The other word holds the slot, so the width does not change; the spinner is not read out.
  expect(go().querySelector(".start-go-words")?.getAttribute("data-alt")).toBe("Open session");
  expect(go().querySelector('[aria-hidden="true"] .mini-spin')).not.toBeNull();
  await act(async () => { finish(); });
});

it("says it could not start beside the form, keeps the title and gives the keyboard back to it", async () => {
  await show(vi.fn(async () => { throw new Error("offline"); }));
  await type("Plan the launch");
  go().focus();
  await act(async () => { submit(); });
  const alert = root.querySelector(".start-failed[role=alert]") as HTMLElement;
  expect(alert.textContent).toBe("Could not start. Try again.");
  expect(alert.querySelector("svg")).not.toBeNull();
  expect(title().value).toBe("Plan the launch");
  expect(document.activeElement).toBe(title());
  expect(title().getAttribute("aria-invalid")).toBe("true");
  expect(title().getAttribute("aria-describedby")).toBe(alert.id);
  expect(go().disabled).toBe(false);
  await type("Plan the launch again");
  expect(root.querySelector(".start-failed")).toBeNull();
});

it("returns the keyboard to the row a session was opened from, or to the title when it was started there", async () => {
  const entries = [row("s1", "Planning"), row("s2", "Retro")];
  (document.activeElement as HTMLElement | null)?.blur?.();
  await show(vi.fn(async () => {}), { entries, back: "s2" });
  expect(document.activeElement).toBe(root.querySelector('[data-session="s2"] .session-open'));
  await act(() => render(null, root));
  (document.activeElement as HTMLElement | null)?.blur?.();
  await show(vi.fn(async () => {}), { entries, back: "s2", backTo: "title" });
  expect(document.activeElement).toBe(title());
  await act(() => render(null, root));
  (document.activeElement as HTMLElement | null)?.blur?.();
  await show(vi.fn(async () => {}), { entries, back: "gone" });
  expect(document.activeElement).toBe(title());
});
