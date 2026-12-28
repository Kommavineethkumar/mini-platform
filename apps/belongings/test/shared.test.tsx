// @vitest-environment happy-dom
// The team's things in the real view, over the real worker and a team room in memory.
import { createTestHost } from "@mini/sdk/testing";
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import manifest from "../manifest.json";
import worker from "../src/worker";
import { createTeam } from "./teamRoom";

type Listener = (v: unknown) => void;
const shell = vi.hoisted(() => ({
  call: (_action: string, _input: unknown): Promise<unknown> => Promise.resolve(), cap: (_c: string, _op: string, _args: unknown): Promise<unknown> => Promise.resolve({}), collab: undefined as unknown, listeners: new Map<string, Set<Listener>>(),
  shown: [] as unknown[], linkable: [] as unknown[], did: [] as string[], toasts: [] as { text: string; view?: unknown }[], front: undefined as ((active: boolean) => void) | undefined, settings: {} as Record<string, unknown>, open: undefined as ((key: string) => void) | undefined,
}));
vi.mock("@mini/sdk", () => {
  const call = (action: string, input: unknown) => shell.call(action, input);
  return { mini: {
    app: { id: "dev.mini.belongings" }, context: { workspace: "local:ws_1" }, view: { params: {} }, ui: { setTitle: () => {} }, typed: () => ({ call }), call, cap: (capability: string, op: string, args: unknown) => shell.cap(capability, op, args),
    on: (name: string, fn: Listener) => { const set = shell.listeners.get(name) ?? new Set(); shell.listeners.set(name, set.add(fn)); return () => set.delete(fn); },
    onActive: (fn: (active: boolean) => void) => { shell.front = fn; fn(true); return () => {}; }, get settings() { return shell.settings; }, notify: { toast: async (t: { text: string }) => { shell.toasts.push(t); } },
    activeInterval: () => () => {}, get collab() { return shell.collab; },
    shared: { did: (words: string, item?: { key: string; title: string }) => { shell.did.push(item ? `${item.title}: ${words}` : words); }, gone: (key: string) => { shell.did.push(`gone: ${key}`); }, show: (s: unknown) => { shell.shown.push(s); }, linkable: (i: unknown) => { shell.linkable.push(i); }, onOpen: (fn: (key: string) => void) => { shell.open = fn; return () => {}; } },
  } };
});
import { App } from "../src/App";

const THUMB = `data:image/jpeg;base64,/9j/${"A".repeat(40)}`;
const team = createTeam();
let host: ReturnType<typeof createTestHost>, restore: () => void, root: HTMLElement;
const settle = async () => { for (let i = 0; i < 8; i++) await act(async () => { await new Promise((r) => setTimeout(r, 0)); }); };
const nameOf = (e: Element) => e.getAttribute("aria-label") ?? (e as HTMLElement).textContent?.replace(/\u00a0/g, " ").trim() ?? "";
const buttons = () => [...document.querySelectorAll<HTMLElement>("button,[role=menuitem],[role=tab]")];
function button(name: string): HTMLElement {
  const all = buttons(), hit = all.filter((b) => nameOf(b) === name).pop() ?? all.find((b) => nameOf(b).startsWith(name)) ?? all.find((b) => nameOf(b).includes(name));
  if (!hit) throw new Error(`No “${name}” among ${all.map(nameOf).join(" | ")}`);
  return hit;
}
const has = (name: string) => buttons().some((b) => nameOf(b) === name);
const press = async (name: string) => { const b = button(name); await act(async () => { b.focus(); b.click(); }); await settle(); };
const does = async (work: () => void) => { await act(async () => { work(); }); await settle(); };
function input(label: string): HTMLInputElement {
  const el = [...document.querySelectorAll<HTMLInputElement>("input,textarea")].filter((i) => [...(i.labels ?? [])].some((l) => l.textContent === label) || i.getAttribute("aria-label") === label).pop();
  if (!el) throw new Error(`No field “${label}”`);
  return el;
}
async function type(label: string, value: string) {
  const el = input(label);
  await act(async () => { el.value = value; el.dispatchEvent(new Event("input", { bubbles: true })); el.dispatchEvent(new Event("change", { bubbles: true })); });
}
const text = () => (document.body.textContent ?? "").replace(/\u00a0/g, " ");
const rows = (heading: string) => [...([...root.querySelectorAll("section")].find((s) => s.querySelector("h2")?.textContent === heading)?.querySelectorAll("li") ?? [])].map((li) => (li.querySelector("button")?.textContent ?? "").replace(/\u00a0/g, " ").replaceAll(" · , ", " · "));
async function mount(scope = team.scope()) { team.state.scope = scope; await act(async () => { render(<App />, root); }); await settle(); }

const asha = { id: "u1", name: "Asha" }, me = { id: "me", name: "Ben" }, cleo = { id: "u3", name: "Cleo" };
const drill = { kind: "item", name: "Drill", place: "Shelf", owner: asha }, camera = { kind: "item", name: "Camera", owner: asha, ask: true };

beforeEach(() => {
  host = createTestHost({ manifest, now: new Date(2026, 11, 24, 10), kv: { money: { v: 1, currency: "EUR" } } });
  restore = host.clock.install();
  shell.call = (action, input) => host.run(worker, action, input);
  shell.cap = async (capability, op, args) => (op === "getMany" ? host.ctx.cap(capability, op, args) : {});
  shell.collab = team.collab; shell.listeners.clear(); shell.shown.length = 0; shell.linkable.length = 0; shell.did.length = 0; shell.toasts.length = 0; shell.settings = {};
  vi.stubGlobal("matchMedia", () => ({ matches: false, addEventListener() {}, removeEventListener() {} }));
  Element.prototype.scrollIntoView = () => {};
  root = document.body.appendChild(document.createElement("div"));
});
afterEach(async () => { await act(async () => { render(null, root); }); document.body.innerHTML = ""; team.reset(); restore(); vi.unstubAllGlobals(); });

describe("a personal workspace", () => {
  it("shows nothing of teams", async () => {
    await mount(team.scope("owner", "personal"));
    expect(document.querySelector('[aria-label="Whose things"]')).toBeNull();
    expect(text()).toContain("What do you own, and where is it?");
  });
});

