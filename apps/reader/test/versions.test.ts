// Which PDFs in a folder are other versions of the open one, by their names alone (labs/versions.ts).
import { expect, it } from "vitest";
import { fileLabel, stemOf, versionsBeside, VERSIONS_SHOWN } from "../src/labs/versions";

const file = (name: string, mtime = 0, kind = "file") => ({ name, kind, size: 1, mtime: mtime * 60_000 });

it("reads a name without its version", () => {
  expect(["Lease 2026.pdf", "lease_v3.pdf", "a/Lease (final) signed.pdf", "Lease-12-Mar-2027.PDF"].map(stemOf)).toEqual(["lease", "lease", "lease", "lease"]);
  expect(stemOf("Prüfbericht Rev B 2.pdf")).toBe("prüfbericht b".normalize("NFKD"));
  expect(stemOf("2026-03-01.pdf")).toBe("");
  expect(fileLabel("a/Lease 2026.PDF")).toBe("Lease 2026");
});

it("offers the other versions of the same folder, the newest first, and nothing else", () => {
  const entries = [file("Lease 2026.pdf", 1), file("Lease 2027.pdf", 5), file("Lease v2 draft.pdf", 3), file("Lease agreement notes.pdf", 9), file("Lease.docx", 9), file(".Lease 1.pdf", 9), file("Lease 2025.pdf", 9, "dir")];
  expect(versionsBeside("home/Lease 2027.pdf", entries)).toEqual(["home/Lease v2 draft.pdf", "home/Lease 2026.pdf"]);
  expect(versionsBeside("Lease 2027.pdf", entries)).toEqual(["Lease v2 draft.pdf", "Lease 2026.pdf"]);
  expect(versionsBeside("2026.pdf", [file("2027.pdf")])).toEqual([]);
  expect(versionsBeside("paper-1.pdf", Array.from({ length: 9 }, (_, i) => file(`paper-${i + 1}.pdf`, i)))).toHaveLength(VERSIONS_SHOWN);
});
