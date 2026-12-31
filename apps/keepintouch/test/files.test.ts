import { describe, expect, it } from "vitest";
import { missingFrom } from "../src/incoming";
import { looseDate, readTable, rowsOf, writeTable } from "../src/csv";
import { bytesToText, isVcard, readVcards, vcardDate, writeVcards } from "../src/vcard";
import type { Whole } from "../src/worker";

const TODAY = "2026-12-24";
const card = (...lines: string[]) => ["BEGIN:VCARD", "VERSION:3.0", ...lines, "END:VCARD"].join("\r\n");
const read = (text: string) => readVcards(text, TODAY).people;
const one = (...lines: string[]) => read(card(...lines))[0];

describe("contact files", () => {
  it("reads what an iPhone writes, pictures and labels stepped over", () => {
    expect(one("PRODID:-//Apple Inc.//iPhone OS 26.1//EN", "N:Menon;Ravi;;;", "FN:Ravi Menon", "ORG:Lake Press;", "item1.EMAIL;type=INTERNET;type=pref:ravi@example.org", "TEL;type=HOME;type=VOICE:080 555", "TEL;type=CELL;type=VOICE;type=pref:+91 98450 11223",
      "item2.ADR;type=HOME;type=pref:;;14 Lake View Road\\nFlat 3;Bengaluru;KA;560034;India", "item3.X-ABDATE;type=pref:2014-06-02", "item3.X-ABLabel:_$!<Anniversary>!$_", "NOTE:Allergic to peanuts\\nLikes maps\\, old ones", "BDAY;X-APPLE-OMIT-YEAR=1604:1604-03-14",
      "PHOTO;ENCODING=b;TYPE=JPEG:/9j/4AAQSkZJRgABAQAA", " FN:NotThis", " Zm9v")).toEqual({
      name: "Ravi Menon", birthday: "03-14", dates: [{ title: "Anniversary", date: "2014-06-02", yearly: true }], phone: "+91 98450 11223", phones: [{ value: "+91 98450 11223", label: "mobile" }, { value: "080 555", label: "home" }], email: "ravi@example.org", address: "14 Lake View Road\nFlat 3\nBengaluru KA 560034\nIndia", notes: ["Allergic to peanuts", "Likes maps, old ones"],
    });
  });
  it("reads vCard 4", () => {
    expect(read("BEGIN:VCARD\nVERSION:4.0\nFN:Zoë Ångström\nBDAY:--0229\nANNIVERSARY:20090808\nTEL;VALUE=uri;TYPE=\"voice,cell\":tel:+46-70-555\nCATEGORIES:Friends,Book club\nEND:VCARD\n")).toEqual([
      { name: "Zoë Ångström", birthday: "02-29", dates: [{ title: "Anniversary", date: "2009-08-08", yearly: true }], phone: "+46-70-555", circles: ["Friends", "Book club"] }]);
  });
  it("reads quoted-printable names from old phones, over soft line breaks and in other encodings", () => {
    expect(read("BEGIN:VCARD\r\nVERSION:2.1\r\nN;CHARSET=UTF-8;ENCODING=QUOTED-PRINTABLE:=E0=A4=AE=E0=A5=87=\r\n=E0=A4=B0=E0=A4=BE;=E0=A4=B0=E0=A4=BE=E0=A4=AE;;;\r\nTEL;CELL;PREF:123\r\nTEL;HOME:9\r\nBDAY:19870102\r\nEND:VCARD")).toEqual([{ name: "राम मेरा", birthday: "1987-01-02", phone: "123", phones: [{ value: "123", label: "mobile" }, { value: "9", label: "home" }] }]);
    expect(one("FN;QUOTED-PRINTABLE;CHARSET=ISO-8859-1:Ren=E9e M=FCller")?.name).toBe("Renée Müller");
    expect(one("FN;ENCODING=QUOTED-PRINTABLE:Ren=E9e")?.name).toBe("Renée");
    expect(one("FN;ENCODING=QUOTED-PRINTABLE;CHARSET=NO-SUCH:Ren=C3=A9e 100=")?.name).toBe("Renée 100");
  });
  it("puts folded lines together, even in the middle of a letter's escape", () => {
    expect(one("FN:Alexandra-Marie von\r\n  der Heide", "NOTE:One\\", " nTwo")).toEqual({ name: "Alexandra-Marie von der Heide", notes: ["One", "Two"] });
    expect(one("FN:Alex\r\n\tandra")?.name).toBe("Alexandra");
  });
  it("finds a name where there is one, and counts entries without", () => {
    const text = [card("N:Okafor;Chidi;;;"), card("ORG:Lake Press;Sales"), card("NICKNAME:Bea,Trix"), card("TEL:5"), card("FN:Team", "X-ADDRESSBOOKSERVER-KIND:group"), card("KIND:group", "FN:Team")].join("\r\n");
    expect(readVcards(text, TODAY)).toEqual({ people: [{ name: "Chidi Okafor" }, { name: "Lake Press, Sales" }, { name: "Bea" }], unnamed: 1 });
  });
  it("reads Android's own dates, and leaves Google's group of everyone out", () => {
    expect(one("FN:Mei", "X-ANDROID-CUSTOM:vnd.android.cursor.item/contact_event;2014-06-02;1;;;;", "X-ANDROID-CUSTOM:vnd.android.cursor.item/contact_event;--07-12;3;;;;", "CATEGORIES:myContacts,* starred,Work")).toEqual({ name: "Mei", birthday: "07-12", circles: ["Work"], dates: [{ title: "Anniversary", date: "2014-06-02", yearly: true }] });
  });
  it("knows its dates and nothing else", () => {
    expect(["1986-03-14", "19860314", "1986-03-14T00:00:00Z", "--0314", "--03-14", "1604-03-14", "0000-03-14"].map((d) => vcardDate(d))).toEqual(["1986-03-14", "1986-03-14", "1986-03-14", "03-14", "03-14", "03-14", "03-14"]);
    expect(["", "1986", "1986-03", "circa 1800", "1987-02-29", "---14", "19861314"].map((d) => vcardDate(d))).toEqual(Array(7).fill(undefined));
    expect(one("FN:A", "BDAY:2999-01-01")).toEqual({ name: "A" });
  });
  it("survives junk, a cut-off file and a card inside a card", () => {
    expect(read("BEGIN:VCARD\nFN:Ann\nTEL:1\nBEGIN:VCARD\nFN:Ben\nTE")).toEqual([{ name: "Ann", phone: "1" }, { name: "Ben" }]);
    expect(read(card("FN:Boss", "AGENT:", "BEGIN:VCARD", "FN:Assistant", "END:VCARD", "TEL:7"))).toEqual([{ name: "Boss", phone: "7" }]);
    expect(read("END:VCARD\n:::\n;;;:\nBEGIN:VCARD\n\u0000\nFN:\u0000A\\\nEND:VCARD")).toEqual([{ name: "A\\" }]);
    expect(read("")).toEqual([]);
    expect(one("FN:A", "X-MINI-KEEPINTOUCH:{not json", "NOTE:kept")).toEqual({ name: "A", notes: ["kept"] });
    expect(one("FN:A", 'X-MINI-KEEPINTOUCH:{"talks":[{"date":"2999-01-01"}\\,4\\,null]\\,"gifts":"x"\\,"every":"daily"\\,"how":{}\\,"dates":[{"title":5\\,"date":"01-02"\\,"yearly":false}]}')).toEqual({ name: "A", dates: [{ title: "Anniversary", date: "01-02", yearly: true }] });
    expect([isVcard("hello"), isVcard("\uFEFFbegin:vcard\n"), isVcard("junk\nBEGIN:VCARD")]).toEqual([false, true, true]);
  });
  it("keeps to what the app can hold", () => {
    const p = one(`FN:${"x".repeat(300)}`, `NOTE:${"y".repeat(5000)}`, `ADR:;;${"z".repeat(900)};;;;`);
    expect([p?.name.length, p?.notes?.[0]?.length, p?.address?.length]).toEqual([80, 1000, 300]);
  });
  it("reads 2,000 contacts with pictures in a moment", () => {
    const photo = Array.from({ length: 60 }, () => ` ${"A".repeat(74)}`).join("\r\n");
    const text = Array.from({ length: 2000 }, (_, i) => card(`FN:Person ${i}`, `PHOTO;ENCODING=b;TYPE=JPEG:${"A".repeat(70)}\r\n${photo}`, `TEL:${i}`, `BDAY:1980-01-${String((i % 28) + 1).padStart(2, "0")}`)).join("\r\n");
    const from = performance.now(), people = read(text);
    expect(people).toHaveLength(2000);
    expect(people[1999]).toEqual({ name: "Person 1999", phone: "1999", birthday: "1980-01-12" });
    expect(performance.now() - from).toBeLessThan(3000);
  });
});

