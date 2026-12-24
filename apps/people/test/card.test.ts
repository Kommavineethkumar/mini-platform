// A card as a code to scan: what is in it, read back the way a phone does it, and what can never be.
import { encodeQr, type QrCode } from "@mini/kit";
import { createRequire } from "node:module";
import { describe, expect, it } from "vitest";
import { CODE_BYTES, cardText, codeText, partsOf, pickCard, startWith, tooMuch } from "../src/core/card";
import { readVcard } from "../src/core/vcard";
import type { Contact } from "../src/types";
import { contact } from "./fake-ctx";

// An independent reader. The shell has it for its pairing code; People adds no package of its own for a test.
const jsQR = createRequire(new URL("../../../ui/shell/package.json", import.meta.url))("jsqr") as (px: Uint8ClampedArray, w: number, h: number) => { data: string } | null;
function scan(code: QrCode): string | undefined {
  const quiet = 4, scale = 4, side = (code.size + 2 * quiet) * scale;
  const px = new Uint8ClampedArray(side * side * 4).fill(255);
  for (let y = 0; y < side; y++) for (let x = 0; x < side; x++) {
    if (code.modules[Math.floor(y / scale) - quiet]?.[Math.floor(x / scale) - quiet]) px.fill(0, (y * side + x) * 4, (y * side + x) * 4 + 3);
  }
  return jsQR(px, side, side)?.data;
}

const SECRETS = ["Owes me a call", "family", "Ashu", "2027-01-05", "Wedding", "import.vcf", "c_0000000000000001"];
const asha = (more: Partial<Contact> = {}): Contact => contact("c_0000000000000001", "Asha Rao", {
  nickname: "Ashu", role: "Editor", company: "Northlight", about: "Owes me a call", tags: ["family"], starred: true,
  phones: [{ value: "+91 98400 12345", label: "mobile" }, { value: "+91 44 4000 1234", label: "Studio" }], emails: [{ value: "asha@example.com", label: "work" }],
  links: [{ value: "https://asha.example" }], addresses: [{ value: "4 Lake Road\nChennai", label: "home" }],
  birthday: { month: 5, day: 4, year: 1990 }, dates: [{ label: "Wedding", month: 2, day: 9 }], keepUp: { by: "2027-01-05" }, from: { kind: "file", name: "import.vcf" }, ...more,
});
const every = (c: Contact) => new Set(partsOf(c).map((p) => p.key));
const back = (text: string) => { const r = readVcard(text, "scan"); expect([r.drafts.length, r.left, r.shortened]).toEqual([1, {}, 0]); return r.drafts[0]; };

