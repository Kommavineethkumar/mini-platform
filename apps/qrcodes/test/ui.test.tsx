// @vitest-environment happy-dom
// The real view over the real worker, on the test host: what a person sees and presses.
import { createTestHost } from "@mini/sdk/testing";
import { applyMotion, clearGhosts } from "@mini/kit";
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import manifest from "../manifest.json";
import worker from "../src/worker";

type Listener = (v: unknown) => void;
const shell = vi.hoisted(() => ({ call: (_action: string, _input: unknown): Promise<unknown> => Promise.resolve(), listeners: new Map<string, Set<Listener>>(), setTitle: vi.fn(), view: { params: {} as Record<string, unknown> } }));
vi.mock("@mini/sdk", () => {
  const call = (action: string, input: unknown) => shell.call(action, input);
  return { mini: { app: { id: "dev.mini.qrcodes" }, context: { workspace: "local:ws_1" }, view: shell.view, ui: { setTitle: shell.setTitle }, onActive: () => () => {}, typed: () => ({ call }), call, shared: { linkable: () => {}, onOpen: () => () => {} },
    on: (name: string, fn: Listener) => { const set = shell.listeners.get(name) ?? new Set(); shell.listeners.set(name, set.add(fn)); return () => set.delete(fn); } } };
});
const seen = vi.hoisted(() => ({ codes: [] as string[] }));
vi.mock("../src/reader", () => ({ readPicture: async () => seen.codes }));
vi.mock("../src/api", async (real) => ({ ...(await real<typeof import("../src/api")>()), openPicture: async (f: File) => { if (f.name.startsWith("broken")) throw new Error("That file is not a picture this window can open."); return new Image(); } }));
import { App } from "../src/App";

let host: ReturnType<typeof createTestHost>, restore: () => void, root: HTMLElement;
const settle = async (ms = 0) => { for (let i = 0; i < 6; i++) await act(async () => { await new Promise((r) => setTimeout(r, i ? 0 : ms)); }); };
const send = (name: string, v: unknown) => { for (const fn of shell.listeners.get(name) ?? []) fn(v); };
const nameOf = (e: Element) => e.getAttribute("aria-label") ?? e.textContent?.trim() ?? "";
const top = () => [...document.querySelectorAll<HTMLElement>('[role="dialog"]')].pop() ?? null;
function button(name: string, at: ParentNode = document): HTMLElement {
  const all = [...at.querySelectorAll<HTMLElement>("button,[role=menuitem]")], hit = all.find((b) => nameOf(b) === name) ?? all.find((b) => nameOf(b).startsWith(name));
  if (!hit) throw new Error(`No “${name}” among ${all.map(nameOf).join(" | ")}`);
  return hit;
}
const has = (name: string) => [...document.querySelectorAll("button")].some((b) => nameOf(b) === name);
const press = async (name: string, at?: ParentNode) => { const b = button(name, at); await act(async () => { b.focus(); b.click(); }); await settle(20); };
function field(label: string): HTMLInputElement {
  const el = [...document.querySelectorAll<HTMLInputElement>("input,textarea,select")].filter((i) => [...(i.labels ?? [])].some((l) => l.textContent === label)).pop();
  if (!el) throw new Error(`No field “${label}”`);
  return el;
}
async function type(label: string, value: string) { const el = field(label); await act(async () => { el.focus(); el.value = value; el.dispatchEvent(new Event(el.tagName === "SELECT" ? "change" : "input", { bubbles: true })); }); return el; }
const enter = async (el: Element) => { await act(async () => { el.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true })); }); await settle(20); };
const code = (at: ParentNode = root) => at.querySelector("svg.qr-svg");
const rows = () => [...root.querySelectorAll("li")].map((li) => li.querySelector("button")?.textContent);
const text = () => document.body.textContent ?? "";
async function mount(params = {}) { shell.view.params = params; await act(async () => { render(<App />, root); }); await settle(); }