const RAVI: Whole = {
  name: "Ravi; Menon, Jr", circles: ["Friends", "Rock, paper"], how: "Climbing", birthday: "01-02", every: "month", phone: "+91 98", email: "r@example.org", address: "14 Lake Road\nBengaluru", dates: [{ title: "Exam", date: "2027-01-05", yearly: false }],
  notes: [{ id: "1", text: "Children:\nMeera, \"Moo\" 😀 क्षेत्र ".trim() }], gifts: [{ id: "2", idea: "Lamp" }, { id: "3", idea: "Atlas", given: "2026-01-03" }], promises: [{ id: "6", text: "Lend the tent", by: "2027-01-08" }, { id: "7", text: "Photos", done: "2026-12-02" }], talks: [{ id: "4", date: "2026-11-01", note: "New job" }, { id: "5", date: "2026-12-01" }],
};

describe("contacts written", () => {
  it("come back exactly, with everything", () => {
    const { notes, gifts, promises, talks, ...rest } = RAVI, strip = <T extends { id: string }>(l: T[]) => l.map(({ id: _id, ...x }) => x);
    expect(read(writeVcards([RAVI, { name: "Bo", notes: [], gifts: [], promises: [], talks: [] }]))).toEqual([{ ...rest, notes: notes.map((n) => n.text), gifts: strip(gifts), promises: strip(promises), talks: strip(talks) }, { name: "Bo" }]);
  });
  it("say everything in words for other address books, in lines of at most 75 bytes", () => {
    const text = writeVcards([RAVI]), open = text.replace(/\r\n /g, "");
    for (const l of text.split("\r\n")) expect(new TextEncoder().encode(l).length).toBeLessThanOrEqual(75);
    expect(open).toContain("BDAY:--01-02");
    expect(open).toContain("Talk every month\\nGift ideas:\\nLamp\\nAtlas (given 3 January 2026)\\nPromises:\\nLend the tent (for 8 January 2027)\\nPhotos (done 2 December 2026)\\nTalked:\\n1 December 2026\\n1 November 2026: New job");
  });
});

