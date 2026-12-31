import { zipFile } from "@mini/bring/zip";
import { afterEach, describe, expect, it, vi } from "vitest";
import { insuranceList } from "../src/insurance";
import { freshThings, listCsv, type ListTable, openList, readList } from "../src/listFile";
import { listZip, openListFile, pictureFrom, saysWhere } from "../src/listOpen";
import type { Thing } from "../src/thing";

const TODAY = "2026-12-24";
const open = (text: string): ListTable => { const t = openList(text); if ("help" in t) throw new Error(t.help); return t; };
const read = (text: string, currency = "EUR", dayFirst?: boolean) => { const t = open(text); return readList(t, t.guess, TODAY, currency, dayFirst); };
const given = (text: string, currency?: string) => read(text, currency).things.map((t) => t.given);
const thing = (id: string, name: string, more: Partial<Thing> = {}): Thing => ({ v: 1, id, name, photos: [], past: [], ...more });

const MINE: Thing[] = [
  thing("a", "Washing machine", { place: "Kitchen", maker: "Bosch", model: "WAN28281GB", serial: "FD 9901", bought: "2026-03-10", from: "Currys", price: 449_500, warranty: { months: 24 }, returns: { days: 30 }, notes: "Two\nlines, \"quoted\"", photos: ["p1", "p2"] }),
  thing("b", "=SUM(A1)", { serial: "-5", place: "+Shed", maker: "@x", model: "'=y" }),
  thing("c", "Drill; \"big\"", { loan: { to: "Ana", since: "2026-11-02", back: "2027-01-15" }, warranty: { on: "2027-06-30" }, photos: ["p3"] }),
  thing("d", "Drill; \"big\"", { gone: "2026-05-01", price: 1_000, returns: { on: "2026-01-02" }, photos: ["p4"] }),
];
const FIELDS = { a: { returnDays: 30, warrantyMonths: 24 } };

it("leaves a price empty when its column says it is in other money", () => {
  expect(read("Item,Price (USD)\nLamp,40\n")).toMatchObject({ things: [{ given: { name: "Lamp" } }], noPrice: 1 });
  expect(given("Item,Price (USD)\nLamp,40\n")).toEqual([{ name: "Lamp" }]);
  expect([given("Item,Price (EUR)\nLamp,40\n"), given("Item,Price (USD),Currency\nLamp,40,EUR\n"), given("Item,Purchase Price €\nLamp,40\n")]).toEqual(Array(3).fill([{ name: "Lamp", price: 40 }]));
});

describe("Belongings' own files", () => {
  it("the full list comes back whole, formulas and quotes included", () => {
    const out = read(listCsv(MINE, "EUR", (t) => t.photos.map((p) => `Photos/${p}.jpg`)));
    expect(out).toMatchObject({ left: [], noDay: 0, noPrice: 0, behind: [], unclear: null });
    expect(out.things.map((t) => [t.given, t.photos])).toEqual([
      [{ name: "Washing machine", place: "Kitchen", maker: "Bosch", model: "WAN28281GB", serial: "FD 9901", bought: "2026-03-10", from: "Currys", price: 449.5, ...FIELDS.a, notes: "Two\nlines, \"quoted\"" }, ["Photos/p1.jpg", "Photos/p2.jpg"]],
      [{ name: "=SUM(A1)", serial: "-5", place: "+Shed", maker: "@x", model: "'=y" }, []],
      [{ name: "Drill; \"big\"", lent: { to: "Ana", since: "2026-11-02", back: "2027-01-15" }, warrantyUntil: "2027-06-30" }, ["Photos/p3.jpg"]],
      [{ name: "Drill; \"big\"", gone: "2026-05-01", price: 1, returnUntil: "2026-01-02" }, ["Photos/p4.jpg"]],
    ]);
  });
  it("the insurance list comes back with what it holds", () => {
    expect(given(insuranceList(MINE, "EUR", TODAY).csv)).toEqual([
      { name: "=SUM(A1)", serial: "-5", place: "+Shed", maker: "@x", model: "'=y" },
      { name: "Washing machine", place: "Kitchen", maker: "Bosch", model: "WAN28281GB", serial: "FD 9901", bought: "2026-03-10", from: "Currys", price: 449.5, warrantyUntil: "2028-03-10" },
      { name: "Drill; \"big\"", warrantyUntil: "2027-06-30" },
    ]);
  });
  it("a price in another currency is left empty and counted", () => {
    expect(read(listCsv(MINE, "EUR", () => []), "INR")).toMatchObject({ noPrice: 2 });
    expect(given(listCsv(MINE, "EUR", () => []), "INR")[0]).not.toHaveProperty("price");
  });
});

