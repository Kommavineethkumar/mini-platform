// Contact cards (.vcf): what is read from 2.1, 3.0 and 4.0, what is written, and what is left out and said.
import { describe, expect, it } from "vitest";
import { base64, bytesOf, jpeg, photo, svg } from "./pictures";
import { cutTo, readDay, readVcard, writeVcard } from "../src/core/vcard";
import { LIMITS, type Contact, type Draft } from "../src/types";

const card = (...lines: string[]) => ["BEGIN:VCARD", ...lines, "END:VCARD", ""].join("\r\n");
const read = (text: string) => readVcard(text, "contacts.vcf");
const one = (...lines: string[]): Draft => {
  const out = read(card(...lines));
  expect(out.problem).toBeUndefined();
  expect(out.drafts).toHaveLength(1);
  return out.drafts[0];
};
const bytes = (s: string) => new TextEncoder().encode(s).length;
const contact = (o: Partial<Contact> = {}): Contact => ({
  id: "c_0000000000000000", name: "Asha Rao", emails: [], phones: [], links: [], addresses: [], tags: [], dates: [], createdAt: 1, updatedAt: 1, ...o,
});
/** What a file can carry of a contact: all but the id, the times and Mini's own notes to the person. */
const carried = ({ id: _i, createdAt: _c, updatedAt: _u, starred: _s, ...draft }: Contact): Draft => ({ ...draft, from: { kind: "file", name: "contacts.vcf" } });

describe("reading a card from Apple Contacts (3.0)", () => {
  const out = read(card(
    "VERSION:3.0", "PRODID:-//Apple Inc.//macOS 14.0//EN", "N:Rao;Asha;Meera;Dr.;", "FN:Dr. Asha Meera Rao", "NICKNAME:Ash", "ORG:Example Ltd;Design;", "TITLE:Engineer",
    "EMAIL;type=INTERNET;type=WORK;type=pref:asha@example.com", "item1.EMAIL;type=INTERNET:asha.books@example.com", "item1.X-ABLabel:Book club",
    "TEL;type=CELL;type=VOICE;type=pref:+1 555 0100", "TEL;type=IPHONE;type=CELL;type=VOICE:555-0101", "TEL;type=WORK;type=FAX:555-0102", "TEL;type=MAIN:555-0103",
    "item2.ADR;type=HOME;type=pref:;;12 Lake Road\\nFlat 4;Springfield;IL;62701;United States", "item2.X-ABADR:us",
    "item3.URL;type=pref:https\\://asha.example.com/a\\,b", "item3.X-ABLabel:_$!<HomePage>!$_",
    "X-SOCIALPROFILE;type=twitter;x-user=asha:https://social.example.com/asha", "X-SOCIALPROFILE;type=flickr;x-user=ashapics:x-apple:ashapics",
    "IMPP;X-SERVICE-TYPE=Skype;type=HOME:skype:asha.example",
    "BDAY;X-APPLE-OMIT-YEAR=1604:1604-05-04", "item4.X-ABDATE;type=pref:2010-06-12", "item4.X-ABLabel:_$!<Anniversary>!$_", "item5.X-ABDATE;X-APPLE-OMIT-YEAR=1604:1604-02-29", "item5.X-ABLabel:Moved to Goa",
    "NOTE:Met at the fair.\\nLikes tea\\, not coffee\\; ask about C:\\\\maps", "CATEGORIES:Friends,Book\\, tea,myContacts",
    "PHOTO;ENCODING=b;TYPE=JPEG:/9j/4AAQSkZJRgABAQ", " AAAQABAAD/2wBDAAEBAQ", " EB",
  ));
  const [{ picture, ...asha }] = out.drafts;
  it("keeps every part People has a place for", () => {
    expect([asha]).toEqual([{
      name: "Dr. Asha Meera Rao", nickname: "Ash", company: "Example Ltd", role: "Engineer",
      emails: [{ value: "asha@example.com", label: "work" }, { value: "asha.books@example.com", label: "Book club" }],
      phones: [{ value: "+1 555 0100", label: "mobile" }, { value: "555-0101", label: "mobile" }, { value: "555-0102", label: "fax" }, { value: "555-0103", label: "other" }],
      addresses: [{ value: "12 Lake Road, Flat 4, Springfield, IL 62701, United States", label: "home" }],
      links: [
        { value: "https://asha.example.com/a,b", label: "home page" }, { value: "https://social.example.com/asha", label: "twitter" },
        { value: "ashapics", label: "flickr" }, { value: "skype:asha.example", label: "Skype" },
      ],
      birthday: { month: 5, day: 4 }, dates: [{ month: 6, day: 12, year: 2010, label: "Anniversary" }, { month: 2, day: 29, label: "Moved to Goa" }],
      about: "Met at the fair.\nLikes tea, not coffee; ask about C:\\maps", tags: ["Friends", "Book, tea"],
      from: { kind: "file", name: "contacts.vcf" },
    }]);
  });
  it("says what it left out, and has the photo for whoever asks for it", () => {
    expect(out.left).toEqual({ department: 1 });
    expect(picture?.()).toEqual(bytesOf("data:image/jpeg;base64,/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDAAEBAQEB"));
    expect([out.empty, out.shortened]).toEqual([0, 0]);
  });
});