describe("sharing a thing of one's own", () => {
  it("sends the team only what the form shows, and takes it back", async () => {
    await host.run(worker, "belongings.add.v1", { name: "Projector", place: "Cellar", price: 450, serial: "SN-77", note: "Gift from Dad" });
    await mount();
    await press("Projector");
    await press("More for Projector");
    await press("Share with Studio…");
    expect(text()).toContain("The price, serial number, notes and photos stay with you.");
    await type("Good to know (optional)", "The cable is in the box");
    await press("Share it");
    const [[key, value]] = Object.entries(team.values()) as [[string, object]];
    expect(value).toEqual({ kind: "item", name: "Projector", place: "Cellar", about: "The cable is in the box", owner: me, ask: true });
    expect(text()).toContain("Studio sees it.");
    // The page of a thing of one's own is not an item others can open.
    expect(shell.shown.at(-1)).toBeNull();
    await press("Open");
    expect(shell.shown.at(-1)).toEqual({ key, title: "Projector" });
    expect(text()).toContain("Everyone in Studio sees this page.");
    await press("More for Projector");
    await press("Stop sharing");
    expect(team.values()).toEqual({});
    expect(shell.shown.at(-1)).toBeNull();
    await press("Undo");
    expect(Object.keys(team.values())).toEqual([key]);
    expect(shell.did).toEqual(["Projector: shared it", `gone: ${key}`, "Projector: undid that"]);
  });
  it("has an Undo that leaves it as it is where somebody shared it again since", async () => {
    team.put("me", "i:1", { ...drill, owner: me });
    await mount(); await press("Studio"); await press("Drill"); await press("More for Drill"); await press("Stop sharing");
    const newer = { ...drill, place: "Workshop", owner: me, holder: { ...asha, since: "2026-12-24" } };
    await does(() => { team.put("me", "i:1", newer); }); await press("Undo");
    expect(team.values()["i:1"]).toEqual(newer);
    expect(text()).toContain("Someone changed this first");
  });
  it("shows the team its picture only when the person says so", async () => {
    const { thing } = await host.run(worker, "belongings.add.v1", { name: "Projector" }) as { thing: { id: string } };
    await host.run(worker, "belongings.photo.add.v1", { id: thing.id, photo: `${THUMB}BBBB`, thumb: THUMB });
    await mount();
    const share = async () => { await press("Projector"); await press("More for Projector"); await press("Share with Studio…"); };
    const pictures = () => [...document.querySelectorAll<HTMLImageElement>(`img[src="${THUMB}"]`)].length;
    await share();
    expect(text()).toContain("notes and other photos stay with you.");
    expect(input("Show this picture to Studio").checked).toBe(false);
    await press("Share it");
    expect(Object.keys(team.values())).toEqual([`i:${thing.id}`]);
    await press("Undo");
    expect(team.values()).toEqual({});
    await press("More for Projector"); await press("Share with Studio…");
    await does(() => input("Show this picture to Studio").click());
    await press("Share it");
    expect(team.values()[`p:${thing.id}`]).toEqual({ kind: "picture", url: THUMB });
    await press("Open");
    expect(pictures()).toBe(2); // the row and the page
    // Taken off, brought back, and gone with the thing.
    await press("More for Projector"); await press("Change what Studio sees…");
    await press("Take the picture off"); await press("Save changes");
    expect(Object.keys(team.values())).toEqual([`i:${thing.id}`]);
    await press("Undo");
    expect(team.values()[`p:${thing.id}`]).toEqual({ kind: "picture", url: THUMB });
    await press("More for Projector"); await press("Stop sharing");
    expect(team.values()).toEqual({});
    await press("Undo");
    expect(Object.keys(team.values()).sort()).toEqual([`i:${thing.id}`, `p:${thing.id}`]);
  });
});

/** Adding to one's own list, and a change that was refused, are nobody's news. */
describe("what the team is told of", () => {
  it("each change once it is saved, from the row or the page, without names or notes", async () => {
    team.put("u1", "i:1", drill); team.put("u1", "i:2", { ...drill, name: "Ladder" });
    await host.run(worker, "belongings.add.v1", { name: "My lamp" });
    await mount();
    await press("Studio");
    await press("Drill");
    await press("Take it"); await press("Undo");
    await press("Take it"); await press("Close"); await press("Drill is back");
    expect(shell.did).toEqual(["Drill: took it", "Drill: undid that", "Drill: took it", "Drill: brought it back"]);
    shell.did.length = 0;
    await press("Ladder");
    team.state.refuse = "collab_conflict";
    await press("Take it");
    expect(shell.did).toEqual([]);
  });
});

describe("borrowing", () => {
  it("takes a free thing, says when it is back, and returns it", async () => {
    team.put("u1", "i:1", drill);
    await mount();
    await press("Studio");
    expect(rows("Everything shared")).toEqual([expect.stringContaining("Free · Shelf")]);
    // To a screen reader it is a list, and the dot is not read.
    expect([...root.querySelectorAll("ul")].map((l) => l.getAttribute("role"))).toEqual(["list"]);
    expect([...root.querySelectorAll("ul [aria-hidden]")].some((e) => e.textContent?.includes("·"))).toBe(true);
    await press("Drill");
    await press("Take it");
    expect(text()).toContain("You have it: Drill");
    expect(team.values()["i:1"].holder).toEqual({ ...me, since: "2026-12-24" });
    await press("Say when it's back");
    await type("Back by", "2026-12-30");
    await press("Save");
    expect(text()).toContain("You have it since today, back by 30 Dec");
    expect(rows("You have")).toHaveLength(1);
    await press("It's back");
    expect(team.values()["i:1"]).toEqual({ ...drill, had: [{ ...me, since: "2026-12-24", until: "2026-12-24" }] });
    // The newest message comes first.
    await does(() => buttons().find((b) => nameOf(b) === "Undo")?.click());
    expect(team.values()["i:1"].holder).toEqual({ ...me, since: "2026-12-24", back: "2026-12-30" });
  });

  it("asks first where people ask first, and can take the ask back", async () => {
    team.put("u1", "i:1", camera);
    await mount();
    await press("Studio");
    await press("Camera");
    expect(buttons().map(nameOf)).not.toContain("Take it");
    await press("Ask for it");
    await type("When or what for (optional)", "Friday's demo");
    await press("Ask for it");
    expect(team.values()["a:1~me"]).toEqual({ kind: "ask", name: "Ben", note: "Friday's demo" });
    expect(text()).toContain("Asha sees that here.");
    await does(() => team.put("u1", "a:1~me", { kind: "ask", name: "Ben", note: "Friday's demo", no: "Asha" }));
    expect(text()).toContain("Asha said not now. You can ask again.");
    await press("Ask again");
    await press("Ask for it");
    await press("I don't need it any more");
    expect(team.values()).toEqual({ "i:1": camera });
  });

  it("hands a thing over from the list, and the answered ask goes away on its own", async () => {
    team.put("me", "i:1", { ...camera, owner: me });
    await mount();
    await does(() => { team.put("u3", "a:1~u3", { kind: "ask", name: "Cleo", note: "Saturday" }); });
    expect(nameOf(button("Studio"))).toBe("Studio1 for you");
    await press("Studio");
    expect(rows("For you")).toEqual([expect.stringContaining("Cleo asks for it: Saturday")]);
    await press("Hand Camera to Cleo");
    expect(team.values()["i:1"].holder).toEqual({ ...cleo, since: "2026-12-24" });
    expect(rows("For you")).toEqual([]);
  });

  it("says no without taking the ask from its writer", async () => {
    team.put("me", "i:1", { ...camera, owner: me });
    team.put("u3", "a:1~u3", { kind: "ask", name: "Cleo" });
    await mount();
    await press("Studio");
    await press("Camera");
    await press("Not now, Cleo");
    expect(team.values()["a:1~u3"]).toEqual({ kind: "ask", name: "Cleo", no: "Ben" });
    expect(text()).not.toContain("Asked for by");
  });

  it("says who was first when two take it at once", async () => {
    team.put("u1", "i:1", drill);
    await mount();
    await press("Studio");
    await press("Drill");
    team.state.refuse = "collab_conflict";
    await press("Take it");
    expect(text()).toContain("Someone changed this first.");
    expect(team.values()["i:1"]).toEqual(drill);
  });

  it("keeps what was typed when someone takes the thing meanwhile", async () => {
    team.put("me", "i:1", { ...camera, owner: me });
    await mount();
    await press("Studio");
    await press("Camera");
    await press("More for Camera");
    await press("Change what Studio sees…");
    await type("Where it is kept (optional)", "Safe");
    await does(() => { team.put("u3", "i:1", { ...camera, owner: me, holder: { ...cleo, since: "2026-12-24" } }); });
    await press("Save changes");
    expect(team.values()["i:1"]).toEqual({ ...camera, owner: me, place: "Safe", holder: { ...cleo, since: "2026-12-24" } });
  });
});

