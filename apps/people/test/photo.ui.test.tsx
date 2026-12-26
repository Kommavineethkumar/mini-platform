// @vitest-environment happy-dom
// A photo with a contact, with People's real worker behind the screen: choosing, pasting, dropping, Undo, the list, and files.
import { act } from "preact/test-utils";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
vi.mock("../src/ui/TogetherSection", () => ({ TogetherSection: () => null }));
vi.mock("@mini/sdk", async () => ({ mini: (await import("./uiHarness")).mini }));
const saved = vi.hoisted(() => ({ files: [] as { name: string; parts: BlobPart[] }[] }));
vi.mock("../src/ui/device", async (real) => ({ ...(await real<object>()), saveFile: (name: string, parts: BlobPart[]) => { saved.files.push({ name, parts }); return true; } }));
import type { Contact } from "../src/types";
import { App } from "../src/ui/App";
import worker from "../src/worker";
import { contact, fakeHost } from "./fake-ctx";
import { fakeDraw, undraw } from "./fakeDraw";
import { base64, jpeg, photo, png, svg } from "./pictures";
import { button, call, drop, field, flush, key, maybe, mount, press, reset, root, rows, says, store } from "./uiHarness";

const id = (n: number) => `c_${String(n).padStart(16, "0")}`;
let host: ReturnType<typeof fakeHost>, seq = 0;
/** People by name; `true` has a photo already. */
const open = async (people: Record<string, boolean | Partial<Contact>>, who = 1) => {
  host = fakeHost(worker);
  Object.entries(people).forEach(([name, more], i) => {
    const pid = more === true ? `f_${String(++seq).padStart(17, "0")}` : undefined;
    if (pid) host.store.set(`photo/${pid}`, photo(seq));
    host.store.set(`p/${id(i + 1)}`, contact(id(i + 1), name, pid ? { photo: pid } : typeof more === "object" ? more : {}));
  });
  store.worker = (action, input) => host.run(action as never, input as never);
  await mount(App, [], { left: { person: who ? id(who) : null, top: 0 } });
  await flush();
};
const card = (n: number) => host.store.get(`p/${id(n)}`) as Contact;
const faces = (sel: string) => [...document.querySelectorAll(`${sel} .pp-face > img`)].map((i) => i.getAttribute("src"));
const kept = (n: number) => host.store.get(`photo/${card(n).photo}`) as string | undefined;
const row = (name: string) => [...root.querySelectorAll<HTMLElement>(".pp-row")].find((r) => r.textContent?.includes(name));
const file = (b: Uint8Array<ArrayBuffer>, name = "a.jpg", type = "image/jpeg") => new File([b], name, { type });
const choose = async (...files: File[]) => {
  const input = root.querySelector<HTMLInputElement>('main input[type="file"]');
  Object.defineProperty(input, "files", { value: files, configurable: true });
  await act(async () => { input?.dispatchEvent(new Event("change", { bubbles: true })); });
  await flush(20);
};
const paste = async (files: File[], on: Element = document.body) => {
  const e = new Event("paste", { bubbles: true, cancelable: true });
  Object.defineProperty(e, "clipboardData", { value: { files } });
  await act(async () => { on.dispatchEvent(e); });
  await flush(20);
  return e.defaultPrevented;
};
const drag = async (kind: string, files: File[], types?: string[]) => {
  const e = new Event(kind, { bubbles: true, cancelable: true });
  Object.defineProperty(e, "dataTransfer", { value: { types: ["Files"], files, items: (types ?? files.map((f) => f.type)).map((type) => ({ kind: "file", type })) } });
  await act(async () => { root.querySelector(".pp")?.dispatchEvent(e); });
  await flush(20);
};
const more = async () => { root.querySelector<HTMLElement>('main [aria-haspopup="menu"][aria-label="More"]')?.click(); await flush(); };

beforeEach(() => { fakeDraw(); saved.files.length = 0; document.documentElement.setAttribute("data-motion", "reduced"); vi.useFakeTimers({ toFake: ["Date"], now: new Date(2026, 11, 24, 10) }); });
afterEach(async () => { await reset(); undraw(); document.documentElement.removeAttribute("data-motion"); vi.useRealTimers(); });