describe("reading 2.1", () => {
  it("decodes quoted-printable with soft breaks, in the character set the file names", () => {
    const d = one(
      "VERSION:2.1", "N;CHARSET=UTF-8;ENCODING=QUOTED-PRINTABLE:=E0=AE=85=E0=AE=AE;=E0=AE=\r\n=86=E0=AE=B7=E0=AE=BE;;;",
      "ORG;ENCODING=QUOTED-PRINTABLE;CHARSET=ISO-8859-1:Caf=E9 Example", "TEL;CELL;VOICE:555-0100", "TEL;WORK;PREF:555-0101", "EMAIL;INTERNET;HOME:am@example.com",
      "ADR;HOME;ENCODING=QUOTED-PRINTABLE:;;12 Lake Road=0D=0AFlat=3B 4;Pune;;411001;India", "BDAY:19850504",
      "NOTE;ENCODING=QUOTED-PRINTABLE:One line=0D=0A=\r\ntwo = lines, a=3Db=0D=0A=\r\n", "TITLE:Engineer",
    );
    expect(d).toMatchObject({
      name: "ஆஷா அம", company: "Café Example", role: "Engineer", phones: [{ value: "555-0100", label: "mobile" }, { value: "555-0101", label: "work" }],
      emails: [{ value: "am@example.com", label: "home" }], addresses: [{ value: "12 Lake Road, Flat; 4, Pune 411001, India", label: "home" }],
      birthday: { month: 5, day: 4, year: 1985 }, about: "One line\ntwo = lines, a=b",
    });
  });
  it("reads bytes in no named character set as UTF-8, else as Latin-1, and an unknown set the same way", () => {
    expect(one("FN;QUOTED-PRINTABLE:Zo=C3=AB").name).toBe("Zoë");
    expect(one("FN;ENCODING=QUOTED-PRINTABLE:Zo=EB").name).toBe("Zoë");
    expect(one("FN;ENCODING=QUOTED-PRINTABLE;CHARSET=X-NONE:Zo=C3=AB").name).toBe("Zoë");
  });
  it("does not lose the end of a card, or the next property, to a stray soft break", () => {
    const out = read("BEGIN:VCARD\nFN;ENCODING=QUOTED-PRINTABLE:Asha=\nEND:VCARD\nBEGIN:VCARD\nNOTE;ENCODING=QUOTED-PRINTABLE:Hi=0D=0A=\n\nFN:Bina\nEND:VCARD\n");
    expect(out.drafts.map((d) => d.name)).toEqual(["Asha", "Bina"]);
  });
  it("reads photos folded without a space, and skips a card inside a card", () => {
    const out = read(card("VERSION:2.1", "FN:Asha", "PHOTO;JPEG;BASE64:", "    /9j/4AAQ", "SkZJRgABAQ", "", "AGENT:", "BEGIN:VCARD", "FN:Someone Else", "TEL:555-0199", "END:VCARD", "TEL:555-0100"));
    expect(out.drafts).toHaveLength(1);
    expect(out.drafts[0]).toMatchObject({ name: "Asha", phones: [{ value: "555-0100" }] });
    expect(out.left).toEqual({ "assistant's card": 1 });
    expect(out.drafts[0].picture?.()).toEqual(bytesOf("data:image/jpeg;base64,/9j/4AAQSkZJRgABAQ"));
  });
  it("reads the days and nickname Android keeps under a name of its own", () => {
    const d = one("FN:Asha", "X-ANDROID-CUSTOM:vnd.android.cursor.item/nickname;Ash;1;;;;;;;;;;;;;", "X-ANDROID-CUSTOM:vnd.android.cursor.item/contact_event;2012-06-12;1;;;;;", "X-ANDROID-CUSTOM:vnd.android.cursor.item/contact_event;--03-09;0;Moved in;;;;");
    expect(d).toMatchObject({ nickname: "Ash", dates: [{ month: 6, day: 12, year: 2012, label: "Anniversary" }, { month: 3, day: 9, label: "Moved in" }] });
  });
});