describe("booking", () => {
  it("books days, says which are taken, and takes them back", async () => {
    team.put("u1", "i:1", { ...drill, next: [{ ...cleo, from: "2027-01-03", to: "2027-01-05" }] });
    await mount();
    await press("Studio");
    expect(rows("Everything shared")).toEqual([expect.stringContaining("Free until 3 Jan, then booked by Cleo")]);
    await press("Drill");
    expect(buttons().map(nameOf)).not.toContain("Take away Cleo, 3 to 5 Jan");
    await press("Book days");
    expect(text()).toContain("Taken already: 3 to 5 Jan (Cleo).");
    // It begins with tomorrow, and the last day never stays before the first.
    expect([input("From").value, input("Until").value]).toEqual(["2026-12-25", "2026-12-25"]);
    await type("From", "2027-01-05");
    expect(input("Until").value).toBe("2027-01-05");
    await press("Book it");
    expect(text()).toContain("Cleo has booked 3 to 5 Jan. Pick other days.");
    await type("From", "2026-12-28");
    await type("Until", "2026-12-29");
    // Cleo needs it earlier after all, while the form is open: the second one hears of it and loses nothing.
    await does(() => { team.put("u3", "i:1", { ...drill, next: [{ ...cleo, from: "2026-12-29", to: "2027-01-05" }] }); });
    await press("Book it");
    expect(text()).toContain("Cleo has booked 29 Dec to 5 Jan. Pick other days.");
    await type("Until", "2026-12-28");
    await press("Book it");
    expect(text()).toContain("Booked 28 Dec: Drill");
    expect(team.values()["i:1"].next).toEqual([{ ...me, from: "2026-12-28", to: "2026-12-28" }, { ...cleo, from: "2026-12-29", to: "2027-01-05" }]);
    await press("I don't need it 28 Dec");
    expect(team.values()["i:1"].next).toHaveLength(1);
    // The newest message comes first.
    await does(() => buttons().find((b) => nameOf(b) === "Undo")?.click());
    expect(team.values()["i:1"].next).toHaveLength(2);
  });
  it("puts what I booked for today at the top, and one press takes it", async () => {
    team.put("u1", "i:1", { ...drill, next: [{ ...me, from: "2026-12-24", to: "2026-12-26" }, { ...cleo, from: "2026-12-27", to: "2026-12-27" }] });
    await mount();
    await press("Studio");
    expect(rows("For you")).toEqual([expect.stringContaining("You have booked it until 26 Dec")]);
    await press("Take Drill");
    expect(text()).toContain("You have it: Drill. Cleo has booked it from 27 Dec.");
    expect(team.values()["i:1"]).toEqual({ ...drill, had: undefined, holder: { ...me, since: "2026-12-24", back: "2026-12-26" }, next: [{ ...cleo, from: "2026-12-27", to: "2026-12-27" }] });
  });
  it("tells the one who has it that the next person needs it tomorrow", async () => {
    team.put("u1", "i:1", { ...drill, holder: { ...me, since: "2026-12-20" }, next: [{ ...cleo, from: "2026-12-25", to: "2026-12-26" }] });
    await mount();
    await press("Studio");
    expect(rows("For you")).toEqual([expect.stringContaining("Cleo has booked it from tomorrow")]);
    await press("Drill is back");
    expect(rows("For you")).toEqual([]);
  });
});

describe("one that does not work", () => {
  it("says so to everyone, and nobody but its owner takes it", async () => {
    team.put("u1", "i:1", drill);
    await mount();
    await press("Studio");
    await press("Drill");
    await press("More for Drill");
    await press("Say it does not work");
    expect(text()).toContain("Asha looks after it and sees this first.");
    await type("What is wrong (optional)", "The bit is stuck");
    await press("Tell the team");
    expect(team.values()["i:1"].fault).toEqual({ ...me, on: "2026-12-24", note: "The bit is stuck" });
    expect(text()).toContain("You, today: The bit is stuck");
    expect(rows("Everything shared")).toEqual([expect.stringContaining("Does not work · Shelf")]);
    expect(buttons().map(nameOf)).not.toContain("Take it");
    button("Ask for it");
    expect(buttons().map(nameOf)).not.toContain("More for Drill"); // there is nothing more to do with it
    await press("It works again");
    expect(team.values()["i:1"]).not.toHaveProperty("fault");
  });
  it("waits for whoever looks after it, at the top of the list", async () => {
    team.put("me", "i:1", { ...drill, owner: me, fault: { ...cleo, on: "2026-12-22", note: "No light" } });
    await mount();
    expect(nameOf(button("Studio"))).toContain("1");
    await press("Studio");
    expect(rows("For you")).toEqual([expect.stringContaining("Does not work. Cleo, 22 Dec: No light")]);
    await press("Drill works again");
    expect(rows("For you")).toEqual([]);
    expect(team.values()["i:1"]).not.toHaveProperty("fault");
    await press("Undo");
    expect(team.values()["i:1"].fault).toMatchObject({ note: "No light" });
  });
  it("can be put right by anyone, from the menu", async () => {
    team.put("u1", "i:1", { ...drill, fault: { ...cleo, on: "2026-12-22" } });
    await mount(team.scope("member"));
    await press("Studio");
    await press("Drill");
    expect(buttons().map(nameOf)).not.toContain("It works again");
    await press("More for Drill");
    await press("It works again");
    expect(text()).toContain("It works again: Drill");
    expect(team.values()["i:1"]).not.toHaveProperty("fault");
  });
});