it("takes a picture from the initials, shows it on the page and in the list, and Undo takes it off", async () => {
  await open({ "Asha Rao": false, "Zoe Park": false });
  const opened = vi.fn();
  root.querySelector('main input[type="file"]')?.addEventListener("click", opened);
  await press("Add a photo of Asha Rao");
  expect(opened).toHaveBeenCalledTimes(1);
  await choose(file(jpeg(900, 600)));
  expect(says()).toContain("Added a photo of Asha Rao");
  expect(faces(".pp-photo")).toEqual([kept(1)]);
  expect(faces(".pp-row")).toEqual([kept(1)]);
  expect(root.querySelector(".pp-photo img")?.getAttribute("alt")).toBe("");
  // It was at hand already, so nothing was read again.
  expect(call.mock.calls.some(([a]) => a === "people.photos.v1")).toBe(false);
  await press("Undo");
  expect([card(1).photo, faces("main"), button("Add a photo of Asha Rao").textContent]).toEqual([undefined, [], "AR"]);
});

it("has the same under More, and changes or removes one that is there", async () => {
  await open({ "Asha Rao": true });
  const first = kept(1);
  expect(faces(".pp-photo")).toEqual([first]);
  await more();
  expect(maybe("Add a photo…")).toBeUndefined();
  await press("Remove photo");
  expect([card(1).photo, faces("main")]).toEqual([undefined, []]);
  await press("Undo");
  expect(faces(".pp-photo")).toEqual([first]);
  await press("Photo of Asha Rao");
  await press("Change photo…");
  expect(document.querySelector(".mini-menu")).toBeNull();
  await choose(file(png(300), "b.png", "image/png"));
  expect(says()).toContain("Changed the photo of Asha Rao");
  expect(faces(".pp-photo")[0]).not.toBe(first);
  await press("Photo of Asha Rao");
  await press("Remove photo");
  await more();
  expect(maybe("Add a photo…")).toBeTruthy();
  expect(maybe("Remove photo")).toBeUndefined();
});

it("takes a pasted picture while the page is open, and leaves the boxes and other things alone", async () => {
  await open({ "Asha Rao": false });
  expect(await paste([file(jpeg(500))], field("About Asha Rao"))).toBe(false);
  expect(await paste([file(new Uint8Array(4), "a.vcf", "text/vcard")])).toBe(false);
  expect(await paste([])).toBe(false);
  await more();
  expect(await paste([file(jpeg(500))])).toBe(false);
  await key("Escape");
  expect(card(1).photo).toBeUndefined();
  // Two kinds of one picture, as a copy from another app gives them.
  expect(await paste([file(png(500), "image.png", "image/png"), file(jpeg(500))])).toBe(true);
  expect(faces(".pp-photo")).toEqual([kept(1)]);
  await press("Edit");
  expect(await paste([file(jpeg(300))])).toBe(false);
});

it("offers to drop a picture where a dropped file arrives, and on Linux says how to choose one instead", async () => {
  const hint = async (platform: string) => {
    vi.spyOn(navigator, "platform", "get").mockReturnValue(platform);
    vi.spyOn(navigator, "userAgent", "get").mockReturnValue("");
    await open({ "Asha Rao": false });
    vi.restoreAllMocks();
    return root.querySelector<HTMLElement>(".pp-photo")?.title;
  };
  expect([await hint("MacIntel"), await hint("Win32")]).toEqual(Array(2).fill("Add a photo. You can also paste a picture, or drop one here"));
  expect(await hint("Linux x86_64")).toBe("Add a photo. You can also paste a picture");
  const letGo = async (held: Record<string, string>) => {
    const e = Object.assign(new Event("drop", { bubbles: true, cancelable: true }), { dataTransfer: { types: Object.keys(held), files: [], getData: (type: string) => held[type] ?? "" } });
    await act(async () => { root.querySelector(".pp")?.dispatchEvent(e); });
    return e.defaultPrevented;
  };
  // A link and words are no file.
  expect([await letGo({ "text/uri-list": "https://mini.test" }), await letGo({ "text/plain": "a" })]).toEqual([false, false]);
  expect(says()).not.toContain("dropped file");
  expect(await letGo({ "text/uri-list": "", "text/html": "" })).toBe(true);
  expect(says()).toContain("Linux doesn't hand People a dropped file.");
  expect(says()).toContain("For a picture, press the photo.");
  expect(maybe("Choose contacts file")).toBeTruthy();
});