beforeEach(() => {
  host = createTestHost({ manifest, now: new Date(2026, 11, 24, 10) }); restore = host.clock.install();
  shell.call = (action, input) => host.run(worker, action, input);
  shell.listeners.clear(); shell.setTitle.mockClear();
  vi.stubGlobal("ClipboardItem", undefined);
  root = document.createElement("div"); document.body.append(root);
});
afterEach(async () => { await act(async () => { render(null, root); }); root.remove(); document.body.replaceChildren(); restore(); vi.unstubAllGlobals(); vi.restoreAllMocks(); });

describe("making a code", () => {
  it("begins in the text field and draws as the person types, keeping nothing", async () => {
    await mount();
    expect(document.activeElement).toBe(field("Link or text"));
    expect(text()).toContain("Your code shows here as you type.");
    await type("Link or text", "example.com");
    const plain = code()?.innerHTML;
    expect(plain).toBeTruthy();
    await press("Make it a link");
    expect(field("Link or text").value).toBe("https://example.com");
    expect(document.activeElement).toBe(field("Link or text"));
    expect(code()?.innerHTML).not.toBe(plain);
    expect(host.kv.size).toBe(0);
  });
  it("offers the kind of code that an address or a number alone is for", async () => {
    await mount();
    await type("Link or text", "ana@example.com"); await press("Make it an email code"); await settle(30);
    expect(field("Email address").value).toBe("ana@example.com"); expect(code()).toBeTruthy(); expect(document.activeElement).toBe(field("Email address"));
    await type("What it is for", "text"); await type("Link or text", "asha@okbank"); await press("Make it a payment code"); await settle(30);
    expect(field("UPI ID").value).toBe("asha@okbank"); expect(text()).toContain("Enter the name of who gets the money.");
    await type("What it is for", "text"); await type("Link or text", "+44 20 7946 0958"); await press("Make it a phone code"); await settle(30);
    expect(field("Phone number").value).toBe("+44 20 7946 0958");
    await type("What it is for", "text"); await type("Link or text", "Table 4"); expect(text()).not.toContain("Phones show this as plain text");
  });
  it("says in the code's place what is missing or too long", async () => {
    await mount();
    await type("Link or text", "a".repeat(300));
    expect(code()).toBeNull(); expect(text()).toContain("Shorten it by about 29 characters");
    await type("What it is for", "wifi");
    expect(text()).toContain("Your code shows here as you type.");
    await type("Network name", "Home");
    expect(text()).toContain("Enter the Wi-Fi password, or choose “No password”.");
    await type("Security", "none");
    expect(code()).toBeTruthy(); expect(() => field("Password")).toThrow();
  });
  it("saves the picture as an SVG file named after the code", async () => {
    let name = "", saved: Blob | undefined;
    vi.spyOn(URL, "createObjectURL").mockImplementation((b) => { saved = b as Blob; return "blob:x"; });
    vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(function (this: HTMLAnchorElement) { name = this.download; });
    await mount(); await type("Link or text", "https://example.com/menu");
    expect(() => button("Copy picture")).toThrow();
    await press("Download"); await press("Sharp at any size");
    expect(name).toBe("QR code example.com.svg");
    expect(saved?.type).toBe("image/svg+xml"); expect(await saved?.text()).toContain("<svg xmlns=");
    expect(text()).toContain("Saving “QR code example.com.svg” to your downloads.");
  });
  it("copies the picture where the window can, and says so when it may not", async () => {
    vi.stubGlobal("ClipboardItem", class {});
    const write = vi.spyOn(navigator.clipboard, "write").mockResolvedValue();
    vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue({ fillRect() {} } as unknown as null);
    vi.spyOn(HTMLCanvasElement.prototype, "toBlob").mockImplementation((done) => done(new Blob(["x"], { type: "image/png" })));
    await mount(); await type("Link or text", "hello");
    await press("Copy picture"); expect(text()).toContain("Picture copied");
    write.mockRejectedValueOnce(new Error("no"));
    await press("Copy picture");
    expect(text()).toContain("This window may not copy pictures. Download it instead.");
  });
});

