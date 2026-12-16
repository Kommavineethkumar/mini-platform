// @vitest-environment happy-dom
// The Properties sheet, rendered for real: six rows up top and the rest under More details, what an absent or still-loading
// value shows, and every value as text.
import { afterEach, describe, expect, it, vi } from "vitest";
import { render } from "preact";
import { act } from "preact/test-utils";
import { Properties, type PropertiesProps } from "../src/Properties";
import { docProperties, type DocProperties } from "../src/view/docinfo";

const host = document.createElement("div");
document.body.append(host);
afterEach(() => render(null, host));

const MAIN = ["File name", "Title", "Author", "Pages", "Page size (page 3)", "File size"];
const MORE = ["Subject", "Keywords", "Created", "Modified", "Creator", "Producer", "PDF version"];
const LABELS = [...MAIN, ...MORE];
const NONE: DocProperties = { title: "", author: "", subject: "", keywords: "", creator: "", producer: "", created: null, modified: null, pdfVersion: "" };
const created = new Date("2024-02-29T10:30:00+05:30");
const FULL: DocProperties = { title: "On Reading", author: "Ann Lee", subject: "Books", keywords: "pdf", creator: "Writer", producer: "pdfTeX", created, modified: null, pdfVersion: "1.7" };
const base: PropertiesProps = { name: "book.pdf", size: 1536, pages: 12, page: 3, properties: FULL, pageSize: { w: 595.28, h: 841.89 }, loaded: true, onClose: () => {} };

const show = async (over: Partial<PropertiesProps> = {}) => { await act(async () => { render(<Properties {...base} {...over} />, host); }); };
const dl = () => host.querySelector("dl")!;
const labels = () => [...host.querySelectorAll("dl dt")].map((e) => e.textContent);
/** The labels of one list: the main block (index 0) or the one under More details (index 1). */
const listed = (i: number) => [...host.querySelectorAll("dl")[i].querySelectorAll("dt")].map((e) => e.textContent);
const details = () => {
  const el = host.querySelector("details");
  if (!el) throw new Error("The More details fold is missing");
  return el;
};
const value = (label: string) => {
  const dt = [...host.querySelectorAll("dl dt")].find((e) => e.textContent === label);
  return dt?.nextElementSibling?.textContent ?? null;
};

describe("Properties sheet", () => {
  it("is a dialog named Properties with the file name under its title", async () => {
    await show();
    const dialog = host.querySelector('[role="dialog"]')!;
    expect(dialog.getAttribute("aria-label")).toBe("Properties");
    expect(dialog.textContent).toContain("book.pdf");
  });

  it("has every row, labelled, in order", async () => {
    await show();
    expect(labels()).toEqual(LABELS);
    expect(value("File name")).toBe("book.pdf");
    expect(value("Title")).toBe("On Reading");
    expect(value("Pages")).toBe("12");
    expect(value("PDF version")).toBe("1.7");
  });

  it("shows six rows up top and folds the rest under a closed More details", async () => {
    await show();
    expect(listed(0)).toEqual(MAIN);
    expect(listed(1)).toEqual(MORE);
    expect(details().open).toBe(false);
    expect(details().querySelector("summary")?.textContent).toBe("More details");
    await act(async () => { details().querySelector("summary")?.click(); });
    expect(details().open).toBe(true);
  });

  it("moves an empty Title or Author under More details, shown as —", async () => {
    await show({ properties: { ...FULL, title: "" } });
    expect(listed(0)).toEqual(MAIN.filter((l) => l !== "Title"));
    expect(listed(1)).toEqual(["Title", ...MORE]);
    expect(value("Title")).toBe("—");
    await show({ properties: NONE });
    expect(listed(0)).toEqual(["File name", "Pages", "Page size (page 3)", "File size"]);
    expect(listed(1).slice(0, 2)).toEqual(["Title", "Author"]);
  });

  it("shows — for an absent value", async () => {
    await show({ properties: NONE, size: null, pageSize: null });
    for (const l of ["File size", "Title", "Author", "Subject", "Keywords", "Creator", "Producer", "Created", "Modified", "PDF version", "Page size (page 3)"]) expect(value(l), l).toBe("—");
    expect(dl().getAttribute("aria-busy")).not.toBe("true");
  });

  it("shows … and is busy while the properties and page size are read; file name, size and pages show at once", async () => {
    await show({ properties: null, pageSize: null, loaded: false });
    expect([...host.querySelectorAll("dl")].map((l) => l.getAttribute("aria-busy"))).toEqual(["true", "true"]);
    expect(listed(0)).toEqual(MAIN);
    for (const l of ["Title", "Author", "Created", "PDF version", "Page size (page 3)"]) expect(value(l), l).toBe("…");
    expect(value("File name")).toBe("book.pdf");
    expect(value("File size")).toBe(`1.5 KB (${(1536).toLocaleString()} bytes)`);
    expect(value("Pages")).toBe("12");
  });

  it("gives the file size with the exact count, and only the short form below 1024 bytes", async () => {
    await show();
    expect(value("File size")).toBe(`1.5 KB (${(1536).toLocaleString()} bytes)`);
    await show({ size: 900 });
    expect(value("File size")).toBe("900 bytes");
  });

  it("writes a date as a <time> carrying the ISO value", async () => {
    await show();
    const time = host.querySelector("dl time")!;
    expect(time.getAttribute("datetime")).toBe("2024-02-29T05:00:00.000Z");
    expect(time.textContent).toBe(created.toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" }));
    expect(value("Modified")).toBe("—");
  });

  it("does not invent a date or time for partial PDF metadata", async () => {
    await show({ properties: docProperties({ CreationDate: "D:2024", ModDate: "D:20240301" }) });
    expect(value("Created")).toBe("2024");
    expect(value("Modified")).toBe(new Date("2024-03-01").toLocaleDateString(undefined, { dateStyle: "medium", timeZone: "UTC" }));
    expect([...host.querySelectorAll("dl time")].map((el) => el.getAttribute("datetime"))).toEqual(["2024-03-01"]);
    await show({ properties: docProperties({ CreationDate: "D:202403+14'00'" }) });
    expect(value("Created")).toBe(new Date("2024-03-01").toLocaleDateString(undefined, { month: "short", year: "numeric", timeZone: "UTC" }));
    expect(host.querySelector("dl time")?.getAttribute("datetime")).toBe("2024-03");
  });

  it("gives the page size in millimetres with its paper name and orientation, or the orientation alone", async () => {
    await show();
    expect(value("Page size (page 3)")).toBe("210 × 297 mm (A4, portrait)");
    await show({ pageSize: { w: 500, h: 500 }, page: 7 });
    expect(value("Page size (page 7)")).toBe("176 × 176 mm (square)");
  });

  it("shows a value containing markup as text", async () => {
    await show({ properties: { ...FULL, title: "<b>bold</b> claim" } });
    expect(value("Title")).toBe("<b>bold</b> claim");
    expect(host.querySelector("dl b")).toBeNull();
  });

  it("closes from its close button", async () => {
    const onClose = vi.fn();
    await show({ onClose });
    await act(async () => { (host.querySelector('button[aria-label="Close"]') as HTMLButtonElement).click(); });
    expect(onClose).toHaveBeenCalledTimes(1);
  });
});