describe("reading 4.0", () => {
  it("reads tel: numbers, quoted types, short dates and media by address", () => {
    const out = read(card(
      "VERSION:4.0", "KIND:individual", "FN;PREF=1:Asha Rao", 'TEL;VALUE=uri;PREF=1;TYPE="voice,home":tel:+1-555-555-0100;ext=12', "TEL;VALUE=uri;TYPE=cell:tel:+15550101", "BDAY:--0504", "ANNIVERSARY:20100612T090000Z",
      'ADR;TYPE=work;LABEL="1 Main St\\nPune":;;;;;;', "IMPP:xmpp:asha@example.com", "PHOTO:data:image/jpeg;base64,MIIC", "SOUND:https://example.com/a.ogg", "LOGO:https://example.com/l.png", "KEY:https://example.com/k.pgp", "RELATED;TYPE=friend:urn:uuid:1",
    ));
    expect(out.drafts[0]).toMatchObject({
      phones: [{ value: "+1-555-555-0100 ext. 12", label: "home" }, { value: "+15550101", label: "mobile" }], birthday: { month: 5, day: 4 },
      dates: [{ month: 6, day: 12, year: 2010, label: "Anniversary" }], addresses: [{ value: "1 Main St, Pune", label: "work" }], links: [{ value: "xmpp:asha@example.com" }],
    });
    expect(out.left).toEqual({ photo: 1, sound: 1, logo: 1, key: 1, "unnamed connection": 1 });
  });
  it("reads a photo whose parameters are folded", () => {
    const out = read(card("FN:Asha", "PHOTO;X-ABCROP-RECTANGLE=ABClipRect_1&0&0&100&100&aaaaaaaaaaaaaaaa;ENCODING=b;TY", " PE=JPEG:/9j/4AAQ", " SkZJRg", "TEL:555-0100"));
    expect(out.left).toEqual({});
    expect(out.drafts[0].picture?.()).toEqual(bytesOf("data:image/jpeg;base64,/9j/4AAQSkZJRg"));
    expect(out.drafts[0].phones).toEqual([{ value: "555-0100" }]);
  });
});

describe("names", () => {
  it("builds one from N in the order people write it", () => {
    expect(one("N:Rao;Asha;Meera,Devi;Dr.;Jr.").name).toBe("Dr. Asha Meera Devi Rao Jr.");
    expect(one("N:王;小明;;;").name).toBe("王小明");
    expect(one("N:Rao;;;;").name).toBe("Rao");
    expect(one("FN:", "N:Rao;Asha").name).toBe("Asha Rao");
  });
  it("takes an email, a company or a number when there is no name", () => {
    expect(one("EMAIL:a@example.com", "ORG:Example Ltd").name).toBe("a@example.com");
    expect(one("TEL:555-0100", "ORG:Example Ltd").name).toBe("Example Ltd");
    expect(one("TEL:555-0100").name).toBe("555-0100");
  });
});

describe("days", () => {
  it.each([
    ["1985-05-04", { month: 5, day: 4, year: 1985 }], ["19850504", { month: 5, day: 4, year: 1985 }], ["1985-05-04T00:00:00Z", { month: 5, day: 4, year: 1985 }], ["19850504T101500", { month: 5, day: 4, year: 1985 }],
    ["--05-04", { month: 5, day: 4 }], ["1604-02-29", { month: 2, day: 29 }], ["4 May 1985", { month: 5, day: 4, year: 1985 }], ["May 4th, 1985", { month: 5, day: 4, year: 1985 }], ["13/04/1985", { month: 4, day: 13, year: 1985 }], ["5/5/1985", { month: 5, day: 5, year: 1985 }],
    ["Friday, March 14, 1986", { month: 3, day: 14, year: 1986 }], ["Fri 14 March 1986", { month: 3, day: 14, year: 1986 }], ["14th of March", { month: 3, day: 14 }],
  ])("reads %s", (text, day) => expect(readDay(text)).toEqual({ day }));
  it.each(["03/04/1990", "1985", "1985-05", "2023-02-29", "1985-13-01", "31 April", "circa 1800", "constructor", "x".repeat(200)])("does not guess at %s", (text) => expect(readDay(text)).toEqual({ unclear: "date" }));
  it("keeps the day of a two-figure year and not the year", () => expect(readDay("04-May-90")).toEqual({ day: { month: 5, day: 4 }, unclear: "year" }));
  it("counts an unclear birthday", () => {
    const out = read(card("FN:Asha", "BDAY:03/04/1990"));
    expect(out.drafts[0].birthday).toBeUndefined();
    expect(out.left).toEqual({ "unclear date": 1 });
  });
});