describe("saved codes", () => {
  it("keeps a Wi-Fi password only after Save, and says where", async () => {
    await mount(); await type("What it is for", "wifi"); await type("Network name", "Home"); await type("Password", "correct horse");
    await press("Save in Mini"); // says where, next to Download
    expect(host.kv.size).toBe(0);
    expect(top()?.textContent).toContain("The Wi-Fi password is kept on this computer with the code");
    await enter(await type("Name", "Guest Wi-Fi"));
    expect(rows()).toEqual([expect.stringContaining("Guest Wi-Fi")]);
    // A long name goes on under itself.
    expect(root.querySelector("li .mini-lr")?.hasAttribute("data-wrap")).toBe(true);
    expect(field("Network name").value).toBe(""); expect(document.activeElement).toBe(field("Network name"));
    expect(shell.setTitle).toHaveBeenLastCalledWith("QR codes", "1 saved code");
    await press("Undo"); expect(rows()).toEqual([]);
  });
  it("shows one large, and brings back a deleted one", async () => {
    await host.run(worker, "qrcodes.save.v1", { name: "Menu", text: "https://example.com" });
    await mount(); await press("Menu");
    expect(code(top() ?? document)?.getAttribute("aria-label")).toBe("QR code: Menu");
    await press("Close", top() ?? document);
    await press("Delete Menu");
    expect(rows()).toEqual([]); expect(text()).toContain("Deleted: Menu");
    expect(document.activeElement).toBe(field("Link or text"));
    await press("Undo"); expect(rows()).toHaveLength(1);
  });
  it("says what a scan does, and copies the part that someone asks for", async () => {
    const wrote = vi.spyOn(navigator.clipboard, "writeText").mockResolvedValue();
    await host.run(worker, "qrcodes.save.v1", { name: "Guest", kind: "wifi", network: "Home", password: "correct horse" });
    await host.run(worker, "qrcodes.save.v1", { name: "Shop", kind: "upi", upi: "asha@okbank", payee: "Asha" });
    await mount(); await press("Guest");
    expect(top()?.textContent).toContain("Point a phone's camera at it to join the Wi-Fi."); expect(top()?.textContent).not.toContain("correct horse");
    await press("Copy the password", top() ?? document); expect(wrote).toHaveBeenLastCalledWith("correct horse"); expect(text()).toContain("Copied.");
    await press("Close", top() ?? document); await press("Shop");
    expect(top()?.textContent).toContain("Scan it with a payment app to pay."); expect(button("Copy the UPI ID", top() ?? document)).toBeTruthy();
  });
  it("goes from the search into the list and back, and opens the first found with Enter", async () => {
    for (const name of ["Menu A", "Menu B", "C", "D", "E", "F", "G", "H"]) await host.run(worker, "qrcodes.save.v1", { name, text: name });
    await mount();
    const box = root.querySelector<HTMLInputElement>('[aria-label="Search your codes"]') as HTMLInputElement, key = async (k: string) => { await act(async () => { document.activeElement?.dispatchEvent(new KeyboardEvent("keydown", { key: k, bubbles: true, cancelable: true })); }); };
    await act(async () => { box.focus(); box.value = "menu"; box.dispatchEvent(new Event("input", { bubbles: true })); });
    const names = rows();
    await key("ArrowDown"); expect(document.activeElement?.textContent).toBe(names[0]);
    await key("ArrowDown"); expect(document.activeElement?.textContent).toBe(names[1]);
    await key("ArrowUp"); await key("ArrowUp"); expect(document.activeElement).toBe(box);
    await key("Enter"); await settle(20); expect(names[0]).toContain(top()?.querySelector("h2")?.textContent ?? "none");
  });
  it("changes a saved code, then gives back what stood in the form", async () => {
    await host.run(worker, "qrcodes.save.v1", { name: "Guest", kind: "wifi", network: "Home", password: "correct horse" });
    await mount(); await type("Link or text", "half");
    await press("Guest"); await press("Change", top() ?? document); await settle(30);
    expect(root.querySelector("h1")?.textContent).toBe("Change “Guest”");
    expect(field("Password").value).toBe("correct horse"); expect(document.activeElement).toBe(field("Network name"));
    await type("Password", "battery staple"); await press("Save");
    expect(field("Name").value).toBe("Guest");
    await enter(field("Name"));
    expect(rows()).toHaveLength(1); expect(text()).toContain("Saved: Guest");
    expect(root.querySelector("h1")?.textContent).toBe("Make a QR code"); expect(field("Link or text").value).toBe("half");
    await press("Guest"); await press("Change", top() ?? document);
    expect(field("Password").value).toBe("battery staple");
    await press("Cancel"); expect(field("Link or text").value).toBe("half");
  });
  it("makes an event with times, then of whole days, and reads its fields back", async () => {
    await mount(); await type("What it is for", "event");
    expect(text()).toContain("Your code shows here as you type."); expect(text()).toContain("The times are in ");
    await type("What it is called", "Fair"); expect(root.querySelector(".qr-empty")?.textContent).toBe("Choose the day of the event.");
    await type("Day", "2027-05-01"); expect(root.querySelector(".qr-empty")?.textContent).toBe("Enter when it starts, or choose “All day”.");
    await type("Starts", "21:00"); expect(code()).toBeTruthy(); expect(text()).not.toContain("It ends on the next day.");
    await type("Ends (optional)", "02:00"); expect(text()).toContain("It ends on the next day.");
    await press("Save"); await press("Save", top() ?? document); await settle(20);
    expect(rows()).toEqual([expect.stringContaining("FairEvent · 1 May 2027")]);
    await press("Fair"); await press("Change", top() ?? document); await settle(30);
    expect(field("Starts").value).toBe("21:00"); expect(field("Ends (optional)").value).toBe("02:00");
    const whole = [...root.querySelectorAll<HTMLInputElement>('input[type="checkbox"]')][0]; await act(async () => { whole?.click(); });
    expect(field("Last day (optional)")).toBeTruthy(); expect(text()).not.toContain("The times are in ");
    await type("Last day (optional)", "2027-05-02"); await press("Save"); await enter(field("Name")); await settle(20);
    const { codes } = await host.run<{ codes: { id: string }[] }>(worker, "qrcodes.list.v1", {});
    expect((await host.run<{ fields: unknown }>(worker, "qrcodes.make.v1", { id: codes[0]?.id })).fields).toEqual({ title: "Fair", day: "2027-05-01", lastDay: "2027-05-02", allDay: true });
  });
  it("leaves the change when that code is deleted", async () => {
    await host.run(worker, "qrcodes.save.v1", { name: "Menu", text: "https://example.com" });
    await mount(); await press("Menu"); await press("Change", top() ?? document); await press("Delete Menu");
    expect(root.querySelector("h1")?.textContent).toBe("Make a QR code"); expect(field("Link or text").value).toBe("");
  });
  it("keeps the keyboard in the list when a row goes", async () => {
    for (const name of ["A", "B", "C"]) await host.run(worker, "qrcodes.save.v1", { name, text: name });
    await mount(); await press("Delete B");
    expect(root.querySelector("ul")?.contains(document.activeElement)).toBe(true);
  });
  it("says how many codes a search left", async () => {
    for (const name of ["Menu A", "Menu B", "C", "D", "E", "F", "G", "H"]) await host.run(worker, "qrcodes.save.v1", { name, text: name });
    await mount();
    const said = root.querySelector('section > .sr-only[role="status"]'), box = root.querySelector<HTMLInputElement>('[aria-label="Search your codes"]') as HTMLInputElement;
    const look = async (q: string) => { await act(async () => { box.value = q; box.dispatchEvent(new Event("input", { bubbles: true })); }); };
    expect(said?.textContent).toBe("");
    await look("menu"); expect(said?.textContent).toBe("2 saved codes");
    await look("zzz"); expect(said?.textContent).toBe("Nothing fits.");
  });
  it("opens what the launcher or a widget names", async () => {
    const { code: made } = await host.run<{ code: { id: string } }>(worker, "qrcodes.save.v1", { name: "Menu", text: "https://example.com" });
    await mount({ code: made.id }); expect(top()?.textContent).toContain("Menu");
    await press("Close", top() ?? document);
    await act(async () => send("params", { text: "hello", new: true })); await settle();
    expect(field("Link or text").value).toBe("hello");
  });
  it("makes a code of a link or a text that another app sends", async () => {
    await mount({ intent: "share.url", from: "dev.mini.browser", data: { url: "https://example.com/menu", title: "Menu" } });
    expect(field("Link or text").value).toBe("https://example.com/menu"); expect(root.querySelector(".qr-out svg")).not.toBeNull();
    await act(async () => send("params", { intent: "share.text", from: "dev.mini.notes", data: { text: "Table 4\n" } })); await settle();
    expect(field("Link or text").value).toBe("Table 4");
  });
  it("gives back the code that was half written, or being changed, when another app sends something", async () => {
    const sent = async (text: string) => { await act(async () => send("params", { intent: "share.text", from: "dev.mini.notes", data: { text } })); await settle(); };
    await mount();
    await type("What it is for", "wifi"); await type("Network name", "Cafe guest");
    await sent("Table 4");
    expect(field("Link or text").value).toBe("Table 4");
    await press("Undo");
    expect(field("Network name").value).toBe("Cafe guest");
  });
  it("shows a code saved somewhere else, without losing what is being typed", async () => {
    await mount(); await type("Link or text", "half");
    await host.run(worker, "qrcodes.save.v1", { name: "Menu", text: "x" });
    await act(async () => send("storage.changed", { appId: "dev.mini.qrcodes", workspace: "local:ws_1", key: "code:1" })); await settle(90);
    expect(rows()).toHaveLength(1); expect(field("Link or text").value).toBe("half");
  });
});

