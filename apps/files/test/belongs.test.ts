import { expect, it } from "vitest";
import { awayPlan, firstName, type Known, placesFor, shapeOf, shelvesOf } from "../src/belongs/like";

const at = (mtime: number, ...paths: string[]): Known[] => paths.map((path) => ({ path, mtime, size: 1 }));
const BILLS = [...at(1, "Bills/2025/Northwind bill 2025-11.pdf", "Bills/2025/Northwind bill 2025-12.pdf"), ...at(2, "Bills/2026/Northwind bill 2026-10.pdf", "Bills/2026/Northwind bill 2026-11.pdf")];

it("knows files of one kind by the words that stay the same", () => {
  expect(shapeOf("Northwind Energy bill 2026-12.pdf")).toBe(shapeOf("Northwind Energy bill 2025-01 (2).pdf"));
  expect(shapeOf("Payslip Dec 2026.pdf")).toBe(shapeOf("payslip March 2025.PDF"));
  expect(shapeOf("Payslip Dec.pdf")).not.toBe(shapeOf("Payslip Dec.csv"));
  expect(firstName("bill (1).pdf")).toBe("bill.pdf");
});

it("goes by nothing in a name that a camera, a scanner or a browser gave", () => {
  for (const name of ["IMG_2147.JPG", "DSC00012.jpg", "scan0012.pdf", "document (2).pdf", "Screenshot 2026-11-03 at 09.14.22.png", "2026-12.pdf", "May 2026.pdf", "v2.pdf"]) expect(shapeOf(name), name).toBeUndefined();
  expect(shapeOf("請求書 2026-12.pdf")).toBe(shapeOf("請求書 2026-11.pdf"));
  expect(shapeOf("請求書 2026-12.pdf")).toBeDefined();
});

it("puts a file with its own year, and in no folder of another year", () => {
  const shelves = shelvesOf(BILLS);
  expect(shelves.places("Downloads/Northwind bill 2026-12.pdf").map((p) => p.folder)).toEqual(["Bills/2026"]);
  expect(shelves.places("Downloads/Northwind bill 2025-10.pdf").map((p) => p.folder)).toEqual(["Bills/2025"]);
  expect(shelves.places("Downloads/Northwind bill 20260104.pdf").map((p) => p.folder)).toEqual(["Bills/2026"]);
  expect(shelves.places("Downloads/Northwind bill 2027-01.pdf")).toEqual([]);
  // No year in the name: both fit, the one used last first.
  expect(shelves.places("Downloads/Northwind bill.pdf").map((p) => p.folder)).toEqual(["Bills/2026", "Bills/2025"]);
});

it("needs two alike, counts a copy once, and never sends a file to Downloads or to where it is", () => {
  const files = at(1, "One/Lease 1.pdf", "Copies/Lease 1.pdf", "Copies/Lease 1 (1).pdf", "Downloads/Lease 1.pdf", "Downloads/Lease 2.pdf", "Here/Lease 1.pdf", "Here/Lease 2.pdf", "Lease 1.pdf", "Lease 2.pdf");
  expect(shelvesOf(files).places("Here/Lease 1.pdf")).toEqual([]);
});

it("offers for several files only a folder that fits at least half of them", () => {
  const shelves = shelvesOf(BILLS);
  expect(placesFor(shelves, ["D/Northwind bill 2026-12.pdf", "D/menu.pdf"]).map((p) => p.folder)).toEqual(["Bills/2026"]);
  expect(placesFor(shelves, ["D/Northwind bill 2026-12.pdf", "D/menu.pdf", "D/map.png"])).toEqual([]);
});

it("ticks only what is sure, and says why the rest is not", () => {
  const known = [...BILLS, ...at(1, "Work/Payslip Oct.pdf", "Work/Payslip Nov.pdf", "Old/Payslip Jan.pdf", "Old/Payslip Feb.pdf", "D/Rent 1.pdf", "D/Rent 2.pdf", "D/Rent 3.pdf", "House/Rent 4.pdf", "House/Rent 5.pdf")];
  const loose = ["Northwind bill 2026-11.pdf", "Northwind bill 2026-11 (1).pdf", "Northwind bill 2026-12.pdf", "Payslip Dec.pdf", "Rent 1.pdf", "menu.pdf"].map((name) => ({ path: `D/${name}`, name, size: 1 }));
  const { groups, none } = awayPlan(loose, known);
  expect(none).toEqual(["menu.pdf"]);
  expect(Object.fromEntries(groups.flatMap((g) => g.files.map((f) => [f.name, f.note])))).toEqual({
    "Northwind bill 2026-11.pdf": "The name is there already", "Northwind bill 2026-11 (1).pdf": "Maybe a copy", "Northwind bill 2026-12.pdf": undefined,
    "Payslip Dec.pdf": "Could also go in Work", "Rent 1.pdf": "More like it are here",
  });
});
