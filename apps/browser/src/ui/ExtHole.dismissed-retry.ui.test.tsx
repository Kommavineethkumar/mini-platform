// @vitest-environment happy-dom
import { signal } from "@preact/signals";
import { h, render, type ComponentChildren } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

const deny = vi.hoisted(() => vi.fn((): never => { throw new Error("Unexpected extension panel fixture action"); }));
// A fabricated recognized address string, passed only to the pure listing parser.
const url = "https://chromewebstore.google.com/detail/fixture-only/aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa";
const tab = { id: "fixture-tab", url, title: "Fixture metadata", agent: false, control: "person" as const };
const settings = signal({ labsExtHole: true });
const tabs = signal({ tabs: [tab] });

vi.mock("../state", () => ({ settings, tabs }));
vi.mock("../live", () => ({ quietToast: deny }));
vi.mock("../mini", () => ({ mini: { ui: { openView: deny }, settings: { set: deny } } }));
vi.mock("@mini/sdk", () => { throw new Error("Fixture must not import the SDK"); });
vi.mock("@mini/kit", () => ({
  Button: ({ children }: { children?: ComponentChildren }) => h("button", { type: "button", onClick: deny }, children),
  Chip: ({ children }: { children?: ComponentChildren }) => h("span", {}, children),
  Icon: () => null, Spinner: () => null,
}));

const { HolePanel } = await import("./ExtHole");
const { holeFor, READ_TRIES, READ_WAIT_MS, resetExtHoleForTests } = await import("../extHole");
type Run = (opaque: string) => Promise<unknown>;
const ready = (name: string) => ({ url, title: name, ogTitle: name, categories: [] });
function deferred() {
  let resolve!: (value: unknown) => void;
  const promise = new Promise<unknown>(r => { resolve = r; });
  return { promise, resolve };
}

let root: HTMLDivElement;
type Visit = { visible: boolean };
async function show(run: Run): Promise<Visit> {
  const visit = { visible: true };
  await act(async () => {
    render(h(HolePanel, { tab, run, isCurrent: () => visit.visible, onMenu: deny, onBookmarks: deny, onDone: deny }), root);
  });
  return visit;
}
async function close(visit: Visit) {
  await act(() => { visit.visible = false; render(null, root); });
  expect(root.querySelector("[data-testid=ext-hole-panel]")).toBeNull();
}
const step = (milliseconds: number) => act(async () => { await vi.advanceTimersByTimeAsync(milliseconds); });

beforeEach(() => {
  vi.useFakeTimers();
  deny.mockClear();
  vi.stubGlobal("fetch", deny);
  settings.value = { labsExtHole: true };
  tabs.value = { tabs: [tab] };
  resetExtHoleForTests();
  root = document.body.appendChild(document.createElement("div"));
});
afterEach(async () => {
  try {
    await act(() => render(null, root));
    expect(deny).not.toHaveBeenCalled();
  } finally {
    vi.clearAllTimers();
    resetExtHoleForTests();
    root.remove();
    vi.unstubAllGlobals();
    vi.useRealTimers();
  }
});

it("does not retry a loading result after the same-listing panel is dismissed", async () => {
  const read = deferred();
  // Literal fake receipt only; never inspect or execute the opaque argument.
  const run = vi.fn<Run>().mockReturnValueOnce(read.promise).mockResolvedValue(ready("Old repeat"));
  const visit = await show(run);
  expect(run).toHaveBeenCalledTimes(1);
  expect(root.textContent).toContain("Reading the listing on this page");

  await act(async () => { read.resolve({ loading: true }); });
  await step(0);
  expect(holeFor(tab)?.state).toBe("reading");
  expect(run).toHaveBeenCalledTimes(1);

  await close(visit);
  await step(READ_WAIT_MS + 1);
  expect(run).toHaveBeenCalledTimes(1);
  expect(holeFor(tab)).toBeUndefined();

  const fresh = vi.fn<Run>().mockResolvedValue(ready("Fresh synthetic listing"));
  const reopened = await show(fresh);
  await step(0);
  expect(fresh).toHaveBeenCalledTimes(1);
  expect(root.textContent).toContain("Fresh synthetic listing");
  expect(root.textContent).not.toContain("Old repeat");
  const confirmed = holeFor(tab);
  expect(confirmed).toMatchObject({ state: "ready", listing: { name: "Fresh synthetic listing", fromPage: true } });

  await close(reopened);
  const unused = vi.fn<Run>().mockImplementation(deny);
  await show(unused);
  await step(0);
  expect(unused).not.toHaveBeenCalled();
  expect(holeFor(tab)).toBe(confirmed);
  expect(root.textContent).toContain("Fresh synthetic listing");
});

it("reopens before an old held receipt resolves and keeps only the fresh result", async () => {
  const heldOld = deferred(), heldNew = deferred();
  const old = vi.fn<Run>().mockReturnValue(heldOld.promise);
  const fresh = vi.fn<Run>().mockReturnValue(heldNew.promise);
  const first = await show(old);
  expect(old).toHaveBeenCalledTimes(1);
  expect(holeFor(tab)?.state).toBe("reading");
  await close(first);
  await show(fresh);
  expect(fresh).toHaveBeenCalledTimes(1);
  expect(root.textContent).toContain("Reading the listing on this page");

  await act(async () => { heldNew.resolve(ready("Current synthetic listing")); });
  await step(0);
  const confirmed = holeFor(tab);
  expect(confirmed).toMatchObject({ state: "ready", listing: { name: "Current synthetic listing", fromPage: true } });
  expect(root.textContent).toContain("Current synthetic listing");

  await act(async () => { heldOld.resolve(ready("Retired synthetic listing")); });
  await step(READ_WAIT_MS + 1);
  expect(old).toHaveBeenCalledTimes(1);
  expect(fresh).toHaveBeenCalledTimes(1);
  expect(holeFor(tab)).toBe(confirmed);
  expect(root.textContent).toContain("Current synthetic listing");
  expect(root.textContent).not.toContain("Retired synthetic listing");
});

it("says the listing remains unread after exhausting nonempty loading replies", async () => {
  const partial = vi.fn<Run>().mockResolvedValue({ url, ogTitle: "Fixture provisional password manager", ogDescription: "Password vault", categories: ["Privacy"], loading: true });
  await show(partial);
  await step(READ_TRIES * READ_WAIT_MS);
  expect(partial).toHaveBeenCalledTimes(READ_TRIES);
  expect(root.textContent).toContain("Fixture Only");
  expect(root.textContent).not.toContain("Fixture provisional password manager");
  expect(root.textContent).not.toContain("read from its");
  expect(root.querySelector("[data-testid=ext-hole-offer]")).toBeNull();
  expect(holeFor(tab)?.listing).toEqual({ store: "chrome", name: "Fixture Only", description: "", categories: [], fromPage: false });
});