describe("files that are not as they should be", () => {
  it("reads many cards, with any line ending, and one whose end is missing", () => {
    for (const br of ["\n", "\r\n", "\r"]) expect(read(["begin:vcard", "fn:Asha", "BEGIN:VCARD", "FN:Bi", " na", "END:VCARD", "BEGIN:VCARD", "FN:Chen"].join(br)).drafts.map((d) => d.name)).toEqual(["Asha", "Bina", "Chen"]);
  });
  it("counts cards with nothing to keep, and leaves out groups", () => {
    const out = read(card("PHOTO;ENCODING=b:AAAA") + card("FN:Book club", "X-ADDRESSBOOKSERVER-KIND:group") + card("FN:Asha"));
    expect([out.drafts.length, out.empty, out.left]).toEqual([1, 1, { group: 1 }]);
  });
  it("says so when there are no cards, or too many", () => {
    expect(read("hello").problem).toMatch(/no contact cards/);
    expect(read("").problem).toMatch(/no contact cards/);
    const many = read(card("FN:A").repeat(LIMITS.people + 1));
    expect(many.problem).toMatch(/more than 5,000 cards/);
    expect(many.drafts).toEqual([]);
    expect(read(card("FN:A").repeat(LIMITS.people)).drafts).toHaveLength(LIMITS.people);
  });
  it("never throws on nonsense", () => {
    for (const s of ["BEGIN:VCARD", "BEGIN:VCARD\n:\n;;;:\n.:x\nTEL\nTEL;=:\nTEL;TYPE=\"a:1\nADR:\nORG:\nN:\nBDAY:\nX-ABDATE:\nFN:\\", card('TEL;TYPE="work:555-0100', "TEL;TYPE=constructor;__proto__=x:555-0101", "FN;ENCODING=QUOTED-PRINTABLE:=ZZ=4", "NOTE;ENCODING=B:SGk=", "TEL:tel:%E0%A4%A")]) expect(() => read(s)).not.toThrow();
  });
  it("removes control characters and reading-direction marks around a number", () => {
    const d = one("FN:As\u0000ha\u0007 Rao", "TEL:\u202A+1 555 0100\u202C", "NOTE:a\u0001b\\nc");
    expect([d.name, d.phones[0].value, d.about]).toEqual(["Asha Rao", "+1 555 0100", "ab\nc"]);
  });
});

describe("limits", () => {
  it("cuts and counts, never inside a surrogate pair", () => {
    expect(cutTo("ab😀", 3)).toBe("ab");
    expect(cutTo("ab😀", 4)).toBe("ab😀");
    const out = read(card(`FN:${"a".repeat(LIMITS.name - 1)}😀b`, `NOTE:${"n".repeat(LIMITS.about + 5)}`, `CATEGORIES:${"t".repeat(60)}`, ...Array.from({ length: LIMITS.details + 2 }, (_, i) => `EMAIL:a${i}@example.com`)));
    const [d] = out.drafts;
    expect([d.name.length, d.about?.length, d.tags[0].length, d.emails.length]).toEqual([LIMITS.name - 1, LIMITS.about, LIMITS.tag, LIMITS.details]);
    expect(out.shortened).toBe(5);
  });
  it("keeps a value once", () => expect(one("FN:A", "EMAIL;TYPE=WORK:a@example.com", "EMAIL:a@example.com").emails).toEqual([{ value: "a@example.com", label: "work" }]));
});

