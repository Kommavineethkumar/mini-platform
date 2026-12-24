// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { useRef, useState } from "preact/hooks";
import type { GlanceAskTo } from "../../state/glanceChat";
import { GLANCE_FILES_MAX, GLANCE_PASTE_LONG } from "../../state/glanceFiles";
import * as presenter from "../../state/glancePresenter";
import { ATTACH_WORDS, attachCopied, type Attachment } from "./attach";
import { filesPending, forgetPickedFiles, receiveMenubarFiles } from "../../state/pickedFiles";
import { forgetPicture, pictureOffers, picturePending, receiveMenubarPicture } from "../../state/screenPicture";
import { AskBox } from "./AskBox";

const png = () => new Blob([new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1])], { type: "image/png" });
let root: HTMLElement;
let send: ReturnType<typeof vi.fn>;

function Rig({ start = "agent", busy }: { start?: GlanceAskTo; busy?: boolean }) {
  const [mode, setMode] = useState<GlanceAskTo>(start), [text, setText] = useState(""), [files, setFiles] = useState<readonly Attachment[]>([]);
  const inputRef = useRef<HTMLTextAreaElement>(null);
  return h(AskBox, { modes: ["agent", "builder", "notes"], mode, onMode: setMode, text, onText: setText, files, onFiles: setFiles, inputRef, ...(busy ? { busy, hold: "going" as const } : {}) });
}
const mount = (start?: GlanceAskTo) => act(() => { render(h(Rig, { start }), root); });
const box = () => root.querySelector("textarea") as HTMLTextAreaElement;
const wait = () => act(async () => { for (let i = 0; i < 5; i++) await new Promise((r) => setTimeout(r, 0)); });
const paste = async (o: { files?: Blob[]; text?: string }) => {
  const e = new Event("paste", { bubbles: true, cancelable: true });
  Object.defineProperty(e, "clipboardData", { value: { files: o.files ?? [], getData: () => o.text ?? "" } });
  await act(() => { box().dispatchEvent(e); });
  await wait();
  return e.defaultPrevented;
};
const type = (t: string) => act(() => { box().value = t; box().dispatchEvent(new Event("input", { bubbles: true })); });
const submit = async () => { await act(() => { root.querySelector("form")?.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })); }); await wait(); };
const chips = () => [...root.querySelectorAll(".mb-file-t")].map((x) => x.textContent);
const button = (label: string) => root.querySelector<HTMLButtonElement>(`button[aria-label="${label}"]`);

beforeEach(() => {
  root = document.createElement("div"); document.body.append(root);
  send = vi.fn(async () => ({ ok: true }));
  vi.spyOn(presenter, "sendGlanceAct").mockImplementation(send as never);
});
afterEach(() => { act(() => render(null, root)); root.remove(); vi.restoreAllMocks(); vi.unstubAllGlobals(); });

