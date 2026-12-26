// @vitest-environment happy-dom
// Showing one's work with a check-in: a link, something in Mini and a picture, for the team and on one's own.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { wordsIn } from "../src/highlights";
import { key } from "../src/service";
import { shownId, type ShownValue, type Thing } from "../src/workShown";
import { body, button, cap, click, fake, local, LOCAL, mount, must, post, reset, root, saveLocal, settle, SHARED, state } from "./labsHarness";
import { joinRooms, makeRoom } from "./roomHarness";
vi.mock("@mini/sdk", async () => ({ mini: (await import("./labsHarness")).fake }));
const SMALL = { src: "data:image/png;base64,iVBORw0KGgo=", w: 40, h: 30, tone: "#336699" };
const small = vi.fn(async (_: Blob): Promise<typeof SMALL | null> => SMALL);
vi.mock("@mini/sdk/picture", async original => ({ ...await original<object>(), smallPicture: (f: Blob) => small(f) }));
import { App } from "../src/App";

const NOW = local(2026, 12, 10, 16), HOUR = 3_600_000, LINE = "Shipped the importer";
const list = [post("mine", NOW - HOUR, body(`- ${LINE}\n- Wrote notes`, "", ""), { id: "me1", name: "Me" }), post("hers", NOW - 2 * HOUR, body("- Ran interviews", "", ""), { id: "u1", name: "Asha" })];
const mini = fake as unknown as Record<string, unknown>, openItem = vi.fn(() => true), ordinary = cap;
let room: ReturnType<typeof makeRoom<ShownValue>>;
const open = (viewer = false) => { room = makeRoom<ShownValue>("shown", { viewer }); joinRooms([room, makeRoom("replies", { viewer }), makeRoom("highlights", { viewer })]); };
const put = (on: string, line: string, thing: Thing, by: string) => { const v: ShownValue = { ...thing, on, said: list.find(u => u.id === on)?.createdAt ?? 0, words: wordsIn(line), line, name: "" }; room.put(shownId(v, by), v, by, NOW - HOUR / 2); };
const entry = (id: string) => must(root.querySelector<HTMLElement>(`[data-row="${id}"]`), `check-in ${id}`);
const cards = (id: string) => [...entry(id).querySelectorAll(".wk-card")].map(c => c.getAttribute("aria-label"));
const write = async (label: string, text: string) => { const f = must([...root.querySelectorAll("label")].find(l => l.textContent?.startsWith(label))?.querySelector("input") ?? root.querySelector<HTMLInputElement>(`.wk-box input[aria-label="${label}"], .wk-box .wk-name input, .wk-box input:not([type=file])`), label); await act(async () => { f.value = text; f.dispatchEvent(new Event("input", { bubbles: true })); }); await settle(); };
const spec: Thing = { kind: "link", href: "https://example.com/spec", title: "Spec" };

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"], now: NOW }); small.mockClear(); openItem.mockClear();
  Object.assign(state, { context: SHARED, updates: list, people: [{ id: "me1", name: "Me", role: "member" }, { id: "u1", name: "Asha", role: "member" }] });
  mini.shared = { show() {}, onOpen: () => () => {}, onInfo: () => () => {}, discuss() {}, openItem, pick: async () => ({ link: "mini://open?app=dev.mini.teamboard&item=board-1&ws=ws1&prj=p1", title: "Launch plan", app: "Board" }) };
  // The device keeps what the app writes there, so that a draft can come back.
  mini.cap = async (...a: Parameters<typeof cap>) => { if (a[1] === "set") state.store.set(a[2].key, structuredClone(a[2].value)); return ordinary(...a); };
  open();
});
afterEach(async () => { await reset(); mini.cap = ordinary; delete mini.collab; delete mini.shared; vi.useRealTimers(); });

it("puts a pasted link with a line of one's own check-in, and takes it off with Undo", async () => {
  await mount(App);
  expect(entry("hers").textContent).not.toContain("Show your work");
  await click("Show your work");
  await write("Link", "not a page");
  await click("Add");
  expect(root.querySelector('.wk-box [role="alert"]')?.textContent).toContain("not the address of a page");
  await write("Link", "https://example.com/release-plan");
  await write("Name", "The plan");
  await click("Add");
  expect(cards("mine")).toEqual([`Open “The plan” on example.com, for ${LINE}`]);
  expect(entry("mine").querySelector("a.wk-card")?.getAttribute("rel")).toBe("noopener noreferrer");
  expect(room.entries()[0]?.value).toMatchObject({ kind: "link", href: "https://example.com/release-plan", title: "The plan", line: LINE });
  await click("Take off “The plan”");
  expect(cards("mine")).toEqual([]);
  await click("Undo");
  expect(cards("mine")).toHaveLength(1);
});

it("chooses something of the team in Mini and opens it in its app", async () => {
  await mount(App);
  await click("Show your work"); await click("Choose from Mini");
  await click("Add");
  expect(cards("mine")).toEqual([`Open Launch plan in Board, for ${LINE}`]);
  await act(async () => { must(entry("mine").querySelector<HTMLElement>(".wk-card"), "card").click(); });
  expect(openItem).toHaveBeenCalledWith(expect.objectContaining({ app: "dev.mini.teamboard", key: "board-1", context: expect.objectContaining({ project: "p1" }) }));
});

