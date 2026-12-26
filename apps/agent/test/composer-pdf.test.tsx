// @vitest-environment happy-dom
// "PDF in Reader": the Add menu's chip that reads the PDF the person has open in the Reader, with no path to type.
// The words come from `reader.text.vN` with no path (the Reader answers for the PDF it has open); the Reader's own
// messages are written for the model, so the Agent turns them into plain sentences.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, describe, expect, it, vi } from "vitest";
import { openPdfError, openPdfName } from "../src/ui/composerAdd";
import { Controller } from "../src/ui/controller";
import { OFFICE_ATTACH } from "../src/ui/officeText";
import { Composer } from "../src/ui/parts";

const root = document.createElement("div");
document.body.append(root);
const controllers: Controller[] = [];
afterEach(async () => { render(null, root); vi.restoreAllMocks(); for (const c of controllers.splice(0)) await c.dispose(); });

type Invoke = (action: string, input: unknown) => Promise<unknown>;
const READER = { id: "reader.text.v1", sideEffect: "none", appId: "dev.mini.reader" };
const BROWSER = [{ id: "browser.read.v1", sideEffect: "none" }];
const ok = (output: unknown) => ({ status: "ok", output, invocation: "i" });
const denied = (message: string) => ({ status: "denied", error: { code: "unreadable", message }, invocation: "i" });
const pending = { status: "pending", request: "r", expiresAt: 1, invocation: "i" };
const pdfOf = (o: Record<string, unknown> = {}) => ok({ path: "docs/Report.pdf", title: "Annual report", name: "Report.pdf", pageCount: 2, pages: [{ page: 1, label: "1", text: "First page words" }, { page: 2, label: "2", text: "Second page" }], totalPages: 2, truncated: false, ...o });

function start(invoke: Invoke, actions: unknown[] = [...BROWSER, READER]) {
  const kv = new Map<string, unknown>();
  const inv = vi.fn(invoke);
  const mini = {
    context: { workspace: "w" }, settings: {}, on: () => () => {},
    kv: { get: async (k: string) => kv.get(k), set: async (k: string, v: unknown) => void kv.set(k, structuredClone(v)), delete: async (k: string) => void kv.delete(k) },
    model: { models: async () => [] }, cap: async () => ({}), capStream: async function* () {},
    actions: { list: async () => [] }, ui: { setTitle() {}, island() {}, openView: vi.fn() },
    invoke: inv,
  };
  const c = new Controller(mini as never, { settings: {}, token: "t", hostUrl: "h", app: { id: "dev.mini.agent", version: "1" }, view: { id: "main", instance: "i", slot: "pane" }, context: { workspace: "w" }, theme: "light" } as never);
  c.set({ actions: actions as never });
  controllers.push(c);
  return { c, inv };
}
const pdfRow = (c: Controller) => c.attachSources().find((x) => x.openPdf);

describe("PDF in Reader: the words for the chip and for each problem", () => {
  it("openPdfName names the chip after the file, then the path's last segment, then the title, then PDF", () => {
    expect(openPdfName({ name: "Report.pdf", path: "docs/Other.pdf", title: "Annual report" })).toBe("Report.pdf");
    expect(openPdfName({ name: "  ", path: "docs\\Q3 plan.pdf", title: "Plan" })).toBe("Q3 plan.pdf");
    expect(openPdfName({ title: "Annual report" })).toBe("Annual report");
    expect(openPdfName({})).toBe("PDF");
    expect(openPdfName(undefined)).toBe("PDF");
    expect(openPdfName("nope")).toBe("PDF");
  });

  it("openPdfName cleans the name like a page title: one line, no control or direction marks, at most 60 characters", () => {
    expect(openPdfName({ name: "a‮b\nc\td.pdf" })).toBe("a b c d.pdf");
    expect(openPdfName({ name: `${"x".repeat(80)}.pdf` }).length).toBeLessThanOrEqual(60);
  });

  it("openPdfError says each problem in a plain sentence, never the Reader's own words", () => {
    const say = (m: string) => openPdfError("denied", m);
    expect(say("No PDF is open. Pass a workspace-relative `path` to a .pdf file.")).toBe("No PDF is open. Open one in the Reader, then try again.");
    expect(say("Report.pdf has no selectable text; it looks like a scanned image, and the Reader does not run OCR.")).toBe("This PDF is a scan, so there is no text to add.");
    expect(say("This PDF is password protected. Ask the person to open it in the Reader and enter the password.")).toBe("This PDF is protected with a password. Unlock it in the Reader first.");
    expect(say("Reader couldn't prepare the text for this PDF. The person can still open Page view to read it.")).toBe("The Reader couldn't read the words in this PDF.");
    expect(say("The open PDF changed while Reader was working. Reopen the intended PDF and try again.")).toBe("The open PDF changed while it was being read. Try again.");
    expect(say("something odd with `reader.text.v1`")).toBe("The PDF couldn't be read. Try again.");
    expect(openPdfError("denied", undefined)).toBe("The PDF couldn't be read. Try again.");
    expect(openPdfError("pending")).toBe("Waiting for your approval to read the PDF in the Reader.");
    expect(openPdfError("failed")).toBe("The PDF couldn't be read. Try again.");
    expect(openPdfError("denied", "No approval: the host denied it.")).toBe("Reading the PDF wasn't allowed.");
  });
});