describe("what you copied, with a message to Mini", () => {
  it("a pasted picture waits as a chip, goes with the words once, and is gone after", async () => {
    await mount();
    expect(await paste({ files: [png()] })).toBe(true);
    expect(chips()).toEqual(["Copied picture"]);
    expect(box().placeholder).toBe("What should Mini do with it?");
    await submit();
    expect(send).not.toHaveBeenCalled(); // words say what to do with it
    await type("What is this?");
    await submit();
    expect(send).toHaveBeenCalledWith({ kind: "ask", to: "agent", text: "What is this?", files: [{ name: "Copied picture", mimeType: "image/png", data: expect.stringMatching(/^iVBORw0KGgo/) }] });
    expect(chips()).toEqual([]);
  });

  it("short pasted words go in the box; long ones become a chip that says how long", async () => {
    await mount();
    expect(await paste({ text: "short" })).toBe(false);
    expect(await paste({ text: "x".repeat(GLANCE_PASTE_LONG + 1) })).toBe(true);
    expect(chips()).toEqual(["Copied text"]);
    expect(root.querySelector(".mb-file-s")?.textContent).toMatch(/^1.?201 characters$/);
    // A cell copied from a sheet brings a picture of itself: the words are what was meant.
    expect(await paste({ text: "42", files: [png()] })).toBe(false);
    expect(chips()).toEqual(["Copied text"]);
  });

  it("the button reads the last copy, and says how to paste when the system will not let it", async () => {
    vi.stubGlobal("navigator", { ...navigator, clipboard: { read: async () => [{ types: ["text/plain"], getType: async () => new Blob(["Hello"]) }] } });
    await mount();
    await act(() => { button("Add what you copied")?.click(); });
    await wait();
    expect(chips()).toEqual(["Copied text"]);
    await act(() => { button("Remove Copied text")?.click(); });
    expect(chips()).toEqual([]);
    vi.stubGlobal("navigator", { ...navigator, clipboard: { read: async () => { throw new DOMException("Read permission denied.", "NotAllowedError"); } } });
    await act(() => { button("Add what you copied")?.click(); });
    await wait();
    expect(root.querySelector(".mb-err")?.textContent).toMatch(/^Mini could not read what you copied\. Click in the box and press .+V instead\.$/);
  });

  it("carries only so much, and refuses other kinds of file in plain words", async () => {
    await mount();
    for (let i = 0; i <= GLANCE_FILES_MAX; i++) await paste({ files: [png()] });
    expect(chips().length).toBe(GLANCE_FILES_MAX);
    expect(root.querySelector(".mb-err")?.textContent).toBe(ATTACH_WORDS.tooMany);
    await paste({ files: [new Blob(["x"], { type: "image/tiff" })] });
    expect(root.querySelector(".mb-err")?.textContent).toBe(ATTACH_WORDS.type);
  });

  it("only Chat takes files: a picture pasted into Note turns the box to Chat, and a note never carries one", async () => {
    await mount("notes");
    expect(button("Add what you copied")).toBeNull();
    await paste({ files: [png()] });
    expect(root.querySelector("form")?.getAttribute("data-mode")).toBe("agent");
    await act(() => { ([...root.querySelectorAll<HTMLElement>("[role=radio]")].find((x) => x.textContent === "Note"))?.click(); });
    expect(chips()).toEqual([]);
    await type("Milk");
    await submit();
    expect(send).toHaveBeenCalledWith({ kind: "ask", to: "notes", text: "Milk" });
  });

  it("while Mini works, a message with a picture waits for the answer: only words can join what it is doing", async () => {
    await act(() => { render(h(Rig, { busy: true }), root); });
    await type("Look");
    await submit();
    const now = () => [...root.querySelectorAll("button")].find((b) => b.textContent === "Send now");
    expect(now()).toBeDefined();
    await paste({ files: [png()] });
    expect(root.querySelector(".mb-held")).not.toBeNull();
    expect(now()).toBeUndefined();
    await act(() => { box().dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", metaKey: true, bubbles: true, cancelable: true })); });
    await wait();
    expect(send).not.toHaveBeenCalled();
  });

  it("a send that fails keeps the words and the files", async () => {
    send.mockResolvedValueOnce({ ok: false, message: "Mini is not open" });
    await mount();
    await paste({ files: [png()] });
    await type("Look");
    await submit();
    expect(chips()).toEqual(["Copied picture"]);
    expect(box().value).toBe("Look");
  });

  it("reads a picture before the words copied with it, and says when there is nothing", async () => {
    const item = (o: Record<string, Blob>) => ({ types: Object.keys(o), getType: async (t: string) => o[t] });
    expect((await attachCopied({ read: async () => [item({ "text/plain": new Blob(["alt"]), "image/png": png() })] } as never)).file.mimeType).toBe("image/png");
    await expect(attachCopied({ read: async () => [] } as never)).rejects.toThrow(ATTACH_WORDS.nothing);
    await expect(attachCopied({ readText: async () => " " } as never)).rejects.toThrow(ATTACH_WORDS.nothing);
  });
});

describe("a picture of the screen, with a message to Mini", () => {
  const sentToDesktop: string[] = [];
  const PNG = "iVBORw0KGgoB";
  const items = () => [...document.querySelectorAll<HTMLElement>("[role='menuitem']")];
  const press = (el: Element | null | undefined) => act(() => { (el as HTMLElement).click(); });
  const answer = async (a: Record<string, unknown>) => { await act(() => { picturePending.value = true; receiveMenubarPicture({ what: "window", ...a }); }); await wait(); };
  beforeEach(() => {
    sentToDesktop.length = 0;
    forgetPicture();
    pictureOffers.value = ["window", "area", "screen"];
    Object.assign(window, { __MINI__: { desktop: true }, ipc: { postMessage: (m: string) => sentToDesktop.push(m) } });
  });
  afterEach(() => { pictureOffers.value = []; });

  it("the + offers what was copied and each picture; nothing is taken before a press", async () => {
    await mount();
    expect(button("Add what you copied")).toBeNull();
    await press(button("Add to your message"));
    expect(items().map((x) => x.textContent?.trim())).toEqual(["Files", "What you copied", "Picture of a window", "Picture of part of the screen", "Picture of the whole screen"]);
    expect(sentToDesktop).toEqual([]);
    await press(items()[3]);
    expect(sentToDesktop).toEqual(['{"type":"menubar.picture","what":"area"}']);
    expect(items()).toEqual([]);
  });

  it("the picture is shown large, is not sent by itself, and goes with the words", async () => {
    await mount();
    await answer({ ok: true, mime: "image/png", data: PNG });
    expect(chips()).toEqual(["Your screen"]);
    expect(root.querySelector(".mb-file[data-look] img")?.getAttribute("src")).toBe(`data:image/png;base64,${PNG}`);
    expect(send).not.toHaveBeenCalled();
    await type("What does this error mean?");
    await submit();
    expect(send).toHaveBeenCalledWith({ kind: "ask", to: "agent", text: "What does this error mean?", files: [{ name: "Your screen", mimeType: "image/png", data: PNG }] });
  });

  it("can be taken out again", async () => {
    await mount();
    await answer({ ok: true, mime: "image/png", data: PNG });
    await press(button("Remove Your screen"));
    expect(chips()).toEqual([]);
  });

  it("says where to allow it when macOS does not let Mini see the screen, and keeps the words", async () => {
    await mount();
    await type("Half a question");
    await answer({ ok: false, reason: "not_allowed" });
    expect(root.querySelector(".mb-unseen")?.textContent).toContain("Turn on Mini in System Settings");
    expect(box().value).toBe("Half a question");
    await press([...root.querySelectorAll("button")].find((b) => b.textContent === "Open System Settings"));
    expect(sentToDesktop).toEqual(['{"type":"menubar.picture.settings"}']);
    await press(button("Dismiss"));
    expect(root.querySelector(".mb-unseen")).toBeNull();
  });

  it("giving up says nothing; a failure says so", async () => {
    await mount();
    await answer({ ok: false, reason: "cancelled" });
    expect(root.querySelector("[role='alert']")).toBeNull();
    await answer({ ok: false, reason: "failed" });
    expect(root.querySelector("[role='alert']")?.textContent).toBe(ATTACH_WORDS.screen);
  });

  it("where no picture can be taken, the + has files and the last copy; outside the desktop app there is only the copy button", async () => {
    pictureOffers.value = [];
    await mount();
    await press(button("Add to your message"));
    expect(items().map((x) => x.textContent?.trim())).toEqual(["Files", "What you copied"]);
    await act(() => render(null, root));
    delete (window as { ipc?: unknown }).ipc;
    await mount();
    expect(button("Add what you copied")).not.toBeNull();
    expect(button("Add to your message")).toBeNull();
  });
});

describe("files, with a message to Mini", () => {
  const drop = async (files: File[], items: unknown[] = []) => {
    const at = (type: string) => { const e = new Event(type, { bubbles: true, cancelable: true }); Object.defineProperty(e, "dataTransfer", { value: { types: ["Files"], files, items } }); return e; };
    // Let go beside the box, not on it.
    const over = at("dragover"), let_go = at("drop");
    await act(() => { document.body.dispatchEvent(over); });
    const lit = root.querySelector(".mb-ask")?.hasAttribute("data-over");
    await act(() => { document.body.dispatchEvent(let_go); });
    await wait(); await wait();
    return { lit, kept: over.defaultPrevented && let_go.defaultPrevented };
  };
  const text = (name: string, body = "Hello") => new File([body], name);
  const err = () => root.querySelector(".mb-err")?.textContent ?? "";
  const notes = () => [...root.querySelectorAll(".mb-file-s")].map((x) => x.textContent);
  const settle = async (ok: () => boolean) => { for (let i = 0; i < 100 && !ok(); i++) await wait(); };

  it("several dropped anywhere on the window wait in the order they came, and their words go with the message", async () => {
    await mount("notes");
    expect(await drop([text("plan.md", "# Plan"), text("data.csv", "a,b\n1,2")])).toEqual({ lit: true, kept: true });
    await settle(() => chips().length === 2);
    expect(chips()).toEqual(["plan.md", "data.csv"]);
    expect(notes()).toEqual(["6 characters", "7 characters"]);
    expect(root.querySelector("form")?.getAttribute("data-mode")).toBe("agent");
    expect(root.querySelector(".mb-ask")?.hasAttribute("data-over")).toBe(false);
    expect(box().placeholder).toBe("What should Mini do with them?");
    await type("Compare");
    await submit();
    expect(send).toHaveBeenCalledWith({ kind: "ask", to: "agent", text: "Compare", files: [{ name: "plan.md", mimeType: "text/plain", data: btoa("# Plan") }, { name: "data.csv", mimeType: "text/plain", data: btoa("a,b\n1,2") }] });
  });

  it("each one that cannot be added is named with its reason, and the others are added", async () => {
    await mount();
    await drop([text("empty.txt", ""), new File([new Uint8Array([0x49, 0x44, 0x33, 4, 0, 0])], "song.mp3"), text("ok.txt"), text("Trip")], [{ kind: "file", webkitGetAsEntry: () => ({ isDirectory: true, name: "Trip" }) }]);
    await settle(() => err().split("\n").length === 3);
    expect(chips()).toEqual(["ok.txt"]);
    expect(err().split("\n")).toEqual([
      "empty.txt: This file is empty.",
      "song.mp3: Mini can't read this kind of file here. Pictures, PDFs, Word, Excel, PowerPoint and text files work.",
      `Trip: ${ATTACH_WORDS.folder}`,
    ]);
    await type("x");
    expect(err()).toBe("");
  });

  it("takes three, and names the ones left out", async () => {
    await mount();
    await drop([1, 2, 3, 4, 5].map((n) => text(`${n}.txt`)));
    await settle(() => !!err());
    expect(chips()).toEqual(["1.txt", "2.txt", "3.txt"]);
    expect(err()).toBe("One message takes up to 3 files. Not added: 4.txt, 5.txt.");
  });

  it("a file copied in a folder window is added by a paste; its name is not typed", async () => {
    await mount();
    expect(await paste({ files: [text("report.txt")], text: "report.txt" })).toBe(true);
    await settle(() => chips().length === 1);
    expect(chips()).toEqual(["report.txt"]);
    // A picture file too: it keeps its own name.
    expect(await paste({ files: [new File([png()], "chart.png", { type: "image/png" })], text: "/home/me/chart.png" })).toBe(true);
    await settle(() => chips().length === 2);
    expect(chips()).toEqual(["report.txt", "chart.png"]);
  });

  it("picked ones come from the system's dialog, asked for by a press", async () => {
    const sentToDesktop: string[] = [];
    Object.assign(window, { __MINI__: { desktop: true }, ipc: { postMessage: (m: string) => sentToDesktop.push(m) } });
    await mount();
    await act(() => { button("Add to your message")?.click(); });
    await act(() => { [...document.querySelectorAll<HTMLElement>("[role='menuitem']")].find((x) => x.textContent?.trim() === "Files")?.click(); });
    expect(sentToDesktop).toEqual(['{"type":"menubar.files"}']);
    expect(filesPending.value).toBe(true);
    const tell = (m: unknown) => act(() => { receiveMenubarFiles(m); });
    await tell({ count: 4 });
    await tell({ name: "a.txt", data: btoa("Hi") });
    await tell({ name: "film.mov", reason: "too_large" });
    await tell({ name: "gone.txt", reason: "unreadable" });
    expect(chips()).toEqual([]);
    await tell({ name: "b.txt", reason: "too_many" });
    expect(filesPending.value).toBe(false);
    await settle(() => !!err());
    expect(chips()).toEqual(["a.txt"]);
    expect(err().split("\n")).toEqual([`film.mov: ${ATTACH_WORDS.heavy}`, `gone.txt: ${ATTACH_WORDS.file}`, "One message takes up to 3 files. Not added: b.txt."]);
    forgetPickedFiles();
    expect(receiveMenubarFiles({ count: 1 })).toBe(false); // nobody asked
    // On Linux the desktop hands over what was let go on the window.
    await tell({ over: true });
    expect(root.querySelector(".mb-ask")?.hasAttribute("data-over")).toBe(true);
    await tell({ over: false }); await tell({ count: 1, dropped: true }); await tell({ name: "c.txt", data: btoa("Yo") });
    await settle(() => chips().length === 2);
    expect(chips()).toEqual(["a.txt", "c.txt"]);
  });
});