describe("writing", () => {
  const nasty: Contact[] = [
    contact({
      name: "Rao; Asha, \"Ash\" \\ O'Hara", nickname: "Ash, the 1st; \\n", company: "Example; Sons, Ltd \\", role: "Head, R;D",
      emails: [{ value: "asha@example.com", label: "work" }, { value: "a,b;c@example.com", label: "Work" }, { value: "x@example.com", label: "mobile" }, { value: "y@example.com", label: "constructor" }],
      phones: [{ value: "+1 555 0100", label: "mobile" }, { value: "555-0101,,4;2", label: "fax" }, { value: "555-0102", label: "other" }, { value: "555-0103", label: "Mum's; house: 2, \\ up" }, { value: "555-0104" }, { value: "555-0105", label: "work fax" }],
      links: [{ value: "https://example.com/?a=1,2;3&b=\\n", label: "home" }, { value: "skype:asha", label: "Skype" }],
      addresses: [{ value: "12, Lake Road; Flat 4, Pune 411001", label: "home" }, { value: "1 Main St", label: "Summer" }],
      about: "Line one\nLine two, with a comma; a semicolon and a back\\slash\\n.\n\n\tBEGIN:VCARD\nEND:VCARD\n= =3D 😀", tags: ["Book, tea", "a;b", "café"],
      birthday: { month: 2, day: 29 }, dates: [{ month: 6, day: 12, year: 2010, label: "Anniversary" }, { month: 1, day: 1, label: "anniversary" }, { month: 12, day: 31, year: 1999, label: "Wedding, day" }],
      starred: true,
    }),
    contact({ name: `${"ஆஷா ராவ் ".repeat(12)}😀`.trim(), about: "👩‍👩‍👧‍👦 குடும்பம் ".repeat(30).trim(), birthday: { month: 5, day: 4, year: 1985 } }),
    contact({ name: "आशा राव", company: "उदाहरण" }), contact({ name: "عائشة راو", nickname: "عيش" }), contact({ name: "王小明", emails: [{ value: "ming@example.com", label: "学校" }] }), contact({ name: "山田　花子" }),
  ];
  const text = writeVcard(nasty);
  it("reads back as the same cards", () => {
    const out = read(text);
    expect(out.drafts).toEqual(nasty.map(carried));
    expect([out.empty, out.shortened, out.left]).toEqual([0, 0, {}]);
  });
  it("folds every line to 75 bytes, and breaks no character", () => {
    const lines = text.split("\r\n");
    expect(lines.some((l) => l.startsWith(" "))).toBe(true);
    for (const l of lines) { expect(bytes(l)).toBeLessThanOrEqual(75); expect(l).not.toMatch(/[\uD800-\uDBFF]$|^ ?[\uDC00-\uDFFF]/); }
    expect(text.replaceAll("\r\n", "")).not.toMatch(/[\r\n]/);
  });
  it("writes 3.0 the way Apple and Google read it, and keeps the person's own star out", () => {
    expect(writeVcard([contact({ emails: [{ value: "a@example.com", label: "Book club" }], birthday: { month: 5, day: 4 }, starred: true })])).toBe([
      "BEGIN:VCARD", "VERSION:3.0", "PRODID:-//Mini//People//EN", "N:;Asha Rao;;;", "FN:Asha Rao", "item1.EMAIL;TYPE=INTERNET:a@example.com", "item1.X-ABLabel:Book club", "BDAY;X-APPLE-OMIT-YEAR=1604:1604-05-04", "END:VCARD", "",
    ].join("\r\n"));
    expect(writeVcard([])).toBe("");
  });
});

