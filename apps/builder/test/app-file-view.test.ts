// @vitest-environment node
// Mini's viewer of a record's file (core/app/fileView.ts): what is shown for each kind of file, the way from one to the next, and
// that nothing in a file is ever treated as part of the page.
import { Window } from "happy-dom";
import { describe, expect, it, vi } from "vitest";
import { fileViewer } from "../src/core/app/fileView";
import type { KeptFile } from "../src/core/app/files";

const settle = (ms = 5) => new Promise((r) => setTimeout(r, ms));
const data = (type: string, text: string | Uint8Array) => `data:${type};base64,${Buffer.from(text as string).toString("base64")}`;
const file = (id: string, name: string, type: string, size = 1200): KeptFile => ({ id, name, type, size });

function setup(files: Record<string, string | Error | Promise<string>>) {
  const win = new Window();
  let root: any = null;
  const attach = win.Element.prototype.attachShadow;
  win.Element.prototype.attachShadow = function (this: unknown, init: any) { root = attach.call(this as any, init); return root; };
  win.document.body.innerHTML = "<button id=from>Open</button>";
  const from = win.document.getElementById("from") as any;
  from.focus();
  const asked: string[] = [];
  const view = fileViewer(win.document as unknown as Document, async (f) => {
    asked.push(f.id);
    const v = await files[f.id];
    if (v instanceof Error) throw v;
    if (v === undefined) throw new Error("This file is not on this computer.");
    return v;
  });
  const q = (css: string) => root.querySelector(css);
  return {
    win, view, asked, from, q,
    text: () => String(q(".hold").textContent),
    open: () => Boolean(win.document.querySelector("mini-file")),
    key: (key: string) => q("dialog").dispatchEvent(new (win as any).KeyboardEvent("keydown", { key, bubbles: true, cancelable: true })),
    press: (name: string) => q(`[aria-label="${name}"]`).click(),
  };
}