describe("other lists", () => {
  it("Sortly: folders as places, a quantity, and what has no place here", () => {
    const out = read("Entry Name,Sortly ID (SID),Primary Folder,Quantity,Price,Notes,Tags,Barcode/QR1-Data\nCordless drill,S0AB12,Garage,2,\"$1,129.00\",Blue case,tools,0123\n,S1,Garage,1,,,,\n", "USD");
    expect(out.things[0]?.given).toEqual({ name: "Cordless drill", place: "Garage", price: 1129, notes: "Blue case\nHow many: 2" });
    expect(out.left).toEqual([{ line: 3, text: "S1, Garage, 1", why: "It has no name" }]);
    expect(out.behind).toEqual(["Sortly ID (SID)", "Tags", "Barcode/QR1-Data"]);
  });
  it("a home inventory spreadsheet: a title on top, its own names, American days", () => {
    const text = "Home Inventory\nInsured by,ACME\nRoom,Item,Description,Make,Model #,Serial #,Date purchased,Where purchased,Purchase price (USD),Warranty expires\nDen,TV,55 inch,LG,OLED55,123-X,12/25/2025,Best Buy,\"1,299.99\",12/25/2027\n";
    expect(given(text, "USD")).toEqual([{ name: "TV", place: "Den", maker: "LG", model: "OLED55", serial: "123-X", bought: "2025-12-25", from: "Best Buy", price: 1299.99, warrantyUntil: "2027-12-25", notes: "55 inch" }]);
  });
  it("Encircle: a description is the name when nothing else is", () => {
    expect(given("Room;Description;Quantity;Brand;Replacement Cost\nKitchen;Mixer;1;Kenwood;199,90\n")).toEqual([{ name: "Mixer", place: "Kitchen", maker: "Kenwood", price: 199.9 }]);
  });
  it("asks about a day that reads two ways, and follows the answer", () => {
    const text = "Name,Bought\nLamp,03/04/2026\n";
    expect(read(text)).toMatchObject({ dayFirst: true, unclear: { text: "03/04/2026", day: "2026-04-03" } });
    expect(read(text, "EUR", false).things[0]?.given.bought).toBe("2026-03-04");
    expect(read(text, "USD").things[0]?.given.bought).toBe("2026-03-04");
  });
  it("lets the person say which column is which", () => {
    const t = open("Ding,Ort\nLampe,Flur\n");
    expect(t.guess).toEqual({});
    expect(readList(t, { name: 0, place: 1 }, TODAY, "EUR").things[0]?.given).toEqual({ name: "Lampe", place: "Flur" });
  });
});

describe("files that mean harm, or nothing", () => {
  it("says what is wrong with a file that is no list", () => {
    for (const t of ["", "hello\nthere\n", `name,place\n${"a,b\n".repeat(5001)}`]) expect(openList(t)).toHaveProperty("help");
  });
  it("holds each field to what a thing can hold", () => {
    const long = "é".repeat(200), [g] = given(`name,place,serial,notes,bought,price,warranty\n${long},${long},${long},${"n".repeat(3000)},2030-01-01,-5,2 years\n`);
    expect([g?.name.length, g?.place?.length, g?.serial?.length, g?.notes?.length]).toEqual([80, 40, 80, 2000]);
    expect(g).not.toHaveProperty("bought");
    expect(read("name,bought,price,warranty\nx,2030-01-01,12 pesos,2 years\ny,2026-05-05,1e99,2020-01-01\n")).toMatchObject({ noDay: 3, noPrice: 2 });
  });
  it("words stay words", () => {
    expect(given("name,place,notes\n__proto__,constructor,<script>alert(1)</script>\n=1+1,javascript:alert(1),../x\n")).toEqual([{ name: "__proto__", place: "constructor", notes: "<script>alert(1)</script>" }, { name: "=1+1", place: "javascript:alert(1)", notes: "../x" }]);
  });
});

it("two alike in the file need two in the list; a thing that moved is still the same", () => {
  const chair = { name: "Chair", place: "Hall" }, rows = [{ name: "chair", place: "Attic" }];
  expect(freshThings([chair, chair, { name: "Chair", maker: "Ikea" }], (g) => g, rows)).toEqual([false, true, true]);
});

