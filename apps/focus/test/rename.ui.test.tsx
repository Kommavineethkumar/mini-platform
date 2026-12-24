// @vitest-environment happy-dom
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { render } from "preact";
import { act } from "preact/test-utils";
import { host } from "./labHost";

vi.mock("@mini/sdk", async () => ({ mini: (await import("./labHost")).host.mini }));
const { App } = await import("../src/App");

const START = new Date(2026, 5, 3, 10).getTime();
let root: HTMLDivElement;
const flush = async () => { for (let r = 0; r < 4; r++) await act(async () => { for (let i = 0; i < 25; i++) await Promise.resolve(); }); };
const press = async (text: string) => {
  const b = [...root.querySelectorAll<HTMLButtonElement>("button")].find((x) => x.textContent?.trim().startsWith(text));
  if (!b) throw new Error(`No button ${text}`);
  await act(async () => { b.focus(); b.click(); });
  await flush();
};
const session = () => host.store().get("focus.session") as { title: string; status: string; endsAt: string; startedAt: string };
const field = () => root.querySelector<HTMLInputElement>(".intent-field");
const write = async (text: string, key?: string) => {
  const f = field();
  if (!f) throw new Error("No field");
  await act(async () => { f.value = text; f.dispatchEvent(new Event("input", { bubbles: true })); });
  if (key) await act(async () => { f.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true })); });
  await flush();
};
const name = () => root.querySelector(".intent-t")?.textContent;

beforeEach(async () => {
  host.reset();
  vi.useFakeTimers({ toFake: ["Date", "setTimeout", "clearTimeout"], now: START });
  root = document.createElement("div");
  document.body.append(root);
  await act(async () => { render(<App />, root); });
  await flush();
  await press("Start");
});
afterEach(() => { act(() => render(null, root)); root.remove(); vi.useRealTimers(); });

it("says what a block started in a hurry is about, and leaves its time alone", async () => {
  const { endsAt } = session();
  expect(name()).toBe("Deep block");
  await press("Deep block");
  expect(document.activeElement).toBe(field());
  await write("  Write   the spec ", "Enter");
  expect(session()).toMatchObject({ title: "Write the spec", status: "active", endsAt });
  expect(name()).toBe("Write the spec");
  expect(document.activeElement?.className).toBe("intent-name");
  expect(root.querySelector("[aria-live]")?.textContent).toBe("This block is now Write the spec.");
  // What was finished carries the new name.
  await press("Finish early");
  expect(root.querySelector(".recent li strong")?.textContent).toBe("Write the spec");
});

it("keeps the name on Escape and when nothing is left in the field, also on a paused block", async () => {
  await press("Pause");
  await press("Deep block");
  await write("Something else", "Escape");
  expect(name()).toBe("Deep block");
  await press("Deep block");
  await write("   ", "Enter");
  expect(name()).toBe("Deep block");
  expect(session().title).toBe("Deep block");
});

it("keeps what was written when the timer changed meanwhile, and says so", async () => {
  await press("Deep block");
  const s = session();
  host.store().set("focus.session", { ...s, endsAt: new Date(Date.parse(s.endsAt) + 60_000).toISOString() });
  await write("Write the spec", "Enter");
  expect(session().title).toBe("Deep block");
  expect(field()?.value).toBe("Write the spec");
  expect(root.querySelector("[role=alert]")?.textContent).toContain("The focus block changed.");
  await write("Write the spec", "Enter");
  expect(session().title).toBe("Write the spec");
});

it("keeps a name still in the field when Finish early is pressed", async () => {
  await press("Deep block");
  await write("Write the spec");
  const finish = [...root.querySelectorAll<HTMLButtonElement>("button")].find((x) => x.textContent === "Finish early");
  // As a pointer does it: the field lets go first, and the press lands before anything has answered.
  await act(async () => { field()?.dispatchEvent(new FocusEvent("focusout", { bubbles: true })); finish?.click(); });
  await flush();
  expect(session()).toMatchObject({ title: "Write the spec", status: "completed" });
  expect(root.querySelector(".recent li strong")?.textContent).toBe("Write the spec");
});