describe("PDF in Reader: Controller.attach", () => {
  it("offers the row only when the Reader's text action is installed, and never calls anything to find out", () => {
    const { c, inv } = start(async () => pdfOf());
    expect(pdfRow(c)).toMatchObject({ kind: "file", label: "PDF in Reader", action: "reader.text.v1", hint: "The PDF you have open" });
    expect(inv).not.toHaveBeenCalled();
    c.set({ actions: BROWSER as never });
    expect(pdfRow(c)).toBeUndefined();
    c.set({ actions: [{ ...READER, appId: "com.example.other" }] as never });
    expect(pdfRow(c)).toBeUndefined();
    c.set({ actions: [{ ...READER, sideEffect: "local" }] as never });
    expect(pdfRow(c)).toBeUndefined();
  });

  it("gives every row a plain hint, never an action id", () => {
    const { c } = start(async () => pdfOf(), [
      { id: "browser.read.v1", sideEffect: "none" }, { id: "terminal.output.v1", sideEffect: "none" }, { id: "files.read.v1", sideEffect: "none" },
      { id: "browser.screenshot.v1", sideEffect: "none" }, READER,
    ]);
    const rows = c.attachSources();
    expect(rows.map((r) => r.label)).toEqual(["This page", "Terminal output", "File", "Browser screenshot", "PDF in Reader"]);
    for (const r of rows) {
      expect(r.hint.length).toBeGreaterThan(0);
      expect(r.hint).not.toMatch(/\.v\d|[a-z]+\.[a-z]+\./);
    }
  });

  it("reads the open PDF with no path and a page budget, and adds an untrusted chip named after the file", async () => {
    const { c, inv } = start(async () => pdfOf());
    await c.attach(must(pdfRow(c)));
    expect(inv).toHaveBeenCalledTimes(1);
    expect(inv).toHaveBeenCalledWith("reader.text.v1", { maxChars: 36_000 });
    expect(c.state.attachments).toEqual([{ kind: "file", label: "Report.pdf", text: "[Page 1]\nFirst page words\n\n[Page 2]\nSecond page", untrusted: true, from: { kind: "document", path: "docs/Report.pdf", title: "Annual report" } }]);
    expect(c.state.error).toBeUndefined();
    expect(c.state.attaching).toBeUndefined();
  });

  it("ends a long PDF with the line that says where the text stops, and adds nothing the cap would cut again", async () => {
    const pages = [1, 2, 3, 4].map((n) => ({ page: n, label: String(n), text: `${n}`.repeat(9_990) }));
    const { c } = start(async () => pdfOf({ pages, totalPages: 9 }));
    await c.attach(must(pdfRow(c)));
    const text = c.state.attachments[0].text;
    expect(text.length).toBeLessThanOrEqual(40_000);
    expect(text.endsWith("The PDF goes on: the text stops on page 3 of 9.")).toBe(true);
    expect(c.attachmentCut(c.state.attachments[0])).toBeUndefined();
  });

  it("a mixed PDF is attached with its words, and the last line names the pages that had none", async () => {
    const pages = [{ page: 1, label: "1", text: "Intro words" }, { page: 2, label: "2", text: " " }, { page: 3, label: "3", text: "More words" }, { page: 4, label: "4", text: "" }];
    const { c } = start(async () => pdfOf({ pages, totalPages: 4 }));
    await c.attach(must(pdfRow(c)));
    expect(c.state.attachments[0].text).toBe(
      "[Page 1]\nIntro words\n\n[Page 3]\nMore words\n\nPages 2 and 4 have no text (blank or a scan), so nothing from them is here.",
    );
    expect(c.state.error).toBeUndefined();
    expect(c.attachmentCut(c.state.attachments[0])).toBeUndefined();
  });

  it("puts the same PDF in once: a second read replaces the first chip of that name", async () => {
    const { c } = start(async () => pdfOf());
    await c.attach(must(pdfRow(c)));
    await c.attach(must(pdfRow(c)));
    expect(c.state.attachments.map((x) => x.label)).toEqual(["Report.pdf"]);
  });

  it("keeps two different PDFs as two chips", async () => {
    let name = "A.pdf";
    const { c } = start(async () => pdfOf({ name }));
    await c.attach(must(pdfRow(c)));
    name = "B.pdf";
    await c.attach(must(pdfRow(c)));
    expect(c.state.attachments.map((x) => x.label)).toEqual(["A.pdf", "B.pdf"]);
  });

  it.each([
    ["no PDF open", denied("No PDF is open. Pass a workspace-relative `path` to a .pdf file."), "No PDF is open. Open one in the Reader, then try again."],
    ["a scan", denied("Scan.pdf has no selectable text; it looks like a scanned image, and the Reader does not run OCR."), "This PDF is a scan, so there is no text to add."],
    ["a locked PDF", denied("This PDF is password protected. Ask the person to open it in the Reader and enter the password."), "This PDF is protected with a password. Unlock it in the Reader first."],
    ["a PDF that changed", denied("The open PDF changed while Reader was working. Reopen the intended PDF and try again."), "The open PDF changed while it was being read. Try again."],
    ["an approval that is pending", pending, "Waiting for your approval to read the PDF in the Reader."],
    ["words the Agent does not know", denied("kaboom in reader.text.v1"), "The PDF couldn't be read. Try again."],
  ])("for %s: says it in plain words, adds no chip and ends the spinner", async (_name, answer, line) => {
    const { c } = start(async () => answer);
    await c.attach(must(pdfRow(c)));
    expect(c.state.error).toBe(line);
    expect(c.state.attachments).toEqual([]);
    expect(c.state.attaching).toBeUndefined();
  });

  it("says so when the Reader answers with pages that hold no words", async () => {
    const { c } = start(async () => pdfOf({ pages: [{ page: 1, label: "1", text: "  " }] }));
    await c.attach(must(pdfRow(c)));
    expect(c.state.error).toBe("This PDF is a scan, so there is no text to add.");
    expect(c.state.attachments).toEqual([]);
  });

  it("says the PDF could not be read, in plain words, when the call itself fails", async () => {
    const { c } = start(async () => { throw new Error("socket closed at reader.text.v1"); });
    await c.attach(must(pdfRow(c)));
    expect(c.state.error).toBe("The PDF couldn't be read. Try again.");
    expect(c.state.attaching).toBeUndefined();
  });

  it.each([
    ["no PDF open", "No PDF is open. Pass a workspace-relative `path` to a .pdf file.", "No PDF is open. Open one in the Reader, then try again."],
    ["a Reader that could not prepare the text", "Reader couldn't prepare the text for this PDF. The person can still open Page view to read it.", "The Reader couldn't read the words in this PDF."],
    ["a scan", "Scan.pdf has no selectable text; it looks like a scanned image.", "This PDF is a scan, so there is no text to add."],
  ])("for %s thrown by the host (an app's own error is a failed call, not a denial): says it in plain words", async (_name, message, line) => {
    const { c } = start(async () => { throw new Error(message); });
    await c.attach(must(pdfRow(c)));
    expect(c.state.error).toBe(line);
    expect(c.state.attachments).toEqual([]);
  });

  it("drops an answer that arrives after the person moved on", async () => {
    let release: (v: unknown) => void = () => {};
    const { c } = start(() => new Promise((r) => { release = r; }));
    const reading = c.attach(must(pdfRow(c)));
    await Promise.resolve();
    expect(c.state.attaching).toBe("file");
    c.set({ newChatKey: c.state.newChatKey + 1 });
    release(pdfOf());
    await reading;
    expect(c.state.attachments).toEqual([]);
  });
});