describe("photos", () => {
  const b = jpeg(400, 300, 900), folded = base64(b).replace(/(.{74})/g, "$1\r\n ");
  it("reads one from 2.1, 3.0 and 4.0, with any line ending, and goes on after it", () => {
    for (const line of [`PHOTO;JPEG;ENCODING=BASE64:\r\n ${folded}\r\n`, `PHOTO;TYPE=JPEG;ENCODING=b:${folded}`, `item1.PHOTO:data:image/jpeg;base64,${folded}`, `PHOTO;VALUE=uri:data:image/jpeg;base64\\,${folded}`, `PHOTO:${folded}`]) {
      for (const br of ["\r\n", "\n", "\r"]) {
        const out = read(card("FN:Asha", line, "TEL:555-0100").replaceAll("\r\n", br));
        expect(out.drafts[0]).toMatchObject({ name: "Asha", phones: [{ value: "555-0100" }] });
        expect([out.left, out.drafts[0].picture?.()]).toEqual([{}, b]);
      }
    }
  });
  it("never follows a link, and counts it, one that is no picture and a second one", () => {
    const out = read([["PHOTO;VALUE=uri:https://example.com/a.jpg"], ["PHOTO:http://example.com/a.jpg"], [`PHOTO;ENCODING=b;TYPE=JPEG:${base64(svg())}`], ["PHOTO:"], [`PHOTO;ENCODING=b:${folded}`, `PHOTO;ENCODING=b:${base64(jpeg(9))}`]].map((l, i) => card(`FN:P${i}`, ...l)).join(""));
    expect(out.left).toEqual({ "linked photo": 2, photo: 1, "second photo": 1 });
    expect(out.drafts.map((d) => d.picture?.()?.length)).toEqual([undefined, undefined, undefined, undefined, b.length]);
  });
  it("writes one that reads back the same, folded, and only where it is asked for", () => {
    const kept = `data:image/jpeg;base64,${base64(jpeg(256, 256, 3000))}`, people = [contact({ photo: "f_1" }), contact({ name: "Bina" })];
    const text = writeVcard(people, false, undefined, (c) => (c.photo ? kept : undefined));
    expect(text).toContain("\r\nPHOTO;ENCODING=b;TYPE=JPEG:");
    expect(text.split("\r\n").every((l) => l.length <= 75)).toBe(true);
    const [asha, bina] = read(text).drafts;
    expect([asha.picture?.(), bina.picture]).toEqual([bytesOf(kept), undefined]);
    expect(writeVcard(people, false, undefined, () => photo())).toContain("PHOTO;ENCODING=b;TYPE=WEBP:UklG");
    for (const other of [writeVcard(people), writeVcard(people, true, undefined, () => kept), writeVcard(people, false, undefined, () => "https://example.com/a.jpg")]) expect(other).not.toMatch(/PHOTO|f_1/);
  });
});

describe("speed", () => {
  it("reads a file of 40 MB in photos without taking them out", () => {
    const b = `/9j/${"A".repeat(46)}\r\n${` ${"A".repeat(74)}\r\n`.repeat(520)}`.trimEnd();
    const text = Array.from({ length: 1000 }, (_, i) => card(`FN:Asha ${i}`, `PHOTO;ENCODING=b;TYPE=JPEG:${b}`)).join("");
    const start = performance.now(), { drafts } = read(text);
    expect(performance.now() - start).toBeLessThan(4000);
    expect([drafts.length, drafts[999].picture?.()?.length]).toEqual([1000, Math.floor((50 + 74 * 520) * 0.75)]);
  });
  it("reads 3,000 cards with photos in a moment", () => {
    const photo = `PHOTO;ENCODING=b;TYPE=JPEG:${"A".repeat(50)}\r\n${` ${"A".repeat(74)}\r\n`.repeat(40)}`.trimEnd();
    const text = Array.from({ length: 3000 }, (_, i) => card("VERSION:3.0", `N:Rao;Asha ${i};;;`, `FN:Asha ${i} Rao`, `EMAIL;TYPE=WORK:a${i}@example.com`, `TEL;TYPE=CELL:555-01${i}`, "ADR;TYPE=HOME:;;12 Lake Road;Pune;;411001;India", `NOTE:${"word\\, ".repeat(40)}`, photo)).join("");
    // The best of three, so that a busy machine does not fail it.
    const took = [1, 2, 3].map(() => { const start = performance.now(); expect(read(text).drafts).toHaveLength(3000); return performance.now() - start; });
    expect(Math.min(...took)).toBeLessThan(2500);
  });
  it("takes no longer than it should on lines made to be slow", () => {
    const start = performance.now();
    read(card("FN:A", `NOTE:${"\\".repeat(400_000)}`, `NOTE:${"\n".repeat(9)}`, `TEL${";".repeat(200_000)}`, `X${'"'.repeat(200_001)}:`, `NOTE:${" ".repeat(400_000)}x`));
    read(`BEGIN:VCARD\nNOTE;ENCODING=QUOTED-PRINTABLE:${"a=\n".repeat(200_000)}`);
    read(`BEGIN:VCARD\nFN:a\nNOTE:${"\n b".repeat(200_000)}`);
    read(`BEGIN:VCARD\nFN:a\nADR:;;${",  ".repeat(100_000)}\\n${",".repeat(100_000)};;;;`);
    expect(performance.now() - start).toBeLessThan(4000);
  });
});