describe("tables", () => {
  it("splits cells with quotes, line breaks and other marks", () => {
    expect(rowsOf('\uFEFFName;Note\r\n"Ann; B";"say ""hi""\nthere"\r\n\r\nBen;')).toEqual([["Name", "Note"], ["Ann; B", 'say "hi"\nthere'], ["Ben", ""]]);
    expect(rowsOf("Name\tBirthday\nAnn\t1 May")).toEqual([["Name", "Birthday"], ["Ann", "1 May"]]);
    expect(rowsOf("")).toEqual([]);
    expect(rowsOf('a,"never closed\nb,c')).toEqual([["a", "never closed\nb,c"]]);
  });
  it("finds the columns by their names", () => {
    expect(readTable("First Name,Middle Name,Last Name,Birthday,E-mail 1 - Value,Phone 1 - Value,Labels,Notes\nPriya,,Raman,1990-12-25,p@example.org,'+44 20,Friends ::: * myContacts,Moving", TODAY).people).toEqual([{ name: "Priya Raman", birthday: "1990-12-25", email: "p@example.org", phone: "+44 20", circles: ["Friends"], notes: ["Moving"] }]);
    expect(readTable("name,date of birth\nAnn,\n,1 May 1990\n", TODAY)).toMatchObject({ people: [{ name: "Ann" }], unnamed: 1 });
    expect(() => readTable("a,b\n1,2", TODAY)).toThrow("no column of names");
    expect(() => readTable("", TODAY)).toThrow("no column of names");
    expect(() => readTable("\u0000\u0001PNG\n", TODAY)).toThrow("no column of names");
  });
  it("finds the columns by their names in other languages too, and tells which half of a name one word is", () => {
    expect(readTable("sep=;\nVorname;Name;Geburtstag;Telefon privat;E-Mail-Adresse\nZoë;Weiß;29.02.1988;=\"0301\";z@example.org", TODAY).people).toEqual([{ name: "Zoë Weiß", birthday: "1988-02-29", phone: "0301", phones: [{ value: "0301", label: "home" }], email: "z@example.org" }]);
    expect(readTable("Prénom,Nom,Date de naissance,Téléphone\nLéa,Roy,25/12/1990,+33 1", TODAY).people).toEqual([{ name: "Léa Roy", birthday: "1990-12-25", phone: "+33 1" }]);
    expect(readTable("Nombre,Apellidos,Cumpleaños\nAna,Ruiz,1 May", TODAY).people).toEqual([{ name: "Ana Ruiz", birthday: "05-01" }]);
    expect(readTable("Name;Geburtstag\nAnn Lee;1990-05-01", TODAY).people).toEqual([{ name: "Ann Lee", birthday: "1990-05-01" }]);
  });
  it("reads dates as people write them", () => {
    expect(["14/3/1986", "14.03.86", "14 March 1986", "March 14, 1986", "Mar 14", "14th Mar", "1986/3/14", "3/14", "--03-14", "14-Mar-1986", "5/6/04"].map((d) => looseDate(d, !d.startsWith("3/"), TODAY)))
      .toEqual(["1986-03-14", "1986-03-14", "1986-03-14", "1986-03-14", "03-14", "03-14", "1986-03-14", "03-14", "03-14", "1986-03-14", "2004-06-05"]);
    expect(["", "soon", "March 1986", "31/4/1986", "14 Foo 1986", "44000", "29/2/1987"].map((d) => looseDate(d, true, TODAY))).toEqual(Array(7).fill(undefined));
  });
  it("reads the dates that spreadsheets write: a short year, the day of the week", () => {
    expect(["14-Mar-86", "14 Mar 86", "Friday, March 14, 1986", "Fri 14 March 1986", "14th of March 1986"].map((d) => looseDate(d, true, TODAY))).toEqual(Array(5).fill("1986-03-14"));
    expect(["Mar 14", "14-Mar", "5-Jun-04", "March 86", "29-Feb-87"].map((d) => looseDate(d, true, TODAY))).toEqual(["03-14", "03-14", "2004-06-05", undefined, undefined]);
  });
  it("says how many birthdays are left empty because they could not be read", () => {
    expect(readTable("Name,Birthday\nAnn,29/2/1987\nBen,soon\nCy,\nDi,0/0/00\nEve,1 May 1990\n,soon", TODAY)).toMatchObject({ noDay: 2, unnamed: 1 });
  });
  it("settles the order of day and month from the file, and asks when it cannot", () => {
    const table = (...d: string[]) => `Name,Birthday\n${d.map((x, i) => `P${i},${x}`).join("\n")}`;
    expect(readTable(table("03/04/1980", "25/04/1980"), TODAY, undefined, false)).toMatchObject({ dayFirst: true, people: [{ birthday: "1980-04-03" }, {}] });
    expect(readTable(table("03/04/1980", "04/25/1980"), TODAY)).toMatchObject({ dayFirst: false, people: [{ birthday: "1980-03-04" }, {}] });
    expect(readTable(table("25/04/1980"), TODAY).unsure).toBeUndefined();
    expect(readTable(table("03/04/1980"), TODAY).unsure).toEqual({ text: "03/04/1980", date: "1980-04-03" });
    expect(readTable(table("03/04/1980"), TODAY, false).unsure).toEqual({ text: "03/04/1980", date: "1980-03-04" });
  });
  it("writes a table a spreadsheet opens safely, and reads it back", () => {
    const text = writeTable([{ ...RAVI, name: "=SUM(A1)" }]);
    expect(text.startsWith("\uFEFFName,Birthday,")).toBe(true);
    expect(text).toContain("'=SUM(A1),2 January,");
    expect(text).toContain(",+91 98,");
    expect(readTable(text, TODAY).people[0]).toMatchObject({ name: "=SUM(A1)", birthday: "01-02", how: "Climbing", every: "month", phone: "+91 98", address: RAVI.address });
    expect(readTable(writeTable([RAVI]), TODAY).unsure).toBeUndefined();
    for (const circles of [["Friends", "Rock, paper"], ["Book \"club\"", "=a; b", "@c"], ["Work"], ["घर", "a ::: b", "x"]]) expect(readTable(writeTable([{ ...RAVI, circles }]), TODAY).people[0]?.circles).toEqual(circles);
    expect(readTable('Name,Groups\nAnn,"Friends, ""Best"" ones; Work ::: Club"', TODAY).people[0]?.circles).toEqual(["Friends", '"Best" ones', "Work", "Club"]);
  });
});