it("makes a second change while the first is still on its way", async () => {
  team.put("u1", "i:1", drill);
  await mount();
  await press("Studio");
  await press("Drill");
  await act(async () => { button("Take it").click(); });
  await act(async () => { button("It's back").click(); });
  await settle();
  expect(text()).not.toContain("Someone changed this first.");
  expect(team.values()["i:1"].had).toHaveLength(1);
  expect(team.values()["i:1"]).not.toHaveProperty("holder");
});

describe("the list as a message", () => {
  it("is copied with everyone's name, my own too", async () => {
    const writeText = vi.fn(async (_: string) => {});
    vi.stubGlobal("navigator", { ...navigator, languages: ["en"], language: "en", clipboard: { writeText } });
    team.put("u1", "i:1", { ...drill, holder: { ...me, since: "2026-12-20" } });
    await mount();
    await press("Studio");
    await press("More");
    await press("Copy as text");
    expect(writeText).toHaveBeenCalledWith("What Studio shares, 24 December 2026\n\n1 thing, 1 in use.\n\nShelf\nDrill: Ben has it since 20 Dec. Asha looks after it.");
    expect(text()).toContain("Copied as text");
  });
});

describe("looking for what everyone has", () => {
  const check = { kind: "check", ...asha, on: "2026-12-24" }, tent = { kind: "item", name: "Tent", owner: me };
  it("is started by whoever manages, and each thing is answered for by who has it", async () => {
    team.put("u1", "i:1", { ...drill, holder: { ...me, since: "2026-12-20" } });
    team.put("me", "i:2", tent);
    team.put("u1", "i:3", { ...camera, holder: { ...cleo, since: "2026-12-20" } });
    await mount(team.scope("owner"));
    await press("Studio");
    await press("More");
    await press("Check what is where");
    expect(text()).toContain("Everyone in Studio is asked where the 3 shared things are");
    await press("Ask everyone");
    expect(team.values()["c:now"]).toEqual({ kind: "check", ...me, on: "2026-12-24" });
    expect(text()).toContain("0 of 3 looked for.");
    expect(rows("For you")).toEqual([expect.stringContaining("Do you still have it?"), expect.stringContaining("Is it still there?")]);
    await press("I still have Drill");
    expect(team.values()["s:1"]).toEqual({ kind: "seen", ...me, on: "2026-12-24" });
    await press("TTent");
    await press("I can't find it");
    expect(team.values()["s:2"]).toEqual({ kind: "seen", ...me, on: "2026-12-24", not: true });
    expect(text()).toContain("Not found by you, today");
    expect(text()).toContain("2 of 3 looked for, 1 not found.");
    await press("Show the 2 still to find");
    expect(rows("Everything shared").map((r) => r.slice(0, 4))).toEqual(["Came", "TTen"]);
    await press("Show all things");
    await press("I found it");
    expect(team.values()["s:2"]).not.toHaveProperty("not");
    await press("End the check");
    expect(team.values()).not.toHaveProperty("c:now");
    // The newest notice is first.
    const undo = buttons().find((b) => nameOf(b) === "Undo");
    await does(() => undo?.click());
    expect(team.values()).toHaveProperty("c:now");
  });
  it("has an Undo that leaves alone the check a teammate started since", async () => {
    const newer = { kind: "check", id: "u1", name: "Asha", on: "2026-12-24" };
    team.put("me", "i:1", drill); team.put("me", "c:now", { ...newer, ...me, on: "2026-12-20" });
    await mount(team.scope("admin")); await press("Studio"); await press("End the check");
    await does(() => { team.put("u1", "c:now", newer); });
    await does(() => buttons().find((b) => nameOf(b) === "Undo")?.click());
    expect(team.values()["c:now"]).toEqual(newer);
  });
  it("is not offered to someone who does not manage, who still answers", async () => {
    team.put("me", "i:2", tent);
    team.put("u1", "c:now", check);
    await mount();
    await press("Studio");
    expect(text()).toContain("Asha asks everyone to look for what they have, since today.");
    await press("More");
    for (const no of ["Check what is where", "End the check"]) expect(buttons().map(nameOf)).not.toContain(no);
    await press("More");
    await press("Tent is there");
    expect(text()).toContain("It was found.");
  });
  it("tells the owner what another did not find, until somebody has it in hand", async () => {
    team.put("me", "i:2", tent);
    team.put("u3", "s:2", { kind: "seen", ...cleo, on: "2026-12-23", not: true });
    await mount();
    await press("Studio");
    expect(rows("For you")).toEqual([expect.stringContaining("Not found by Cleo, 23 Dec")]);
    await press("TTent");
    await press("Take it");
    expect(rows("For you")).toEqual([]);
    expect(team.values()).not.toHaveProperty("s:2");
    // Taken by mistake: what Cleo said is said again.
    await press("Undo");
    expect(team.values()["i:2"]).not.toHaveProperty("holder"); expect(team.values()["s:2"]).toEqual({ kind: "seen", ...cleo, on: "2026-12-23", not: true });
  });
  it("counts the answer of someone where it is still the day before", async () => {
    team.put("me", "i:2", tent);
    team.put("u1", "c:now", { ...check, on: "2026-12-25" });
    await mount();
    await press("Studio");
    expect(text()).toContain("since today");
    await press("Tent is there");
    expect(text()).toContain("It was found.");
  });
});

