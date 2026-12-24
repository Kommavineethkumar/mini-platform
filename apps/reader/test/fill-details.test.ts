// Fill in and sign (Labs): what may be kept from a form, and what a signature is made of.
import { describe, expect, it } from "vitest";
import { added, asksToday, detailFor, learnt, looksRight, offers, readDetails, type Detail } from "../src/fill/details";
import { drawn, inkOf, outline, readLook, type Dot, type Path } from "../src/fill/look";
import { linesOf, sizeThatFits } from "../src/fill/text";
import { canWrite, isPlain, widthOf } from "../src/fill/helvetica";
import { cleanText } from "../src/fill/text";

const d = (kind: Detail["kind"], value: string, at = 1): Detail => ({ kind, value, at });

describe("which boxes ask for a person's own details", () => {
  it("knows them by their words, or by the name the file gives", () => {
    const of = (l: string, n?: string) => detailFor(l, n);
    expect([of("Full name"), of("First name(s)"), of("Surname"), of("E-mail address"), of("Mobile phone"), of("Current address"), of("Postcode"), of("ZIP code"), of("Town or city"), of("Parent or guardian's name"), of("Tenant’s name"), of("", "applicant_firstName"), of("", "topmost.Email[0]"), of("PIN code"), of("Company name"), of("Country"), of("County")])
      .toEqual(["name", "firstName", "lastName", "email", "phone", "address", "postcode", "postcode", "city", "name", "name", "firstName", "email", "postcode", "company", "country", "region"]);
  });
  it("never touches money, papers, health, beliefs, birthdays or secrets, however they are put", () => {
    for (const l of ["Card number", "Name on card", "IBAN", "Bank name", "Sort code", "Account holder name", "Passport number", "National Insurance number", "SSN", "Driving licence no.", "Aadhaar number", "PAN", "Tax ID", "Date of birth", "Allergies", "GP name and address", "Medical conditions", "Religion", "Nationality", "Password", "PIN", "ID number", "Insurance company"]) expect([l, detailFor(l)]).toEqual([l, null]);
    expect(detailFor("", "customer.cardNumber")).toBeNull();
    expect(detailFor("Number", "bank_account_name")).toBeNull();
  });
  it("does not offer yours for somebody else's", () => {
    for (const l of ["Child's name", "Landlord's address", "Witness name", "Emergency contact phone", "Employer's name", "Previous address", "Address of the property you are applying for", "School name", "Username", "Project name", "File name", "Next of kin"]) expect([l, detailFor(l)]).toEqual([l, null]);
  });
  it("knows a box for today from a box for another day", () => {
    expect(["Date", "Today's date", "Dated", "Date signed", "Date of birth", "Start date", "Date from", "Date moved in"].map(asksToday)).toEqual([true, true, true, true, false, false, false, false]);
  });
});

describe("what is kept", () => {
  it("only what is new, and only what looks like what it is", () => {
    const got = learnt([{ label: "Full name", value: " Zoë Łukasz " }, { label: "Email", value: "not an address" }, { label: "Phone", value: "4111 1111 1111 1111 9" }, { label: "Card number", value: "4111111111111111" }, { label: "Postcode", value: "BS1 4DJ" }, { label: "City", value: "123456789012" }], [d("postcode", "BS1 4DJ")], 5);
    expect(got).toEqual([d("name", "Zoë Łukasz", 5)]);
    expect(looksRight("address", "Account 1234567890")).toBe(false);
  });
  it("keeps the three newest of a kind, reads storage defensively, and joins the parts of a name", () => {
    const four = [1, 2, 3, 4].reduce<Detail[]>((k, i) => added(k, [d("email", `a${i}@b.org`, i)]), []);
    expect(four.map((x) => x.value)).toEqual(["a4@b.org", "a3@b.org", "a2@b.org"]);
    expect(added([d("name", "Zoë", 1)], [d("name", "Zoë", 9)])).toEqual([d("name", "Zoë", 9)]);
    expect(readDetails([d("name", "Zoë Łukasz"), { kind: "card", value: "4111" }, { kind: "email", value: 3 }, null])).toEqual([d("name", "Zoë Łukasz")]);
    expect(readDetails("x")).toEqual([]);
    expect(offers("name", [d("firstName", "Zoë"), d("lastName", "Łukasz")])).toEqual(["Zoë Łukasz"]);
    expect(offers("lastName", [d("name", "Zoë Łukasz")])).toEqual(["Łukasz"]);
  });
});