it("takes a dropped picture for the open person, and a contacts file as before", async () => {
  await open({ "Asha Rao": false });
  await drag("dragenter", [], ["image/png"]);
  expect([root.querySelector(".pp-drop"), root.querySelector(".pp-photo")?.hasAttribute("data-over")]).toEqual([null, true]);
  await drag("drop", [file(png(500), "a.png", "image/png")]);
  expect(root.querySelector(".pp-photo")?.hasAttribute("data-over")).toBe(false);
  expect(faces(".pp-photo")).toEqual([kept(1)]);
  await drag("drop", [file(png(9)), file(png(9))]);
  expect(says()).toContain("Choose one picture for one person.");
  // A window that does not say what is held.
  await drag("dragenter", [], []);
  expect(root.querySelector(".pp-drop")?.textContent).toBe("Drop a contacts file, or a picture for this person");
  await drag("dragleave", [], []);
  await drop("a.vcf", "BEGIN:VCARD\nFN:Mei Chen\nEND:VCARD\n");
  expect(says()).toContain("1 person to add.");
  await drag("dragenter", [], ["image/png"]);
  expect(root.querySelector(".pp-drop")?.textContent).toBe("Drop a contacts file to look it over");
});

it("says why a picture cannot be used, and keeps the photo that is there", async () => {
  await open({ "Asha Rao": true });
  const before = [...host.store];
  await choose(file(svg(), "a.png", "image/png"));
  expect(says()).toContain("That is not a picture People can keep.");
  await choose(file(jpeg(64, 64, 4, "BROKEN")));
  expect(says()).toContain("This picture cannot be opened.");
  store.fail.set("people.photo.set.v1", { message: "Mini could not save this, so nothing was changed. Try again." });
  await choose(file(jpeg(64)));
  expect(says()).toContain("so nothing was changed. Try again.");
  expect([...host.store]).toEqual(before);
});

it("reads the photos of the rows in sight only, in few calls, and shows initials for one that is gone or broken", async () => {
  await open(Object.fromEntries(Array.from({ length: 400 }, (_, i) => [`P${String(i).padStart(3, "0")}`, i !== 2])), 0);
  const asked = () => call.mock.calls.filter(([a]) => a === "people.photos.v1").map(([, i]) => (i as { ids: string[] }).ids.length);
  expect(asked().length).toBeLessThanOrEqual(2);
  expect(asked().reduce((a, b) => a + b, 0)).toBeLessThan(60);
  expect(row("P000")?.querySelector("img")?.getAttribute("src")).toBe(kept(1));
  expect(row("P002")?.querySelector("img")).toBeNull();
  await act(async () => { row("P001")?.querySelector("img")?.dispatchEvent(new Event("error")); });
  expect([row("P001")?.querySelector("img"), row("P001")?.textContent]).toEqual([null, "PP001"]);
});

it("shows a quiet disc while a photo is read, not initials that then change; and initials when Mini does not answer", async () => {
  await open({ "Asha Rao": true, "Ben Okafor": true }, 0);
  expect(faces(".pp-row")).toHaveLength(2);
  await reset();
  let answer = (_: unknown) => {};
  await open({ "Mei Chen": false }, 0);
  host.store.set(`p/${id(2)}`, contact(id(2), "Tomas Lind", { photo: "f_zzzzzzzzzzzzzzzzz" }));
  store.worker = (action, input) => (action === "people.photos.v1" ? new Promise((ok) => { answer = ok; }) : host.run(action as never, input as never));
  await act(async () => { for (const cb of store.listeners.get("visibility") ?? []) cb(true); });
  await flush(10);
  expect(row("Tomas Lind")?.querySelector(".pp-face:empty")).not.toBeNull();
  expect(row("Tomas Lind")?.textContent).toBe("Tomas Lind");
  await act(async () => { answer({ photos: {} }); });
  await flush();
  expect(row("Tomas Lind")?.textContent).toBe("TLTomas Lind");
});