/** What starts to move, in order: "comes", "goes", "slides" or "rolls" and its words. Things are laid out by their place in the document. */
function watchMoves(): string[] {
  const seen: string[] = [], place = (el: Element) => [...document.querySelectorAll("*")].filter((n) => !n.closest("[data-exit]")).indexOf(el);
  vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(function (this: HTMLElement) { const top = place(this); return { x: 0, y: top, left: 0, top, right: 100, bottom: top + 5, width: 100, height: 5, toJSON: () => ({}) } as DOMRect; });
  HTMLElement.prototype.animate = function (this: HTMLElement, frames: Keyframe[]) {
    const from = String(frames[0]?.transform ?? ""), words = (this.textContent ?? "").replace(/\u00a0/g, " ").trim();
    seen.push(`${this.closest("[data-exit]") ? "goes" : /translateY\(-?(?:0\.6em|12px)/.test(from) ? "rolls" : from.startsWith("translate(") ? "slides" : from.startsWith("scale(1.") ? "pops" : "comes"} ${words}`.trim());
    return { cancel() {}, finish() {}, effect: null } as unknown as Animation;
  } as unknown as typeof HTMLElement.prototype.animate;
  vi.stubGlobal("innerHeight", 5000);
  return seen;
}
/** Nobody pressed anything lately: the last thing was a letter typed. */
const typedLast = () => { const box = document.createElement("input"); document.body.append(box); box.dispatchEvent(new KeyboardEvent("keydown", { key: "x", bubbles: true })); box.remove(); };
const stopWatching = () => { clearGhosts(); applyMotion("system"); vi.restoreAllMocks(); vi.unstubAllGlobals(); delete (HTMLElement.prototype as { animate?: unknown }).animate; };