/** Which way round a closed shape runs, by its points. */
const turn = (p: Path): number => { const pts = p.flatMap((c) => (c[0] === "Z" ? [] : [[c.at(-2), c.at(-1)] as [number, number]])); return Math.sign(pts.reduce((n, [x, y], i) => { const [u, v] = pts[(i + 1) % pts.length] as [number, number]; return n + x * v - u * y; }, 0)); };
describe("a drawn signature", () => {
  const go = (n: number, at: (i: number) => [number, number], ms = 8): Dot[] => Array.from({ length: n }, (_, i) => ({ x: at(i)[0], y: at(i)[1], t: i * ms }));
  const parts = (p: Path): Path[] => p.reduce<Path[]>((all, c) => { if (c[0] === "M") all.push([]); all.at(-1)?.push(c); return all; }, []);
  it("is thinner where the pen is fast", () => {
    const wide = (ms: number) => { const p = drawn([go(60, (i) => [i * 5, 0], ms)]); return p?.h ?? 0; };
    expect(wide(30)).toBeGreaterThan(wide(3) * 1.3);
  });
  it("has every piece of ink run the same way round, so ink over ink leaves no hole", () => {
    const zigzag = go(80, (i) => [i * 2, (i % 20 < 10 ? i % 10 : 10 - (i % 10)) * 6]);
    const turns = parts(outline(zigzag)).map(turn);
    expect(turns.length).toBeGreaterThan(8);
    expect(new Set(turns)).toEqual(new Set([-1]));
  });
  it("a press is a dot, nothing is nothing, and bad numbers are left out", () => {
    expect(drawn([[{ x: 5, y: 5, t: 0 }]])?.how).toBe("drawn");
    expect(drawn([])).toBeNull();
    expect(drawn([[{ x: Number.NaN, y: 5, t: 0 }]])).toBeNull();
    const l = drawn([go(40, (i) => [100 + i * 3, 50 + 20 * Math.sin(i / 4)])]);
    expect(l && Math.min(...(l as { path: Path }).path.flatMap((c) => (c.slice(1) as number[]).filter((_, i) => i % 2 === 0)))).toBe(0);
  });
  it("is read back from storage only when it is one", () => {
    const l = drawn([go(30, (i) => [i * 3, i])]);
    expect(readLook(JSON.parse(JSON.stringify(l)))).toEqual(l);
    for (const bad of [null, {}, { how: "drawn", w: 1, h: 1, path: [["X", 1, 2]] }, { how: "drawn", w: 1, h: 1, path: [["M", "a", 2]] }, { how: "picture", w: 1, h: 1, png: "<svg onload=1>" }, { how: "typed", w: -1, h: 1, png: "AAAA" }]) expect(readLook(bad)).toBeNull();
  });
});

describe("a signature on paper", () => {
  const photo = (ink: (x: number, y: number) => boolean) => { const width = 240, height = 120, data = new Uint8ClampedArray(width * height * 4); for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) { const paper = 235 - x * 0.45 - y * 0.2 + ((x * 7 + y * 13) % 5), v = ink(x, y) ? paper * 0.28 : paper; data.set([v, v, v * 0.95, 255], (y * width + x) * 4); } return { width, height, data }; };
  it("loses paper that is darker on one side, and keeps the ink, cut close", () => {
    const got = inkOf(photo((x, y) => x > 60 && x < 180 && Math.abs(y - 60 - 20 * Math.sin(x / 12)) < 2.5));
    expect(got).toBeTruthy();
    if (!got) return;
    expect(Math.abs(got.width - 119)).toBeLessThan(5);
    expect(Math.abs(got.height - 45)).toBeLessThan(6);
    const dark = Array.from({ length: got.width * got.height }, (_, i) => got.data[i * 4 + 3] as number);
    expect(dark.filter((a) => a > 200).length).toBeGreaterThan(400);
    expect(dark.filter((a) => a === 0).length).toBeGreaterThan(dark.length * 0.6);
  });
  it("leaves out the photo's dark edge and dust, and says no to blank paper", () => {
    const got = inkOf(photo((x, y) => x < 8 || (x === 200 && y === 20) || (x > 100 && x < 160 && Math.abs(y - 60) < 3)));
    expect(got && [got.width, got.height]).toEqual([59, 5]);
    expect(inkOf(photo(() => false))).toBeNull();
    expect(inkOf({ width: 0, height: 0, data: new Uint8ClampedArray(0) })).toBeNull();
  });
});

describe("words", () => {
  it("knows which letters every reader has", () => {
    expect([canWrite("Zoë Łukasz"), canWrite("Žižek Ő ş İ"), canWrite("தமிழ்"), canWrite("₹500"), canWrite("日本")]).toEqual([true, true, false, false, false]);
    expect([isPlain("Zoë"), isPlain("Łukasz")]).toEqual([true, false]);
    expect(widthOf("Ł")).toBe(widthOf("L"));
  });
  it("breaks lines where they are full, a long word where it must, and stops at a bound", () => {
    expect(linesOf("one two three", 10, widthOf("one two") * 10)).toEqual(["one two", "three"]);
    expect(linesOf("abcdefghij", 10, widthOf("abcd") * 10).join("")).toBe("abcdefghij");
    expect(linesOf("a\n\nb", 10, 0)).toEqual(["a", "", "b"]);
    expect(linesOf("x ".repeat(5000), 10, 6).length).toBeLessThanOrEqual(200);
    expect(sizeThatFits("a long answer that has to shrink", { w: 90, h: 14 }, 11)).toBeLessThan(8);
    expect(cleanText("a\u0000b\r\nc\u202e")).toBe("ab\nc\u202e");
  });
});