function must<T>(v: T | null | undefined): T {
  if (v === null || v === undefined) throw new Error("missing");
  return v;
}

describe("PDF in Reader: the Add menu", () => {
  const sources = [
    { kind: "page", label: "This page", icon: "doc", action: "browser.read.v1", hint: "The page you have open" },
    { kind: "file", label: "PDF in Reader", icon: "doc", action: "reader.text.v1", openPdf: true, hint: "The PDF you have open" },
  ];
  const base = { conv: { id: "a" }, session: { running: false, queue: [] }, skills: [], models: [], modelsLoaded: false, attachments: [], mode: "ask", thinking: "off", runs: {} };
  function stub(src: typeof sources = sources) {
    return {
      followUpDefault: () => "queue", todoItems: () => [], attachSources: () => src, contextMeter: () => null,
      loadSkills: async () => {}, draftOf: async () => "", saveDraft: () => {}, consumePrefill: () => {},
      attach: vi.fn(async () => {}), attachDocumentFiles: vi.fn(async () => 0), set: vi.fn(), saveRecipe: vi.fn(), mini: { ui: { toast: () => {} } },
    };
  }
  const show = async (c: unknown) => { await act(async () => { render(<Composer c={c as never} s={base as never} />, root); }); };
  const pressAdd = () => must([...root.querySelectorAll("button")].find((b) => b.textContent?.trim() === "Add")).click();
  const rows = () => [...root.querySelectorAll<HTMLElement>("[role=menuitem]")];
  const rowNamed = (t: string) => rows().find((r) => r.querySelector(".l")?.textContent === t);
  const openContext = async () => {
    await act(() => { pressAdd(); });
    await act(() => { rowNamed("Add context")?.click(); });
  };

  it("lists PDF in Reader under Add context with a plain line under it, and names it in the Add row's line", async () => {
    const c = stub();
    await show(c);
    await act(() => { pressAdd(); });
    expect(rowNamed("Add context")?.textContent).toContain("pdf in reader");
    await act(() => { rowNamed("Add context")?.click(); });
    expect(rows().map((r) => r.querySelector(".l")?.textContent)).toContain("PDF in Reader");
    const text = root.textContent ?? "";
    expect(text).toContain("The PDF you have open");
    expect(text).toContain("The page you have open");
    expect(text).not.toContain("reader.text.v1");
    expect(text).not.toContain("browser.read.v1");
  });

  it("reads the open PDF on a tap, whether or not one is open", async () => {
    const c = stub();
    await show(c);
    await openContext();
    await act(() => { rowNamed("PDF in Reader")?.click(); });
    expect(c.attach).toHaveBeenCalledTimes(1);
    expect(c.attach).toHaveBeenCalledWith(sources[1]);
  });
});