describe("what moves", () => {
  afterEach(stopWatching);
  it("a saved code comes, a deleted one goes, and the fields of another kind drop in", async () => {
    await host.run(worker, "qrcodes.save.v1", { name: "Menu", text: "https://example.com" });
    await mount(); applyMotion("full"); const seen = watchMoves();
    typedLast(); await type("Link or text", "hello"); expect(seen).toEqual([]);
    await press("Save"); await press("Save", top() ?? document); expect(seen).toContainEqual(expect.stringMatching(/^comes hello/)); expect(seen).toContainEqual(expect.stringMatching(/^slides Menu/));
    seen.length = 0; await type("What it is for", "wifi"); expect(seen).toContainEqual(expect.stringMatching(/^comes Network name/)); expect(seen.some((s) => s.startsWith("comes What it is for"))).toBe(false);
    seen.length = 0; await press("Delete Menu"); expect(seen).toContainEqual(expect.stringMatching(/^goes Menu/));
    seen.length = 0; applyMotion("off"); await type("What it is for", "phone"); await press("Delete hello"); expect(seen).toEqual([]);
  });
  it("a saved code that is changed settles into the form, and nothing moves for one saved elsewhere", async () => {
    await host.run(worker, "qrcodes.save.v1", { name: "Menu", text: "https://example.com" });
    await mount(); applyMotion("full"); const seen = watchMoves();
    await press("Menu"); await press("Change"); expect(seen.filter((s) => s.startsWith("comes What it is for"))).toHaveLength(1);
    await press("Cancel"); seen.length = 0; typedLast();
    await host.run(worker, "qrcodes.save.v1", { name: "Door", text: "x" }); await act(async () => send("storage.changed", { appId: "dev.mini.qrcodes", workspace: "local:ws_1", key: "code:1" })); await settle(90);
    expect(text()).toContain("Door"); expect(seen).toEqual([]);
  });
});