describe("somebody else to look after it", () => {
  const owned = (name: string, who = me) => ({ kind: "item", name, owner: who }), offer = (who: { id: string; name: string }, of = who.id) => ({ kind: "offer", ...who, on: "2026-12-24", of });
  it("is asked for all of a person's things at once, or for some", async () => {
    for (const [i, name] of ["Drill", "Lamp", "Tent"].entries()) team.put("me", `i:${i}`, owned(name));
    team.put("u1", "i:9", camera);
    await mount();
    await press("Studio");
    await press("More");
    await press("Find someone to look after yours");
    await does(() => input("Lamp").click());
    await press("Ask everyone");
    expect(team.values()).toMatchObject({ "o:0": offer(me), "o:2": offer(me) });
    expect(team.values()).not.toHaveProperty("o:1");
    expect(text()).toContain("Studio sees that 2 things need someone");
    expect(shell.did).toEqual(["asked for someone else to look after 2 things"]);
    // Asked for again by its new owner, it is no longer this person's to take back.
    await does(() => { team.put("u1", "o:2", offer(asha)); });
    await press("Undo");
    expect(Object.keys(team.values()).filter((k) => k.startsWith("o:"))).toEqual(["o:2"]);
  });
  it("is one press for a teammate, who is asked from then on", async () => {
    team.put("u1", "i:1", { ...drill, ask: true });
    team.put("u1", "o:1", offer(asha));
    await mount();
    await press("Studio");
    expect(rows("Needs someone to look after it")).toEqual([expect.stringContaining("Asha can't look after it any more.")]);
    await press("I'll look after Drill");
    expect(team.values()["i:1"]).toMatchObject({ owner: me, ask: true });
    expect(team.values()).not.toHaveProperty("o:1");
    expect(text()).toContain("You look after it now: Drill");
    await press("Undo");
    expect(team.values()).toMatchObject({ "i:1": { owner: asha }, "o:1": offer(asha) });
  });
  it("says so when a teammate was quicker", async () => {
    team.put("u1", "i:1", drill);
    team.put("u1", "o:1", offer(asha));
    await mount();
    await press("Studio");
    team.state.refuse = "collab_conflict";
    await press("I'll look after Drill");
    expect(text()).toContain("Someone changed this first.");
    expect(team.values()).toMatchObject({ "i:1": { owner: asha }, "o:1": offer(asha) });
  });
  it("is asked by a manager for the things of somebody who left, on the page or for all of them", async () => {
    team.put("me", "i:0", owned("Lamp"));
    team.put("u1", "i:1", drill);
    await mount(team.scope("admin"));
    await press("Studio");
    await press("More");
    await press("Find someone to look after things");
    expect(text()).toContain("Looked after by");
    await press("Cancel");
    await press("Drill");
    await press("More for Drill");
    await press("Find someone to look after it");
    expect(team.values()["o:1"]).toEqual(offer(me, asha.id));
    expect(text()).toContain("Asha no longer looks after it.");
    await press("Stop asking");
    expect(team.values()).not.toHaveProperty("o:1");
    await press("More for Drill");
    await press("Look after it myself");
    expect(team.values()["i:1"].owner).toEqual(me);
  });
});

describe("asking for it back", () => {
  const out = (name: string, holder = asha, owner = me) => ({ kind: "item", name, owner, holder: { ...holder, since: "2026-12-01" } });
  const recall = (o: object = {}) => ({ kind: "recall", ...me, on: "2026-12-24", by: "2026-12-31", of: "u1", ...o });
  it("asks for one thing by a day, and stops", async () => {
    team.put("me", "i:1", out("Drill"));
    await mount();
    await press("Studio"); await press("Drill"); await press("Ask for it back");
    await type("Back by", "2026-12-20"); await press("Ask for it back");
    expect(text()).toContain("Pick today or a later day.");
    // The field says it too, until it is right.
    const day = input("Back by"), said = document.getElementById(day.getAttribute("aria-describedby") ?? "");
    expect([day.getAttribute("aria-invalid"), said?.textContent]).toEqual(["true", "Pick today or a later day."]);
    await type("Back by", "2026-12-29"); await press("Ask for it back");
    expect(team.values()["b:1"]).toEqual(recall({ by: "2026-12-29" }));
    expect(text()).toContain("You asked Asha to bring it back by 29 Dec.");
    expect(shell.did).toEqual(["Drill: asked for it back"]);
    await press("Stop asking");
    expect(team.values()).not.toHaveProperty("b:1");
    await does(() => buttons().find((b) => nameOf(b) === "Undo")?.click());
    expect(team.values()["b:1"]).toEqual(recall({ by: "2026-12-29" }));
  });
  it("asks once for all that somebody has, and takes that back", async () => {
    for (const [i, name] of ["Drill", "Lamp", "Tent"].entries()) team.put("me", `i:${i}`, out(name));
    team.put("me", "i:7", out("Rope", cleo)); team.put("u1", "i:8", out("Saw", asha, cleo));
    await mount();
    await press("Studio"); await press("Drill"); await press("Ask for it back");
    expect([...document.querySelectorAll("[role=dialog] label")].map((l) => l.textContent)).toEqual(expect.arrayContaining(["Drill", "Lamp", "Tent"]));
    expect([input("Drill").checked, input("Lamp").checked]).toEqual([true, false]);
    await press("Pick all 3");
    await press("Ask for 3 things");
    expect(Object.keys(team.values()).filter((k) => k.startsWith("b:"))).toEqual(["b:0", "b:1", "b:2"]);
    expect(shell.did).toEqual(["asked for 3 things back"]);
    expect(text()).toContain("Asha is asked to bring back 3 things");
    await press("Undo");
    expect(Object.keys(team.values()).filter((k) => k.startsWith("b:"))).toEqual([]);
  });
  it("waits at the top for whoever has it, and Undo asks again", async () => {
    team.put("u1", "i:1", out("Drill", me, asha)); team.put("u1", "b:1", recall({ ...asha, of: "me" }));
    await mount();
    await press("Studio");
    expect(rows("For you")).toEqual([expect.stringContaining("Asha asks for it back by 31 Dec")]);
    await press("Drill is back");
    expect(team.values()["i:1"]).not.toHaveProperty("holder");
    expect(team.values()).not.toHaveProperty("b:1");
    await press("Undo");
    expect(team.values()).toMatchObject({ "i:1": { holder: me }, "b:1": recall({ ...asha, of: "me" }) });
  });
  it("is quiet once they said a day in time", async () => {
    team.put("u1", "i:1", out("Drill", me, asha)); team.put("u1", "b:1", recall({ ...asha, of: "me" }));
    await mount();
    await press("Studio"); await press("Drill"); await press("Say when it's back");
    await type("Back by", "2026-12-30"); await press("Save");
    expect(text()).not.toContain("For you");
    expect(text()).toContain("Asha asks for it back by 31 Dec. You said that it will be.");
    expect(has("Stop asking")).toBe(false);
  });
  it("leaves a teammate's ask as it is, and comes back with the thing", async () => {
    const theirs = recall({ ...cleo, by: "2026-12-26" });
    for (const [i, name] of ["Drill", "Lamp"].entries()) team.put("me", `i:${i}`, out(name));
    await mount();
    await press("Studio"); await press("Drill"); await press("Ask for it back"); await press("Pick all 2");
    await does(() => { team.put("u3", "b:1", theirs); });
    await press("Ask for 2 things");
    expect(team.values()).toMatchObject({ "b:0": recall(), "b:1": theirs });
    await press("Undo");
    expect(team.values()).not.toHaveProperty("b:0"); expect(team.values()["b:1"]).toEqual(theirs);
    await press("Lamp"); await press("More for Lamp"); await press("Stop sharing");
    expect(team.values()).not.toHaveProperty("b:1");
    await press("Undo");
    expect(team.values()["b:1"]).toEqual(theirs);
  });
  it("is in the menu for a manager, who can still wait for the thing, and offered to nobody else", async () => {
    team.put("u1", "i:1", out("Drill", cleo, asha));
    await mount();
    await press("Studio"); await press("Drill"); await press("More for Drill");
    expect([has("Ask for it"), has("Ask for it back"), has("Ask for it back…")]).toEqual([true, false, false]);
    await act(async () => { render(null, root); });
    await mount(team.scope("admin"));
    await press("Studio"); await press("Drill"); await press("More for Drill"); await press("Ask for it back…"); await press("Ask for it back");
    expect(team.values()["b:1"]).toEqual(recall({ of: "u3" }));
    expect(has("Ask for it")).toBe(true);
  });
  it("asks for nothing that came back while the day was picked", async () => {
    team.put("me", "i:1", out("Drill"));
    await mount();
    await press("Studio"); await press("Drill"); await press("Ask for it back");
    await does(() => { team.put("u1", "i:1", { kind: "item", name: "Drill", owner: me }); });
    await press("Ask for it back");
    expect(team.values()).not.toHaveProperty("b:1");
    expect(text()).toContain("Someone changed this first.");
  });
});