describe("PDF in Reader: a PDF dropped into the box", () => {
  const base = { conv: { id: "a" }, session: { running: false, queue: [] }, skills: [], models: [], modelsLoaded: false, attachments: [], mode: "ask", thinking: "off", runs: {} };
  const withRow = [{ kind: "file", label: "PDF in Reader", icon: "doc", action: "reader.text.v1", openPdf: true, hint: "The PDF you have open" }];
  function dropOf(...files: File[]) {
    const e = new Event("drop", { bubbles: true, cancelable: true }) as Event & { dataTransfer?: unknown };
    e.dataTransfer = { files, items: files.map((f) => ({ kind: "file", type: f.type, getAsFile: () => f })), types: ["Files"], getData: () => "" };
    return e;
  }
  async function drop(sources: unknown[], ...files: File[]) {
    const set = vi.fn();
    const c = {
      followUpDefault: () => "queue", todoItems: () => [], attachSources: () => sources, contextMeter: () => null,
      loadSkills: async () => {}, draftOf: async () => "", saveDraft: () => {}, consumePrefill: () => {},
      attach: vi.fn(async () => {}), attachDocumentFiles: vi.fn(async () => 0), set, saveRecipe: vi.fn(), mini: { ui: { toast: () => {} } },
    };
    await act(async () => { render(<Composer c={c as never} s={base as never} />, root); });
    await act(() => { must(root.querySelector<HTMLElement>(".composer")).dispatchEvent(dropOf(...files)); });
    return { set, attachDocumentFiles: c.attachDocumentFiles };
  }
  const pdf = new File(["%PDF"], "report.pdf", { type: "application/pdf" });

  it("is attached like a Word file, with the Reader or without it", async () => {
    for (const sources of [withRow, []]) {
      const { set, attachDocumentFiles } = await drop(sources, pdf);
      expect(attachDocumentFiles).toHaveBeenCalledWith([pdf]);
      expect(set).not.toHaveBeenCalled();
    }
  });

  it("text files go along too, and a Markdown file dropped by itself is still a skill to look at", async () => {
    const notes = new File(["x"], "notes.txt"), table = new File(["a,b"], "Table.CSV"), md = new File(["# Hi"], "plan.md");
    expect((await drop([], notes, table)).attachDocumentFiles).toHaveBeenCalledWith([notes, table]);
    expect((await drop([], pdf, md)).attachDocumentFiles).toHaveBeenCalledWith([pdf, md]);
    expect((await drop([], md)).attachDocumentFiles).not.toHaveBeenCalled();
  });

  it("a text file's words are read; one that is cut says so on its chip and to the model; one that is no text is refused in words", async () => {
    const { c } = start(async () => ok({}));
    await c.attachDocumentFiles([new File(["Name,Total\nTea,4 paid with 4111 1111 1111 1111"], "costs.csv")]);
    expect(c.state.attachments[0]).toMatchObject({ kind: "file", label: "costs.csv", untrusted: true });
    expect(c.state.attachments[0].text).toContain("Tea,4");
    expect(c.state.attachments[0].text).not.toContain("4111");
    expect(c.attachmentCut(c.state.attachments[0])).toBeUndefined();
    await c.attachDocumentFiles([new File(["word ".repeat(20_000)], "long.log")]);
    const long = c.state.attachments[1];
    expect(long.text.length).toBeLessThanOrEqual(40_000);
    expect(long.text).toMatch(/only its start is here\]$/);
    expect(c.attachmentCut(long)).toBe(Infinity);
    await c.attachDocumentFiles([new File([new Uint8Array([1, 2, 0, 4])], "odd.txt"), new File([], "none.txt")]);
    expect(c.state.error).toBe("odd.txt: Mini can't read this kind of file here. Pictures, PDFs, Word, Excel, PowerPoint and text files work. none.txt: This file is empty.");
  });

  it("other files are refused as before", async () => {
    expect((await drop(withRow, new File(["x"], "clip.mov"))).set).toHaveBeenCalledWith({ error: OFFICE_ATTACH.refused });
  });

  it("one the window is not given says what works instead, and its address is not written into the message; a dragged link still is", async () => {
    const dropped = async (uri: string, types: string[]) => {
      const r = await drop([], pdf), e = new Event("drop", { bubbles: true, cancelable: true });
      r.set.mockClear();
      Object.defineProperty(e, "dataTransfer", { value: { files: [], items: [], types, getData: (k: string) => (k === "text/uri-list" ? uri : "") } });
      await act(() => { must(root.querySelector("textarea")).dispatchEvent(e); });
      return { set: r.set, kept: e.defaultPrevented };
    };
    const file = await dropped("", ["text/uri-list", "text/html"]);
    expect(file.set).toHaveBeenCalledWith({ error: OFFICE_ATTACH.notHanded });
    expect(file.kept).toBe(true);
    const link = await dropped("https://harbour.example/", ["text/uri-list", "text/html"]);
    expect(link.set).not.toHaveBeenCalled();
    expect(link.kept).toBe(false);
  });

  it("is attached when its copy is pasted, also with its name beside it, and a file that cannot be read says so", async () => {
    let types = ["Files"];
    const paste = async (words: string, ...files: File[]) => {
      const r = await drop([], pdf);
      // The box takes a paste once the chat's draft was read.
      await act(async () => { await new Promise((done) => setTimeout(done, 0)); });
      r.attachDocumentFiles.mockClear();
      const e = new Event("paste", { bubbles: true, cancelable: true });
      Object.defineProperty(e, "clipboardData", { value: { files, items: [], types, getData: (k: string) => (k === "text/plain" ? words : "") } });
      await act(() => { must(root.querySelector("textarea")).dispatchEvent(e); });
      return r;
    };
    expect((await paste("", pdf)).attachDocumentFiles).toHaveBeenCalledWith([pdf]);
    expect((await paste("report.pdf", pdf)).attachDocumentFiles).toHaveBeenCalledWith([pdf]);
    expect((await paste("Words copied with a file of them", pdf)).attachDocumentFiles).not.toHaveBeenCalled();
    expect((await paste("", new File(["x"], "clip.mov"))).set).toHaveBeenCalledWith({ error: OFFICE_ATTACH.refused });
    // A Linux window gets only where the copied file is, so the paste would do nothing at all.
    expect((await paste("")).set).not.toHaveBeenCalled();
    types = ["text/uri-list"];
    expect((await paste("")).set).toHaveBeenCalledWith({ error: OFFICE_ATTACH.notHanded });
    expect((await paste("/home/ada/costs.csv")).set).not.toHaveBeenCalled();
  });
});