describe("the look of a code", () => {
  const drawn = () => root.querySelector(".qr-out svg.drawn");
  it("changes at once, goes with the code when it is saved, and is there for the next one", async () => {
    await mount(); await type("Link or text", "https://example.com"); expect(drawn()).toBeNull();
    await press("Colours and shape"); await press("Sea"); await press("Dots"); await press("Heart"); await type("Words under the code (optional)", "Scan me ");
    expect(drawn()?.querySelector("text")?.textContent).toBe("Scan me"); expect(text()).toContain("Phones can read this.");
    expect(button("Sea").getAttribute("aria-checked")).toBe("true"); expect(button("Heart").getAttribute("aria-checked")).toBe("true");
    await press("Save"); await press("Save", top() ?? document); await settle(30);
    expect([...host.kv.values()]).toMatchObject([{ design: { ink: "#1e3a8a", shape: "dots", sign: "heart", words: "Scan me" } }]);
    await press("example.com"); expect(top()?.querySelector("svg.drawn text")?.textContent).toBe("Scan me");
    await press("Change", top() ?? document); await settle(30);
    await press("Back to plain black and white"); expect(drawn()).toBeNull(); expect(code()).toBeTruthy();
    await press("Save"); await press("Save", top() ?? document); await settle(30);
    expect([...host.kv.entries()].find(([k]) => k.startsWith("code:"))?.[1]).not.toHaveProperty("design");
    // The form is back at what was being made, in the look of the last one.
    await type("Link or text", "https://example.com/2"); expect(drawn()).toBeTruthy();
  });
  it("says when a phone may not read it, and mends it in one press", async () => {
    await mount(); await type("Link or text", "https://example.com"); await press("Colours and shape"); await press("Your own");
    await type("Squares", "#c7d2fe"); await settle();
    expect(text()).toContain("The two colours are too close."); await press("Make it easy to read");
    expect(text()).toContain("Phones can read this."); expect(has("Make it easy to read")).toBe(false);
  });
  it("says so when there is no room for a picture in the middle", async () => {
    await mount(); await type("Link or text", "a".repeat(200)); await press("Colours and shape"); await press("Star");
    expect(text()).toContain("There is too much in this code for a picture in the middle."); await press("Nothing"); expect(code()).toBeTruthy();
  });
});