describe("a table of one's own, read back", () => {
  it("brings the other dates, gift ideas, promises and talks along", () => {
    const { notes: _notes, gifts, promises, talks, ...rest } = RAVI, strip = <T extends { id: string }>(l: T[]) => l.map(({ id: _id, ...x }) => x);
    const dates = [...(RAVI.dates ?? []), { title: "Wedding: the big one", date: "06-02", yearly: true }], odd = [{ id: "8", date: "2026-12-01", note: "Later that day: \"yes\"" }];
    expect(readTable(writeTable([{ ...RAVI, notes: [], dates, talks: [...talks, ...odd] }, { name: "Bo", notes: [], gifts: [], promises: [], talks: [] }]), TODAY).people)
      .toEqual([{ ...rest, dates, gifts: strip(gifts), promises: strip(promises), talks: strip([...talks, ...odd]) }, { name: "Bo" }]);
  });
  it("keeps both days of a promise that is done, and an apostrophe somebody typed", () => {
    const p: Whole = { name: "'=Bo", how: "'-ish", notes: [], gifts: [], talks: [], promises: [{ id: "1", text: "Photos", by: "2026-12-01", done: "2026-12-02" }, { id: "2", text: "Call (for once)" }] };
    expect(readTable(writeTable([p]), TODAY).people).toEqual([{ name: "'=Bo", how: "'-ish", promises: [{ text: "Photos", by: "2026-12-01", done: "2026-12-02" }, { text: "Call (for once)" }] }]);
  });
  it("takes the day of the last talk from any table that has one, and none that is still to come", () => {
    expect(readTable("Name,Last contact\nAnn,25/11/2026\nBen,1 Dec 2026\nCy,2031-01-01\nDi,", TODAY).people).toEqual([{ name: "Ann", talks: [{ date: "2026-11-25" }] }, { name: "Ben", talks: [{ date: "2026-12-01" }] }, { name: "Cy" }, { name: "Di" }]);
    expect(readTable("Name,Last talked\nAnn,03/04/2026", TODAY)).toMatchObject({ unsure: { text: "03/04/2026", date: "2026-04-03" } });
  });
});