describe("regular care", () => {
  const care = (who: { id: string; name: string }, on: string, more = {}) => ({ kind: "care", ...who, what: "Clean the filter", every: "3m", on, ...more });
  const mine = { kind: "item", name: "Air purifier", owner: me };
  it("is written down by whoever looks after the thing, changed, and ended", async () => {
    team.put("me", "i:1", mine);
    await mount();
    await press("Studio");
    await press("Air purifier");
    await press("More for Air purifier");
    await press("Write down its regular care");
    await press("Save");
    expect(text()).toContain("Say what it needs");
    expect([input("What it needs").getAttribute("aria-invalid"), input("Last done").getAttribute("aria-invalid")]).toEqual(["true", null]);
    await type("What it needs", "Clean the filter");
    await type("Last done", "2026-12-01");
    expect(text()).toContain("It comes up for you on 1 Mar.");
    await press("Save");
    expect(team.values()["r:1"]).toEqual(care(me, "2026-12-01"));
    expect(text()).toContain("Clean the filter, every 3 monthsLast done 1 Dec. Next by 1 Mar.");
    await press("Change its regular care");
    await type("What it needs", "Wash the filter");
    await press("Save");
    expect(team.values()["r:1"]).toMatchObject({ what: "Wash the filter", on: "2026-12-01" });
    await press("Change its regular care");
    await press("It needs no regular care any more");
    expect(team.values()).not.toHaveProperty("r:1");
    // The newest notice is on top.
    await does(() => buttons().find((b) => nameOf(b) === "Undo")?.click());
    expect(team.values()["r:1"]).toMatchObject({ what: "Wash the filter" });
    expect(shell.did).toEqual(["wrote down", "changed", "ended"].map((w) => `Air purifier: ${w} its regular care`).concat("Air purifier: undid that"));
  });
  it("waits at the top for whoever looks after it, and one press says that it is done", async () => {
    team.put("me", "i:1", mine);
    team.put("me", "r:1", care(me, "2026-09-03"));
    await mount();
    await press("Studio");
    expect(rows("For you")).toEqual([expect.stringContaining("Clean the filter. Due since 3 Dec")]);
    await press("Air purifier: Clean the filter, done today");
    expect(team.values()["r:1"]).toEqual(care(me, "2026-12-24", { done: true }));
    expect(rows("For you")).toEqual([]);
    await press("Undo");
    expect(team.values()["r:1"]).toEqual(care(me, "2026-09-03"));
  });
  it("is done by any teammate, who does not decide what it is", async () => {
    team.put("u1", "i:1", { ...mine, owner: asha });
    team.put("u1", "r:1", care(asha, "2026-09-03"));
    await mount();
    await press("Studio");
    expect(rows("For you")).toEqual([]);
    await press("Air purifier");
    expect(text()).toContain("Clean the filter, every 3 months. Due since 3 Dec. Last done 3 Sep.");
    expect(buttons().map(nameOf)).not.toContain("Change its regular care");
    await press("Done today: Clean the filter");
    expect(text()).toContain("Last done today, by you. Next by 24 Mar.");
    expect(buttons().map(nameOf)).not.toContain("Done today: Clean the filter");
  });
  it("keeps what a teammate changed while it was typed over, and comes back with the thing", async () => {
    team.put("me", "i:1", mine);
    team.put("me", "r:1", care(me, "2026-12-01"));
    await mount();
    await press("Studio");
    await press("Air purifier");
    await press("Change its regular care");
    await does(() => team.put("u1", "r:1", care(asha, "2026-12-24", { done: true })));
    await type("What it needs", "Wash the filter");
    await press("Save");
    expect(text()).toContain("Someone changed this first");
    expect(team.values()["r:1"]).toMatchObject({ what: "Clean the filter", name: "Asha" });
    await press("Cancel");
    await press("More for Air purifier");
    await press("Stop sharing");
    expect(Object.keys(team.values())).toEqual([]);
    await press("Undo");
    expect(team.values()).toMatchObject({ "i:1": mine, "r:1": { name: "Asha", done: true } });
  });
});

describe("when nothing can be changed", () => {
  it("lets a viewer look and nothing else", async () => {
    const who = vi.fn(); Object.assign(team.collab, { who });
    team.put("u1", "i:1", drill);
    await mount(team.scope("viewer"));
    await press("Studio");
    expect(text()).toContain("needs edit access to the workspace");
    await press("Ask for access…");
    expect(who).toHaveBeenCalledWith({ ask: true });
    await press("Drill");
    for (const no of ["Take it", "Add a shared thing", "More for Drill"]) expect(buttons().map(nameOf)).not.toContain(no);
    // A viewer has no things of their own here, and can still be reminded.
    await press("Remind me in the morning");
    expect(text()).toContain("One notice, on a morning when something is due");
  });
  it("shows the last known list offline, without its buttons", async () => {
    team.put("u1", "i:1", drill);
    await mount();
    await press("Studio");
    await press("Drill");
    await does(() => team.setStatus("offline"));
    expect(text()).toContain("nothing can be changed just now");
    expect(buttons().map(nameOf)).not.toContain("Take it");
    await does(() => team.setStatus("live"));
    expect(button("Take it")).toBeTruthy();
  });
  it("says so when the list cannot be opened", async () => {
    team.state.unreachable = true;
    await mount();
    await press("Studio");
    expect(text()).toContain("could not be opened");
  });
});

it("opens a shared thing chosen in the launcher or the widget", async () => {
  team.put("u1", "i:1", drill);
  await mount();
  await does(() => shell.listeners.get("params")?.forEach((fn) => { fn({ shared: "i:1" }); }));
  expect(text()).toContain("Everyone in Studio sees this page.");
});