it("takes a dropped picture, opens it large, and says why when it cannot be read", async () => {
  await mount(App);
  const drop = async (file: File) => { const e = new Event("ondrop" in document.body ? "drop" : "Drop" /* as Preact names it where the page has no such event */, { bubbles: true, cancelable: true }); Object.assign(e, { dataTransfer: { types: ["Files"], files: [file], getData: () => "" } }); await act(async () => { must(entry("mine").querySelector(".wk"), "place").dispatchEvent(e); }); await settle(); };
  await drop(new File(["x"], "import screen.png", { type: "image/png" }));
  await click("Add");
  expect(cards("mine")).toEqual([`Look at the picture “import screen”, for ${LINE}`]);
  await act(async () => { must(entry("mine").querySelector<HTMLElement>(".wk-card"), "card").click(); }); await settle();
  expect(document.querySelector<HTMLImageElement>('[role="dialog"] img')?.alt).toBe("import screen");
  await act(async () => { must(document.querySelector<HTMLElement>('[role="dialog"] [aria-label^="Close"]'), "close").click(); }); await settle();
  small.mockResolvedValueOnce(null);
  await drop(new File(["x"], "b.png", { type: "image/png" }));
  expect(root.querySelector('.wk-box [role="alert"]')?.textContent).toContain("could not be read");
});

it("shows a teammate's cards without a way to change them, and leaves out what somebody else put there", async () => {
  put("hers", "Ran interviews", spec, "u1"); put("hers", "Ran interviews", { ...spec, href: "https://example.com/other", title: "Other" }, "me1");
  put("hers", "Ran interviews", { kind: "item", link: "mini://open?app=dev.mini.notes&item=n1&ws=ws1&prj=secret", title: "Hidden name" }, "u1");
  await mount(App);
  expect(cards("hers")).toHaveLength(2);
  expect(entry("hers").textContent).not.toContain("Hidden name");
  expect(entry("hers").textContent).toContain("Not in this project");
  expect(entry("hers").querySelector('[aria-label^="Take off"]')).toBeNull();
});

it("lets somebody who only reads look, and offers nothing to add", async () => {
  open(true); put("mine", LINE, spec, "me1");
  await mount(App);
  expect(cards("mine")).toHaveLength(1);
  expect(button("Show more")).toBeUndefined();
  expect(entry("mine").querySelector('[aria-label^="Take off"]')).toBeNull();
});

it("says when it could not be saved and keeps what was written", async () => {
  await mount(App);
  await click("Show your work"); await write("Link", "https://example.com/spec");
  room.fail = Object.assign(new Error("x"), { collabCode: "collab_too_large" });
  await click("Add");
  expect(root.querySelector('.wk-box [role="alert"]')?.textContent).toContain("as much shown work as it can");
  expect(root.querySelector<HTMLInputElement>(".wk-name input")?.value).toBe("Spec");
});

it("keeps it on this device in one's own workspace", async () => {
  delete mini.collab; state.context = LOCAL;
  saveLocal([post("1", NOW - HOUR, body(`- ${LINE}`, "", ""))]);
  await mount(App);
  await click("Show your work"); await write("Link", "example.com/spec");
  await click("Add");
  expect(cards("1")).toEqual([`Open “Spec” on example.com, for ${LINE}`]);
  expect(state.store.get(key(LOCAL, "shown"))).toMatchObject([{ kind: "link", href: "https://example.com/spec" }]);
});

const area = (label: string) => must([...root.querySelectorAll("label, .field")].find(l => l.textContent?.startsWith(label))?.querySelector("textarea") ?? root.querySelector<HTMLTextAreaElement>(".composer textarea"), label);
const type = async (label: string, text: string) => { await act(async () => { const a = area(label); a.value = text; a.dispatchEvent(new Event("input", { bubbles: true })); }); await settle(); };
const waiting = () => [...root.querySelectorAll('[aria-label="What goes with your check-in"] .wk-card')].map(c => c.getAttribute("aria-label"));

it("goes with the check-in that is being written, and stays with the draft until it is posted", async () => {
  await mount(App);
  await type("Completed", "- Drew the icons");
  await click("Add a link or picture"); await write("Link", "https://example.com/icons");
  await click("Add");
  expect(waiting()).toEqual(["Open “Icons” on example.com, for Drew the icons"]);
  expect(room.entries()).toEqual([]);
  // Closed and opened again: it is still there, and can be taken off.
  await act(async () => { render(null, root); }); open();
  await mount(App);
  expect(waiting()).toHaveLength(1);
  await click("Take off “Icons”");
  expect(waiting()).toEqual([]);
});

it("comes back with the words when a check-in on one's own is taken back", async () => {
  delete mini.collab; state.context = LOCAL; saveLocal([]);
  await mount(App);
  await type("Completed", "- Fixed the tap");
  await click("Add a link or picture"); await write("Link", "https://example.com/tap"); await click("Add");
  await click("Post check-in"); await settle();
  expect(root.querySelectorAll("article .wk-card")).toHaveLength(1);
  await click("Undo"); await settle();
  expect(waiting()).toEqual(["Open “Tap” on example.com, for Fixed the tap"]);
  expect(state.store.get(key(LOCAL, "shown"))).toEqual([]);
});

it("is posted with the words, and what could not go is tried again without posting twice", async () => {
  await mount(App);
  await type("Completed", "- Drew the icons");
  await click("Add a link or picture"); await write("Link", "https://example.com/icons"); await click("Add");
  room.fail = Object.assign(new Error("x"), { collabCode: "collab_too_large" });
  await click("Post check-in"); await settle();
  expect(root.textContent).toContain("Check-in posted");
  expect(waiting()).toEqual([]);
  expect(entry("posted").textContent).toContain("did not go with this check-in");
  room.fail = null;
  await click("Try again with “Icons”");
  expect(cards("posted")).toEqual(["Open “Icons” on example.com, for Drew the icons"]);
  expect(entry("posted").textContent).not.toContain("did not go");
});