describe("what goes in", () => {
  it("offers these details and no others, and starts without the address and the birthday", () => {
    expect(partsOf(asha()).map((p) => [p.label, p.value])).toEqual([
      ["Phone, mobile", "+91 98400 12345"], ["Phone, Studio", "+91 44 4000 1234"], ["Email, work", "asha@example.com"], ["Company", "Editor, Northlight"],
      ["Address, home", "4 Lake Road, Chennai"], ["Link", "https://asha.example"], ["Birthday", "4 May 1990"],
    ]);
    const on = startWith(asha());
    expect(on.map((k) => k.split(":")[0]).sort()).toEqual(["email", "link", "phone", "phone", "work"]);
    expect(on.length).toBe(partsOf(asha()).length - 2);
  });

  it("reads back from the drawn code as exactly what is ticked", () => {
    const c = asha();
    const text = codeText(c, new Set(startWith(c)));
    expect(scan(encodeQr(text))).toBe(text);
    const read = back(text);
    expect(read).toMatchObject({ name: "Asha Rao", company: "Northlight", role: "Editor", phones: [{ value: "+91 98400 12345", label: "mobile" }, { value: "+91 44 4000 1234" }], emails: [{ value: "asha@example.com", label: "work" }], links: [{ value: "https://asha.example" }], addresses: [] });
    expect(read?.birthday).toBeUndefined();
    const some = back(codeText(c, new Set(["birthday", "phone:+91 98400 12345"])));
    expect(some).toMatchObject({ birthday: { month: 5, day: 4, year: 1990 }, phones: [{ value: "+91 98400 12345" }], emails: [], links: [] });
    expect(some?.company).toBeUndefined();
    expect(back(codeText(c, new Set())) ).toMatchObject({ name: "Asha Rao", phones: [], emails: [] });
  });

  it("never holds private things, whatever is asked for", () => {
    const on = new Set([...every(asha()), "about", "tags", "keepUp", "nickname", "dates", "about:Owes me a call"]);
    for (const text of [codeText(asha(), on), cardText(asha(), on), JSON.stringify({ ...pickCard(asha(), on), id: "" })]) {
      for (const s of SECRETS) expect(text).not.toContain(s);
      expect(text).not.toMatch(/PRODID|REV|UID|PHOTO|NOTE|CATEGORIES|NICKNAME/);
    }
  });

  it.each(["தமிழ்ச்செல்வி இராமசாமி", "山田 太郎", "Rao; Asha, \"Dr\" \\ PhD", "Zoë 🙂"])("keeps the name %s", (name) => {
    const c = contact("c_0000000000000002", name, { company: "Kite; Sons, Ltd", phones: [{ value: "+81 90 1234 5678" }] });
    const text = codeText(c, every(c));
    expect(scan(encodeQr(text))).toBe(text);
    expect(back(text)).toMatchObject({ name, company: "Kite; Sons, Ltd", phones: [{ value: "+81 90 1234 5678" }] });
  });

  it("is lines to paste, with only what is ticked", () => {
    expect(cardText(asha(), new Set(["work", "email:asha@example.com", "address:4 Lake Road\nChennai"]))).toBe("Asha Rao\nEditor, Northlight\nEmail, work: asha@example.com\nAddress, home: 4 Lake Road, Chennai");
  });
});

describe("how much one code holds", () => {
  it("is what the kit's code holds", () => {
    expect(encodeQr("x".repeat(CODE_BYTES)).version).toBe(10);
    expect(() => encodeQr("x".repeat(CODE_BYTES + 1))).toThrow();
  });

  it("names what to leave out, and leaving that out is enough", () => {
    const c = asha({ addresses: [{ value: `${"Long Street ".repeat(8)}Chennai` }] });
    expect(tooMuch(c, every(c))).toBe("That is too much for one code. Leave out the address.");
    expect(tooMuch(c, new Set([...every(c)].filter((k) => !k.startsWith("address"))))).toBeNull();
    const two = asha({ addresses: [{ value: "Lake Road ".repeat(12) }], links: [{ value: `https://asha.example/${"a".repeat(120)}` }] });
    expect(tooMuch(two, every(two))).toBe("That is too much for one code. Leave out the address and the link.");
    const many = asha({ phones: Array.from({ length: 20 }, (_, i) => ({ value: `+91 98400 100${i + 10}` })) });
    expect(tooMuch(many, every(many))).toBe("That is too much for one code. Leave out some of it, the address first.");
    const long = contact("c_0000000000000003", "அ".repeat(200));
    expect(tooMuch(long, new Set())).toMatch(/^This name is too long for a code\./);
  });

  it("starts with something that fits, however much the card holds", () => {
    const many = asha({ phones: Array.from({ length: 20 }, (_, i) => ({ value: `+91 98400 100${i + 10}` })), emails: Array.from({ length: 20 }, (_, i) => ({ value: `asha${i}@example.com` })) });
    const on = new Set(startWith(many));
    expect(tooMuch(many, on)).toBeNull();
    expect([...on].slice(0, 3)).toEqual(["phone:+91 98400 10010", "email:asha0@example.com", "work"]);
    expect(() => encodeQr(codeText(many, on))).not.toThrow();
  });
});