it("opens the thing a teammate sent, or says that it is gone", async () => {
  team.put("u1", "i:1", drill);
  await mount();
  await does(() => shell.open?.("i:1"));
  expect(text()).toContain("Everyone in Studio sees this page.");
  await does(() => shell.open?.("i:9"));
  expect(text()).toContain("That thing is no longer shared.");
});

describe("linked to something in another app", () => {
  const addOwn = async (name: string) => (await host.run<{ thing: { id: string } }>(worker, "belongings.add.v1", { name })).thing.id;
  it("opens the person's own thing or the team's from its link, and offers the one on show for linking", async () => {
    team.put("u1", "i:1", drill);
    const id = await addOwn("Kettle");
    await mount();
    await does(() => shell.open?.("i:1"));
    expect(text()).toContain("Everyone in Studio sees this page.");
    expect(shell.linkable.at(-1)).toEqual({ key: "i:1", title: drill.name });
    expect(shell.shown.at(-1)).toEqual({ key: "i:1", title: drill.name });
    await does(() => shell.open?.(`mine:${id}`));
    expect(text()).not.toContain("Everyone in Studio sees this page.");
    expect(shell.linkable.at(-1)).toEqual({ key: `mine:${id}`, title: "Kettle" });
    expect(shell.shown.at(-1)).toBeNull();
    await press("Close");
    expect(shell.linkable.at(-1)).toBeNull();
  });
  it("says so when it is gone, and never takes a team's thing for the person's own, or the other way round", async () => {
    team.put("u1", "i:1", drill);
    const id = await addOwn("Kettle");
    await mount();
    await does(() => shell.open?.("mine:i:1"));
    expect(text()).toContain("That thing is not there any more.");
    expect(text()).not.toContain("Everyone in Studio sees this page.");
    await does(() => shell.open?.(id));
    expect(text()).toContain("That thing is no longer shared.");
    expect(shell.linkable.filter(Boolean)).toEqual([]);
  });
});

describe("the shared things with the keyboard alone", () => {
  it("are one stop for Tab, with the arrows, Home and End between them, and the keyboard stays when a thing goes", async () => {
    vi.spyOn(HTMLElement.prototype, "getClientRects").mockReturnValue([{}] as unknown as DOMRectList);
    for (const [i, name] of ["Camera", "Drill", "Ladder", "Projector"].entries()) team.put("u1", `i:${i}`, { ...drill, name });
    await mount();
    await press("Studio");
    const rows = () => [...root.querySelectorAll<HTMLElement>(".bl-card button")], stops = () => rows().filter((b) => b.tabIndex === 0);
    const key = (k: string) => does(() => { document.activeElement?.dispatchEvent(new KeyboardEvent("keydown", { key: k, bubbles: true, cancelable: true })); });
    expect(rows()).toHaveLength(4);
    expect(stops()).toHaveLength(1);
    rows()[0]?.focus();
    await key("End");
    expect(stops()).toEqual([rows()[3]]);
    expect(document.activeElement).toBe(rows()[3]);
    await key("Home"); await key("ArrowDown");
    expect(document.activeElement).toBe(rows()[1]);
    await does(() => { team.drop("i:1"); });
    expect(document.activeElement?.textContent).toContain("Ladder");
    vi.restoreAllMocks();
  });
});

describe("told at once", () => {
  const behind = () => does(() => shell.front?.(false));
  it("says what is for me while another app is in front, and opens the thing", async () => {
    team.put("u1", "i:camera", { ...camera, owner: me });
    await mount();
    await behind();
    await does(() => { team.put("u3", "a:camera~u3", { kind: "ask", name: "Cleo" }); });
    expect(shell.toasts).toEqual([{ text: "Cleo asks for Camera", action: "Open", view: { viewId: "main", params: { shared: "i:camera" } }, deliver: true }]);
    // The same ask in other words is not told twice.
    await does(() => { team.put("u3", "a:camera~u3", { kind: "ask", name: "Cleo", note: "For Friday" }); });
    expect(shell.toasts).toHaveLength(1);
  });
  it("says nothing in front, of what was there before, of what is for others, or when it is switched off", async () => {
    team.put("u1", "i:camera", { ...camera, owner: me });
    team.put("u3", "a:camera~u3", { kind: "ask", name: "Cleo" });
    await mount();
    await behind();
    await does(() => { team.put("u1", "i:drill", drill); });
    await does(() => { team.put("u3", "i:drill", { ...drill, holder: { ...cleo, since: "2026-12-24" } }); });
    await does(() => shell.front?.(true));
    await does(() => { team.put("u1", "a:camera~u1", { kind: "ask", name: "Asha" }); });
    await behind();
    shell.settings = { tellAtOnce: false };
    await does(() => { team.put("u1", "i:drill", { ...drill, holder: { ...me, since: "2026-12-24" } }); });
    expect(shell.toasts).toEqual([]);
  });
});