describe("the ZIP with photos", () => {
  afterEach(() => { vi.restoreAllMocks(); vi.unstubAllGlobals(); });
  const jpeg = (n: number, more: number[] = []): Uint8Array<ArrayBuffer> => new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0, 4, 1, 1, ...more, 0xff, 0xda, n, 1, 2, 3]);
  const url = (b: Uint8Array): string => `data:image/jpeg;base64,${btoa(String.fromCharCode(...b))}`;
  const urls = async (t: Thing) => t.photos.map((p) => url(jpeg(Number(p.slice(1)))));
  /** The browser parts that draw: the small square is made, the photo itself is kept as it was. */
  function drawing(): void {
    vi.stubGlobal("createImageBitmap", async () => ({ width: 10, height: 10, close() {} }));
    vi.stubGlobal("document", { createElement: () => ({ getContext: () => ({ fillRect() {}, drawImage() {} }), toDataURL: () => "data:image/jpeg;base64,/9j/drawn" }) });
  }
  it("goes out with a file for each photo and comes back with the same bytes", async () => {
    drawing();
    const { bytes, next, photos } = await listZip(MINE, 0, "EUR", urls);
    expect([next, photos]).toEqual([4, 4]);
    const back = await openListFile({ path: "b.zip", file: new File([bytes], "b.zip") }), t = open(back.text), out = readList(t, t.guess, TODAY, "EUR");
    expect(out.things.map((x) => x.photos)).toEqual([["Photos/Washing machine.jpg", "Photos/Washing machine 2.jpg"], [], ["Photos/Drill, big.jpg"], ["Photos/Drill, big 2.jpg"]]);
    const entry = back.photos.get("Photos/Drill, big 2.jpg");
    if (!entry) throw new Error("no photo");
    expect(await pictureFrom(entry)).toEqual({ photo: url(jpeg(4)), thumb: "data:image/jpeg;base64,/9j/drawn" });
  });
  it("many photos go into more than one file, each with its own list", async () => {
    const first = await listZip(MINE, 0, "EUR", urls, 10), second = await listZip(MINE, first.next, "EUR", urls, 1000);
    expect([first.next, second.next]).toEqual([1, 4]);
    const back = await openListFile({ path: "b.zip", file: new File([second.bytes], "b.zip") });
    expect(given(back.text).map((g) => g.name)).toEqual(MINE.slice(1).map((t) => t.name));
    expect(back.photos.size).toBe(2);
  });
  it("draws a photo again when it says where it was taken", async () => {
    drawing();
    const exif = [0xff, 0xe1, 0, 12, 0x45, 0x78, 0x69, 0x66, 0, 0, 0x88, 0x25, 0, 0];
    expect([saysWhere(jpeg(1)), saysWhere(jpeg(1, exif)), saysWhere(new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0, 0, 0, 0]))]).toEqual([false, true, true]);
    const z = await openListFile({ path: "b.zip", file: new File([zipFile([["x/list.csv", "name,photos\nA,a.jpg"], ["x/a.jpg", jpeg(1, exif)], ["../b.jpg", "x"]])], "b.zip") }), entry = z.photos.get("a.jpg");
    if (!entry) throw new Error("no photo");
    expect((await pictureFrom(entry)).photo).toBe("data:image/jpeg;base64,/9j/drawn");
    expect(z.photos.size).toBe(1);
  });
  it("reads the table in an Excel file, and refuses a ZIP without a list, and one that is damaged", async () => {
    const file = (name: string, b: Uint8Array<ArrayBuffer>) => openListFile({ path: name, file: new File([b], name) });
    const book = zipFile([["xl/workbook.xml", '<w xmlns:r="r"><sheet name="A" r:id="a"/></w>'], ["xl/_rels/workbook.xml.rels", '<R><Relationship Id="a" Target="s.xml"/></R>'], ["xl/s.xml", '<s><row><c t="str"><v>Name</v></c><c t="str"><v>Price</v></c></row><row><c t="str"><v>Lamp</v></c><c><v>20</v></c></row></s>']]);
    expect((await file("a.xlsx", book)).text).toBe("Name,Price\r\nLamp,20\r\n");
    await expect(file("a.xlsx", zipFile([["xl/workbook.xml", ""]]))).rejects.toThrow("damaged");
    await expect(file("a.zip", zipFile([["a.jpg", "x"]]))).rejects.toThrow("no list in this ZIP");
    await expect(file("a.zip", new Uint8Array([0x50, 0x4b, 3, 4, 0]))).rejects.toThrow("damaged");
  });
});

describe("how long a warranty is, and what several cost", () => {
  const read = (csv: string, currency = "USD") => { const t = openList(csv); if ("help" in t) throw new Error(t.help); return readList(t, t.guess, "2026-12-31", currency); };
  it("counts a length of time from the day it was bought", () => {
    const r = read("Item,Bought,Warranty\nTV,2025-12-31,2 years\nLamp,2025-12-31,18 months\nFan,2025-12-31,1 yr\nMixer,2025-12-31,2027-06-30\nClock,2025-12-31,1.5 years\n");
    expect(r.things.map((t) => t.given.warrantyMonths ?? t.given.warrantyUntil)).toEqual([24, 18, 12, "2027-06-30", 18]); expect(r.noDay).toBe(0);
    expect(read("Item,Bought,Warranty (years)\nTV,2025-12-31,3\n").things[0]?.given.warrantyMonths).toBe(36);
  });
  it("says what it could not use: no day to count from, or a number of nothing", () => {
    const r = read("Item,Bought,Warranty\nTV,,2 years\nLamp,2025-12-31,24\nFan,2025-12-31,lifetime\nMixer,2025-12-31,99 years\n");
    expect(r.things.every((t) => !t.given.warrantyMonths && !t.given.warrantyUntil)).toBe(true); expect(r.noDay).toBe(4);
  });
  it("adds up a price for each one, and leaves any other price as it is", () => {
    expect(read("Item,Qty,Unit price\nChair,4,12.35\nTable,1,200\n").things.map((t) => [t.given.price, t.given.notes])).toEqual([[49.4, "How many: 4"], [200, undefined]]);
    expect(read("Item,Qty,Price\nChair,4,50\n").things[0]?.given).toMatchObject({ price: 50, notes: "How many: 4" });
    expect(read("Item,Qty,Unit cost\nChair,3,¥5000\n", "JPY").things[0]?.given.price).toBe(15000);
  });
});