describe("mini.viewFile", () => {
  it("shows a picture with its name, its size and Save", async () => {
    const png = data("image/png", "x");
    const v = setup({ a: png });
    expect(v.view(file("a", "Desk.png", "image/png", 340_000))).toBe(true);
    await settle();
    expect(v.q("h2").textContent).toBe("Desk.png");
    expect(v.q("#about").textContent).toBe("340 KB");
    expect(v.q("img").src).toBe(png);
    expect(v.q("img").alt).toBe("Desk.png");
    expect([v.q("a.save").href, v.q("a.save").download, v.q("a.save").hidden]).toEqual([png, "Desk.png", false]);
    expect(v.q("[aria-label='Next file']").hidden).toBe(true);
    v.press("Close");
    expect(v.open()).toBe(false);
    expect(v.win.document.activeElement === v.from).toBe(true);
  });

  it("goes through the files beside it, with the buttons and the arrow keys, and round again", async () => {
    const v = setup({ a: data("image/png", "a"), b: data("image/png", "b") });
    const [a, b] = [file("a", "a.png", "image/png"), file("b", "b.png", "image/png")];
    v.view(b, [a, null, b, a, "no"]);
    await settle();
    expect(v.q("#about").textContent).toBe("1 KB · 2 of 2");
    v.key("ArrowRight");
    await settle();
    expect(v.q("h2").textContent).toBe("a.png");
    v.press("Previous file");
    await settle();
    expect(v.q("h2").textContent).toBe("b.png");
  });

  it("reads text as text, whatever is in it", async () => {
    const evil = '<img src=x onerror="hit()"> é';
    const v = setup({ a: data("text/plain", evil), b: data("application/octet-stream", new Uint8Array([99, 97, 102, 233])), h: data("text/html", evil), e: data("text/plain", " ") });
    v.view(file("a", "note.txt", "text/plain"));
    await settle();
    expect(v.q("pre").textContent).toBe(evil);
    expect(v.q(".hold img")).toBeNull();
    expect(v.q(".hold").tabIndex).toBe(0);
    v.view(file("b", "old.txt", "application/octet-stream"));
    await settle();
    expect(v.q("pre").textContent).toBe("café");
    v.view(file("h", "page.html", "text/html"));
    await settle();
    expect(v.text()).toContain("no preview");
    v.view(file("e", "empty.txt", "text/plain"));
    await settle();
    expect(v.text()).toBe("This file is empty.");
  });

  it("shows a spreadsheet saved as text as rows, the first 200 of them", async () => {
    const v = setup({ a: data("text/csv", 'Name;Note\r\n"Bo; Lind";"say ""hi""\nthere"\r\n\r\nMei;'), b: data("text/csv", `n\n${Array.from({ length: 300 }, (_, i) => i).join("\n")}`) });
    v.view(file("a", "people.csv", "text/csv"));
    await settle();
    expect([...v.q("table").querySelectorAll("tr")].map((tr: any) => [...tr.children].map((c: any) => c.textContent))).toEqual([["Name", "Note"], ["Bo; Lind", 'say "hi"\nthere'], ["Mei", ""]]);
    v.view(file("b", "long.csv", "text/csv"));
    await settle();
    expect(v.q("table").querySelectorAll("tr").length).toBe(200);
    expect(v.text()).toContain("These are the first 200 rows");
  });

  it("says why a file is not there, and tries again", async () => {
    const files: Record<string, string | Error> = { a: new Error("This file has not reached the team yet.") };
    const v = setup(files);
    v.view(file("a", "scan.zip", "application/zip"));
    await settle();
    expect(v.text()).toContain("This file has not reached the team yet.");
    expect(v.q("a.save").hidden).toBe(true);
    files.a = data("application/zip", "x");
    v.q(".say button").click();
    await settle();
    expect(v.text()).toContain("There is no preview for this kind of file");
    expect(v.q("a.save").hidden).toBe(false);
  });

  it("hands a PDF or an Office file to Mini's script for documents, fetched once, and ends it when the person goes on", async () => {
    const v = setup({ a: data("application/pdf", "%PDF"), b: data("", "PK"), c: data("text/plain", "hi") });
    const files = [file("a", "Lease.pdf", ""), file("b", "Costs.XLSX", ""), file("c", "c.txt", "text/plain")];
    const log: string[] = [];
    let fail: (words: string) => void = () => undefined;
    const script = () => v.win.document.querySelector("head script") as any;
    // The page has no server here, so the script does not come by itself.
    const add = v.win.document.head.append.bind(v.win.document.head);
    v.win.document.head.append = (s: any) => { log.push(`${s.getAttribute("crossorigin")} ${s.type} ${s.getAttribute("src")}`); s.removeAttribute("src"); s.type = "x"; add(s); };
    v.view(files[0], files);
    await settle();
    expect(log.splice(0)).toEqual(["anonymous module /shared/v1/documents.js"]);
    (v.win as any).miniDocuments = { show: (o: any) => { fail = o.fail; log.push(`${o.name} ${new TextDecoder().decode(o.bytes)}`); o.into.textContent = o.name; return { end: () => { log.push("end"); } }; } };
    script().onload();
    await settle();
    expect(v.text()).toBe("Lease.pdf");
    expect(v.q("a.save").download).toBe("Lease.pdf");
    v.key("ArrowRight");
    await settle();
    v.key("ArrowRight");
    await settle();
    expect(log).toEqual(["Lease.pdf %PDF", "end", "Costs.XLSX PK", "end"]);
    fail("It stopped.");
    expect(v.text()).toBe("hi");
    v.key("ArrowRight");
    await settle();
    fail("<b>It stopped.");
    expect(v.text()).toBe("<b>It stopped.");
    expect(v.q(".hold b")).toBeNull();
    v.press("Close");
    expect(log.slice(4)).toEqual(["Lease.pdf %PDF", "end"]);
  });

  it("says so in a sentence, with Save, where there is no such script, and asks for it again next time", async () => {
    const v = setup({ a: data("application/pdf", "%PDF") });
    let asked = 0;
    v.win.document.head.append = (s: any) => { asked++; setTimeout(() => s.onerror()); };
    v.view(file("a", "Lease.pdf", "application/pdf"));
    await settle();
    expect(v.text()).toBe("This file can't be shown here. Save it to open it in another app.");
    expect(v.q("a.save").hidden).toBe(false);
    v.view(file("a", "Lease.pdf", "application/pdf"));
    await settle();
    expect(asked).toBe(2);
  });

  it("opens a file by itself once it can be had, and stops asking when it is closed", async () => {
    vi.useFakeTimers();
    try {
      const files: Record<string, string | Error> = { a: new Error("You are offline.") };
      const v = setup(files);
      v.view(file("a", "a.png", "image/png"));
      await vi.advanceTimersByTimeAsync(4100);
      expect(v.text()).toContain("You are offline.");
      expect(v.asked).toHaveLength(2);
      files.a = data("image/png", "a");
      await vi.advanceTimersByTimeAsync(4100);
      expect(v.q("img").alt).toBe("a.png");
      files.a = new Error("Gone.");
      v.view(file("a", "a.png", "image/png"));
      await vi.advanceTimersByTimeAsync(10);
      v.press("Close");
      const asked = v.asked.length;
      await vi.advanceTimersByTimeAsync(20_000);
      expect(v.asked).toHaveLength(asked);
    } finally { vi.useRealTimers(); }
  });

  it("does not show a file that arrives after the person went on or closed it", async () => {
    let late: (s: string) => void = () => undefined;
    const v = setup({ a: new Promise<string>((r) => { late = r; }), b: data("text/plain", "second") });
    const [a, b] = [file("a", "a.txt", "text/plain"), file("b", "b.txt", "text/plain")];
    v.view(a, [a, b]);
    await settle(300);
    expect(v.text()).toBe("Getting the file…");
    v.key("ArrowRight");
    await settle();
    late(data("text/plain", "first"));
    await settle();
    expect(v.text()).toBe("second");
    v.press("Close");
    v.view(null);
    expect(v.open()).toBe(false);
  });
});