describe("things that go together", () => {
  const thing = (name: string, o: object = {}) => ({ kind: "item", name, owner: me, ...o }), held = { holder: { ...me, since: "2026-12-24" } };
  const group = (...of: string[]) => ({ kind: "group", ...me, of });
  const groups = () => Object.entries(team.values()).filter(([k]) => k.startsWith("g:")).map(([, v]) => v);
  const holders = () => ["i:1", "i:2", "i:3"].map((k) => team.values()[k]?.holder?.name);
  const undo = () => does(() => buttons().find((b) => nameOf(b) === "Undo")?.click());
  const three = () => { for (const [i, name] of ["Camera", "Tripod", "Microphone"].entries()) team.put("me", `i:${i + 1}`, thing(name)); };
  it("are chosen from the page of one of them, and changed there", async () => {
    three();
    await mount();
    await press("Studio"); await press("Camera"); await press("More for Camera"); await press("Choose what goes with it…");
    await press("Save");
    expect(text()).toContain("Pick at least one thing.");
    await does(() => input("Tripod").click()); await press("Save");
    expect(groups()).toEqual([group("1", "2")]);
    expect(shell.did).toEqual(["Camera: chose what goes with it"]);
    expect(text()).toContain("These go together now: Camera and Tripod");
    await press("Change what goes with it");
    expect([input("Tripod").checked, input("Microphone").checked]).toEqual([true, false]);
    await does(() => input("Tripod").click()); await press("Save");
    expect(groups()).toEqual([]);
    expect(text()).toContain("It goes on its own now: Camera");
    await undo();
    expect(groups()).toEqual([group("1", "2")]);
  });
  it("are taken, brought back and taken back with one press each", async () => {
    three(); team.put("me", "g:x", group("1", "2", "3"));
    await mount();
    await press("Studio"); await press("Camera"); await press("Take all 3");
    expect(holders()).toEqual(["Ben", "Ben", "Ben"]);
    expect(text()).toContain("You have Camera and 2 more");
    await press("All 3 are back");
    expect(holders()).toEqual([undefined, undefined, undefined]);
    await undo();
    expect(holders()).toEqual(["Ben", "Ben", "Ben"]);
  });
  it("takes those that are free, and says who has the rest", async () => {
    three(); team.put("u1", "i:3", thing("Microphone", { holder: { ...asha, since: "2026-12-24" } })); team.put("me", "g:x", group("1", "2", "3"));
    await mount();
    await press("Studio"); await press("Camera");
    expect(text()).toContain("MicrophoneAsha has it since today");
    await press("Take 2 of 3");
    expect(holders()).toEqual(["Ben", "Ben", "Asha"]);
    expect(has("The 2 I have are back")).toBe(true);
  });
  it("says which one a teammate was quicker with", async () => {
    three(); team.put("me", "g:x", group("1", "2", "3"));
    await mount();
    await press("Studio"); await press("Camera");
    const b = button("Take all 3");
    await does(() => { b.click(); team.put("u1", "i:2", thing("Tripod", { holder: { ...asha, since: "2026-12-24" } })); });
    expect(holders()).toEqual(["Ben", "Asha", "Ben"]);
    expect(text()).toContain("You have Camera and Microphone. Someone changed Tripod first.");
  });
  it("books the same days for all of them only when asked to", async () => {
    three(); team.put("me", "g:x", group("1", "2", "3"));
    await mount();
    await press("Studio"); await press("Camera"); await press("Book days"); await press("Book it");
    expect(["i:1", "i:2"].map((k) => team.values()[k].next?.length)).toEqual([1, undefined]);
    await press("Book days");
    await type("Until", "2026-12-30"); await type("From", "2026-12-29");
    await does(() => input("Book the 2 things that go with it too").click()); await press("Book it");
    expect(["i:1", "i:2", "i:3"].map((k) => team.values()[k].next?.at(-1))).toEqual(Array(3).fill({ ...me, from: "2026-12-29", to: "2026-12-30" }));
    expect(text()).toContain("Booked 29 to 30 Dec: Camera and 2 more");
  });
  it("are opened from each other, and keep a choice a teammate made meanwhile", async () => {
    three(); team.put("me", "g:x", group("1", "2")); team.put("me", "i:1", thing("Camera", held));
    await mount();
    await press("Studio"); await press("Camera"); await press("Tripod");
    expect(document.querySelector("h2.bl-title, .bl-beside h2, .bl-beside h1")?.textContent ?? text()).toContain("Tripod");
    await press("Change what goes with it");
    await does(() => { team.put("u1", "g:x", { ...group("1", "2", "3"), ...asha }); });
    await does(() => input("Camera").click()); await press("Save");
    expect(groups()).toEqual([{ ...group("1", "2", "3"), ...asha }]);
  });
});

describe("asking who has a thing", () => {
  const want = (o: object = {}) => ({ kind: "want", ...asha, what: "Label printer", on: "2026-12-24", by: "2026-12-31", ...o });
  const wants = () => Object.entries(team.values()).filter(([id]) => id.startsWith("w:")).map(([, v]) => v);
  const listed = () => [...([...root.querySelectorAll("section")].find((s) => s.querySelector("h2")?.textContent === "Who has one?")?.querySelectorAll("li") ?? [])].map((li) => (li.textContent ?? "").replace(/\u00a0/g, " "));
  it("works before anything is shared, and is taken back", async () => {
    await mount();
    await press("Studio");
    await press("Ask who has a thing");
    await press("Ask everyone");
    expect(text()).toContain("Say what you look for");
    await type("What do you need", " Label printer ");
    await press("Ask everyone");
    expect(wants()).toEqual([want(me)]);
    expect(shell.did).toEqual(["asked who has this: Label printer"]);
    expect(listed()).toEqual([expect.stringContaining("You asked the team. Needed by 31 Dec")]);
    expect(text()).toContain("Nothing shared yet");
    expect(has("I have one: Label printer")).toBe(false);
    await press("I no longer need it: Label printer");
    expect(wants()).toEqual([]);
    // The newest message is the first of them.
    await does(() => buttons().find((b) => nameOf(b) === "Undo")?.click());
    expect(wants()).toEqual([want(me)]);
  });
  it("is offered where a search finds nothing", async () => {
    for (let i = 0; i < 8; i++) team.put("u1", `i:${i}`, { ...drill, name: `Drill ${i}` });
    await mount();
    await press("Studio");
    await type("Search what Studio shares", "ladder");
    await settle();
    await press("Ask who has one");
    expect(input("What do you need").value).toBe("ladder");
  });
  it("is answered by sharing one, which can be taken back", async () => {
    team.put("u1", "w:1", want());
    await mount();
    await press("Studio");
    expect(listed()).toEqual([expect.stringContaining("Asha needs it by 31 Dec")]);
    await press("I have one: Label printer");
    expect(text()).toContain("Asha is told that you have one.");
    await type("What is it", "Brother P900");
    await press("Add it");
    const key = Object.keys(team.values()).find((id) => id.startsWith("i:")) ?? "";
    expect(team.values()[key]).toMatchObject({ kind: "item", name: "Brother P900", owner: me });
    expect(wants()).toEqual([want({ have: { ...me, thing: key.slice(2) } })]);
    expect([listed(), rows("Everything shared").length]).toEqual([[], 1]);
    await press("Undo");
    expect(listed()).toEqual([expect.stringContaining("Asha needs it by 31 Dec")]);
  });
  it("shows who has one to the person who asked, and is over once they have it", async () => {
    team.put("me", "w:1", want(me));
    await mount();
    await press("Studio");
    await does(() => shell.front?.(false));
    await does(() => { team.put("u1", "i:9", { ...drill, name: "Brother P900" }); });
    await does(() => { team.put("u1", "w:1", want({ ...me, have: { ...asha, thing: "9" } })); });
    expect(shell.toasts.map((t) => t.text)).toEqual(["Asha has one: Brother P900"]);
    expect(listed()).toEqual([expect.stringContaining("Asha has one: Brother P900")]);
    await press("Show Brother P900");
    await press("Take it");
    expect([wants(), listed(), rows("You have").length]).toEqual([[], [], 1]);
  });
  it("opens the team's list from the notice, and offers nothing to those who only look", async () => {
    team.put("u1", "w:1", want());
    await mount(team.scope("viewer"));
    await does(() => { for (const fn of shell.listeners.get("params") ?? []) fn({ shared: "w:1" }); });
    expect(text()).not.toContain("no longer shared");
    expect(listed()).toEqual([]);
    expect(has("Ask who has a thing")).toBe(false);
  });
});
