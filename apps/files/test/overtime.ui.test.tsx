// @vitest-environment happy-dom
// How the space changed (Labs), as a person meets it: the sheet over a kept record, and what a rename does to that record.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { noteDay } from "../src/overtime/keep";
import { DAYS_KEY, dayOf, type Day } from "../src/overtime/model";
import { OverSheet } from "../src/overtime/OverSheet";
import { Count } from "../src/start/count";
import worker from "../src/worker";
import { fakeCtx } from "./fake-ctx";

const sdk = vi.hoisted(() => ({ kv: new Map<string, unknown>(), settings: { labsOverTime: true } as Record<string, unknown> }));
vi.mock("@mini/sdk", () => ({ mini: {
  context: { workspace: "w" }, get settings() { return sdk.settings; }, on: () => () => {},
  kv: { get: async (k: string) => sdk.kv.get(k), set: async (k: string, v: unknown) => { sdk.kv.set(k, structuredClone(v)); }, delete: async (k: string) => { sdk.kv.delete(k); } },
} }));

vi.mock("../src/api", () => ({ api: {}, explain: (e: unknown) => String((e as Error).message) }));

const DAY = 86_400_000, MB = 1024 * 1024, now = Date.now();
const kindOf = (name: string) => name.endsWith(".mp4") ? "video" : "document";
const disk = [{ path: "Film/a.mp4", size: 6 * MB, mtime: now - DAY }, { path: "Notes/new.md", size: MB, mtime: now - DAY }, { path: "Notes/old.md", size: MB, mtime: now - 90 * DAY }];
const past = (back: number, film: number): Day => dayOf([{ path: "Film/a.mp4", size: film * MB }, { path: "Notes/old.md", size: MB }], kindOf, now - back * DAY);
const kept = () => (sdk.kv.get(DAYS_KEY) as { days: Day[] } | undefined)?.days ?? [];
const until = async (ok: () => unknown) => { for (let i = 0; i < 100 && !ok(); i++) await act(async () => { await new Promise((r) => setTimeout(r, 5)); }); expect(ok()).toBeTruthy(); };
const text = () => document.body.textContent ?? "";
const button = (name: string | RegExp) => [...document.querySelectorAll("button")].find((b) => { const said = b.getAttribute("aria-label") ?? b.textContent ?? ""; return typeof name === "string" ? said.trim() === name : name.test(said); }) as HTMLButtonElement;
const press = (name: string | RegExp) => act(async () => { button(name).click(); });
const open = vi.fn(), close = vi.fn();
let root: HTMLElement, listed = 0;
const show = async () => {
  const count = new Count({
    rest: async () => {}, load: async () => undefined, save: async () => {}, ended: (files, at, partly) => void noteDay("w", files, at, partly),
    list: async (folder) => { listed++; const inside = folder ? disk.filter((f) => f.path.startsWith(`${folder}/`)).map((f) => ({ ...f, name: f.path.split("/")[1] as string, kind: "file", hidden: false, blocked: false })) : ["Film", "Notes"].map((name) => ({ path: name, name, kind: "dir", size: 0, hidden: false, blocked: false })); return { entries: inside }; },
  });
  await act(async () => { render(<OverSheet workspace="w" count={count} open={open} onClose={close} />, root); });
  await until(() => count.state.whole && kept().some((d) => d.at >= now) && !text().includes("Counting"));
  return count;
};
beforeEach(() => { sdk.kv.clear(); sdk.settings = { labsOverTime: true }; listed = 0; open.mockClear(); root = document.body.appendChild(document.createElement("div")); });
afterEach(() => { act(() => render(null, root)); root.remove(); });

it("begins honestly with one count, and has nothing to compare", async () => {
  await show();
  expect(kept()).toHaveLength(1);
  expect(text()).toContain("This is the first count");
  expect(text()).toContain("8.0 MB");
  expect(document.querySelector("[role=slider]")).toBeNull();
});

it("says what grew since a day the person chooses, and opens it", async () => {
  sdk.kv.set(DAYS_KEY, { v: 1, days: [past(40, 1), past(8, 4)] });
  await show();
  expect(kept()).toHaveLength(3);
  expect(text()).toContain("3.0 MB more since");
  expect(text()).toContain("Film grew most, by 2.0 MB. Of the kinds of file, Video grew most, by 2.0 MB. There is 1 more file.");
  await press("A month ago");
  expect(text()).toContain("6.0 MB more since");
  await press(/^Film/);
  expect(open).toHaveBeenLastCalledWith("Film", "dir");
  await press(/^new\.md/);
  expect(open).toHaveBeenLastCalledWith("Notes/new.md", "file");
  expect(button(/^old\.md/)).toBeUndefined();
});

it("reads the line by keyboard, begins the comparison there, and holds every number as text", async () => {
  sdk.kv.set(DAYS_KEY, { v: 1, days: [past(40, 1), past(20, 2), past(8, 4)] });
  await show();
  const line = document.querySelector("[role=slider]") as HTMLElement, key = (k: string) => act(async () => { line.dispatchEvent(new KeyboardEvent("keydown", { key: k, bubbles: true, cancelable: true })); });
  expect(line.getAttribute("aria-valuetext")).toContain("8.0 MB, 3 files");
  await key("ArrowLeft"); await key("ArrowLeft");
  expect(line.getAttribute("aria-valuetext")).toContain("3.0 MB, 2 files");
  await key("Enter");
  expect(text()).toContain("5.0 MB more since");
  expect([...document.querySelectorAll("tbody tr")].map((r) => r.children[1]?.textContent)).toEqual(["8.0 MB", "5.0 MB", "3.0 MB", "2.0 MB"]);
  await press(/^Video, 6\.0 MB/);
  expect(line.getAttribute("aria-label")).toContain("Video");
  expect(document.querySelector("tbody tr td")?.textContent).toBe("6.0 MB");
});

it("clears the record only after it was asked again, and begins anew with the next count", async () => {
  sdk.kv.set(DAYS_KEY, { v: 1, days: [past(8, 4)] });
  await show();
  await press("Clear the record…");
  expect(kept()).toHaveLength(2);
  await press("Keep it");
  await press("Clear the record…"); await press("Clear the record");
  await until(() => text().includes("The record is cleared"));
  expect(sdk.kv.has(DAYS_KEY)).toBe(false);
  await press("Count now");
  await until(() => text().includes("This is the first count"));
  expect(kept()).toHaveLength(1);
});

it("keeps nothing with the switch off", async () => {
  sdk.settings = {};
  await noteDay("w", disk, now, false);
  expect(sdk.kv.has(DAYS_KEY)).toBe(false);
});

it("takes the past of a folder along when it gets another name", async () => {
  const fake = fakeCtx({ "Film/a.mp4": "x", "Notes/old.md": "y" });
  await fake.ctx.cap("storage.kv", "set", { key: DAYS_KEY, value: { v: 1, days: [past(8, 4)] } });
  await worker["files.rename.v1"]({ path: "Film", name: "Movies" }, fake.ctx);
  const days = ((await fake.ctx.cap("storage.kv", "get", { key: DAYS_KEY })) as { value: { days: Day[] } }).value.days;
  expect([days[0]?.tops[0]?.[0], days[0]?.big[0]?.[0]]).toEqual(["Movies", "Movies/a.mp4"]);
});