describe("the bytes of a file", () => {
  it("are read as UTF-8, UTF-16 or the old Windows encoding", () => {
    expect(bytesToText(new TextEncoder().encode("Zoë"))).toBe("Zoë");
    expect(bytesToText(new Uint8Array([0x5a, 0x6f, 0xeb]))).toBe("Zoë");
    expect(bytesToText(new Uint8Array([0xff, 0xfe, 0x5a, 0, 0xeb, 0]))).toBe("Zë");
    expect(bytesToText(new Uint8Array([0xfe, 0xff, 0, 0x5a]))).toBe("Z");
  });
});

describe("what a file knows of somebody who is here", () => {
  const p = (x: Partial<Whole>): Whole => ({ notes: [], gifts: [], promises: [], talks: [], name: "Ann", ...x });
  it("is only what is missing, and nothing for somebody else of that name", () => {
    expect(missingFrom(p({ birthday: "1980-05-05" }), { name: "Ann", birthday: "05-05", phone: "1" })).toEqual({ phones: [{ value: "1" }] });
    expect(missingFrom(p({ birthday: "05-05" }), { name: "Ann", birthday: "1980-05-05" })).toEqual({ birthday: "1980-05-05" });
    for (const birthday of ["1981-05-05", "05-06"]) expect(missingFrom(p({ birthday: "1980-05-05" }), { name: "Ann", birthday, phone: "1" })).toBeNull();
    expect(missingFrom(p({ birthday: "02-29" }), { name: "Ann", birthday: "1988-02-29" })).toEqual({ birthday: "1988-02-29" });
  });
  it("takes a number written with its country, and an address in capitals, for the one that is there", () => {
    const mine = p({ phone: "0171 2345678", email: "Ann@example.org", address: "1 Road", dates: [{ title: "Wedding", date: "2014-06-02", yearly: true }] });
    expect(missingFrom(mine, { name: "Ann", phone: "+49 171 2345678", email: "ann@EXAMPLE.org", address: "Road 1", dates: [{ title: "Anniversary", date: "06-02", yearly: true }] })).toEqual({});
    expect(missingFrom(mine, { name: "Ann", phone: "78", dates: [{ title: "Name day", date: "07-26", yearly: true }] })).toEqual({ phones: [{ value: "0171 2345678" }, { value: "78" }], dates: [{ title: "Wedding", date: "2014-06-02", yearly: true }, { title: "Name day", date: "07-26", yearly: true }] });
  });
});