it("shows photos on the two cards that may be one, for several people, and on connected chips", async () => {
  await open({ "Asha Rao": true, "asha rao": true, "Ben Okafor": true });
  await host.run("people.connect.v1", { of: id(1), to: id(3), word: "friend" });
  await act(async () => { for (const cb of store.listeners.get("visibility") ?? []) cb(true); });
  await flush(20);
  expect(faces(".pp-linked")).toEqual([kept(3)]);
  await press(/^Look/);
  expect(faces(".pp-sheet").sort()).toEqual([kept(1), kept(2)].sort());
  await press("Close");
  await act(async () => { row("Ben Okafor")?.dispatchEvent(new MouseEvent("click", { bubbles: true, metaKey: true })); });
  await flush(20);
  expect(faces(".pp-faces")).toContain(kept(3));
});

const vcf = (name: string, ...lines: string[]) => ["BEGIN:VCARD", "VERSION:3.0", `FN:${name}`, ...lines, "END:VCARD", ""].join("\r\n");
const PHOTO = (b: Uint8Array) => `PHOTO;ENCODING=b;TYPE=JPEG:${base64(b).replace(/(.{70})/g, "$1\r\n ")}`;

it("brings the photos of a contacts file in with it, says which cannot be read, and one Undo takes all of it back", async () => {
  await open({ "Zoe Park": false, "Ben Okafor": true }, 0);
  const before = [...host.store], ben = kept(2);
  await drop("a.vcf", [vcf("Asha Rao", PHOTO(jpeg(400))), vcf("Mei Chen", PHOTO(jpeg(64, 64, 9, "BROKEN"))), vcf("Tomas Lind", "PHOTO:https://example.com/t.jpg"), vcf("Zoe Park", PHOTO(png(80))), vcf("Ben Okafor", PHOTO(jpeg(80)))].join(""));
  await flush(60);
  expect(says()).toContain("3 people to add. 1 you already have gets something new. 1 is here already.");
  expect(says()).toContain("2 people come with a photo.");
  expect(says()).toContain("1 photo could not be read and will be left out.");
  expect(says()).toContain("1 photo is only a link to the web.");
  expect(says()).not.toContain("does not keep");
  expect(faces(".pp-faces")).toHaveLength(2);
  expect([...host.store]).toEqual(before);
  await press("Something new for 1 person");
  expect(says()).toContain("a photo");
  await press("Add 3 and update 1");
  await flush(30);
  expect(rows()).toEqual(["Asha Rao", "Ben Okafor", "Mei Chen", "Tomas Lind", "Zoe Park"]);
  expect([kept(1)?.slice(0, 15), kept(2)]).toEqual(["data:image/webp", ben]);
  expect(faces(".pp-row")).toHaveLength(3);
  await press("Undo");
  expect([...host.store].filter(([k]) => /^(p|photo|loose)\//.test(k))).toEqual(before);
});

it("adds nothing when all a file had was a photo that cannot be read", async () => {
  await open({ "Zoe Park": false }, 0);
  await drop("a.vcf", vcf("Zoe Park", PHOTO(jpeg(64, 64, 9, "BROKEN"))));
  await flush(30);
  await press("Update 1 person");
  expect(says()).toContain("None of these photos could be read, so there is nothing to add.");
  expect(call.mock.calls.some(([a]) => a === "people.import.v1")).toBe(false);
});

it("writes photos into a contacts file as JPEG, and never into the file beside a code", async () => {
  await open({ "Asha Rao": true, "Ben Okafor": { phones: [{ value: "555-0100" }] } });
  await more();
  await press("Save as a file…");
  await flush(30);
  const text = async (n: number) => (await Promise.all((saved.files[n]?.parts ?? []).map((p) => (p instanceof Blob ? p.text() : String(p))))).join("");
  expect(saved.files.map((f) => f.name)).toEqual(["Asha Rao.vcf"]);
  expect(await text(0)).toContain("\r\nPHOTO;ENCODING=b;TYPE=JPEG:/9j/");
  await more();
  await press("Show as a QR code…");
  await press("Save as a file");
  expect(await text(1)).toContain("FN:Asha Rao");
  expect(await text(1)).not.toContain("PHOTO");
});