describe("reading a code from a picture", () => {
  const give = async (codes: string[], name = "a.png") => {
    seen.codes = codes;
    const box = [...document.querySelectorAll<HTMLInputElement>('input[type="file"]')].find((i) => i.getAttribute("aria-label") === "Picture with a code") as HTMLInputElement;
    Object.defineProperty(box, "files", { configurable: true, value: [new File(["x"], name, { type: "image/png" })] });
    await act(async () => { box.dispatchEvent(new Event("change", { bubbles: true })); }); await settle(20);
  };
  it("says what it holds before anything opens, and makes the link a press of its own", async () => {
    await mount(); await press("Read a code…"); expect(text()).toContain("nothing opens by itself");
    await give(["https://bank.example@evil.example/login"]);
    expect(text()).toContain("A link to evil.example"); expect(text()).toContain("The words before the @ are not the site.");
    const open = top()?.querySelector("a"); expect([open?.textContent, open?.target, open?.rel]).toEqual(["Open the link", "_blank", "noopener noreferrer"]); expect(open?.className).toBe("btn");
    expect((document.activeElement as HTMLElement).className).toBe("found");
  });
  it("hides a password until it is asked for, and puts the code in the form with a way back", async () => {
    await mount(); await type("Link or text", "my draft"); await press("Read a code…"); await give(["WIFI:T:WPA;S:Home;P:hush hush;;"]);
    expect(text()).not.toContain("hush hush"); await press("Show", top() ?? document); expect(text()).toContain("hush hush");
    await press("Make this code again"); await settle(30); expect(top()).toBeNull();
    expect([field("What it is for").value, field("Network name").value, field("Password").value]).toEqual(["wifi", "Home", "hush hush"]); expect(code()).toBeTruthy(); expect(host.kv.size).toBe(0);
    await press("Undo"); expect(field("Link or text").value).toBe("my draft");
  });
  it("makes a code again as the text it is when the form cannot say all of it", async () => {
    const card = "BEGIN:VCARD\nVERSION:3.0\nFN:Asha Rao\nTEL:112\nTEL:113\nEND:VCARD";
    await mount(); await press("Read a code…"); await give([card]); expect(text()).toContain("Contact: Asha Rao");
    await press("Make this code again"); await settle(30);
    expect([field("What it is for").value, field("Link or text").value]).toEqual(["text", card]);
  });
  it("keeps that a network is hidden, in sight in the form", async () => {
    await mount(); await press("Read a code…"); await give(["WIFI:T:WPA;S:Home;P:12345678;H:true;;"]); await press("Make this code again"); await settle(30);
    expect(field("The network is hidden").checked).toBe(true); await press("Save"); await press("Save", top() ?? document);
    const { codes } = await host.run<{ codes: { id: string }[] }>(worker, "qrcodes.list.v1", {}), id = codes[0]?.id;
    expect((await host.run<{ text: string }>(worker, "qrcodes.make.v1", { id })).text).toBe("WIFI:T:WPA;S:Home;P:12345678;H:true;;");
    await host.run(worker, "qrcodes.change.v1", { id, hidden: false }); expect((await host.run<{ text: string }>(worker, "qrcodes.make.v1", { id })).text).toBe("WIFI:T:WPA;S:Home;P:12345678;;");
  });
  it("shows every code of one picture, and says when there is none or it is no picture", async () => {
    await mount(); await press("Read a code…"); await give([]); expect(text()).toContain("No code was found in this picture.");
    await give(["x"], "broken.png"); expect(text()).toContain("That file is not a picture this window can open.");
    await give(["https://example.com", "tel:+15550100"]); expect(text()).toContain("2 codes in this picture"); expect(document.querySelectorAll(".found")).toHaveLength(2);
  });
  it("takes a picture that is pasted on the page, and leaves pasted words to the field", async () => {
    await mount(); seen.codes = ["Hello"];
    const paste = async (files: File[]) => { const e = new Event("paste", { bubbles: true, cancelable: true }); Object.assign(e, { clipboardData: { files } }); await act(async () => { document.body.dispatchEvent(e); }); await settle(20); return e.defaultPrevented; };
    expect(await paste([])).toBe(false); expect(top()).toBeNull();
    expect(await paste([new File(["x"], "s.png", { type: "image/png" })])).toBe(true); expect(text()).toContain("Some text"); expect(text()).toContain("Hello");
  });
});
