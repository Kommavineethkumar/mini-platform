// Contacts in a table (.csv): Google, Outlook and plain files, and what is left out rather than guessed.
import { describe, expect, it } from "vitest";
import { NO_HEADINGS, readCsv, rowsOf } from "../src/core/csv";
import { LIMITS } from "../src/types";

const read = (...lines: string[]) => readCsv(lines.join("\r\n"), "contacts.csv");
const table = (row: Record<string, string>, sep = ",") => {
  const cell = (s: string) => (/[",;\t\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s);
  return [Object.keys(row).map(cell).join(sep), Object.values(row).map(cell).join(sep)].join("\r\n");
};
const from = { kind: "file", name: "contacts.csv" };

describe("rows", () => {
  it("reads quoted cells with separators, line breaks and doubled quotes", () => {
    expect(rowsOf('a,"b ""x"", c","d\r\ne"\r\n\r\n1,,\n"",2, "3"\r4,"5" x,', ",")).toEqual([["a", 'b "x", c', "d\r\ne"], ["1", "", ""], ["", "2", "3"], ["4", "5 x", ""]]);
  });
  it("does not lose the rows after a quote that is never closed", () => {
    expect(rowsOf('n,e\nAsha "A" Rao,1\n"Bina,2\nChen,3', ",")).toEqual([["n", "e"], ['Asha "A" Rao', "1"], ['"Bina', "2"], ["Chen", "3"]]);
  });
});

describe("Google Contacts", () => {
  it("reads the old headings", () => {
    const out = readCsv(table({
      Name: "Asha Rao", "Given Name": "Asha", "Family Name": "Rao", "Yomi Name": "", Nickname: "Ash", Birthday: " --05-04", Notes: "Likes tea,\nnot coffee", "Group Membership": "Friends, near ::: Book club ::: * myContacts",
      "E-mail 1 - Type": "* Work", "E-mail 1 - Value": "asha@example.com ::: a.rao@example.com", "E-mail 2 - Type": "Book club", "E-mail 2 - Value": "books@example.com",
      "IM 1 - Type": "", "IM 1 - Service": "Skype", "IM 1 - Value": "asha.example", "Phone 1 - Type": "Mobile", "Phone 1 - Value": "+1 555 0100", "Phone 2 - Type": "Work Fax", "Phone 2 - Value": "555-0101",
      "Address 1 - Type": "Home", "Address 1 - Formatted": "12 Lake Road\nPune, 411001\nIN", "Address 1 - Street": "12 Lake Road", "Address 1 - City": "Pune", "Address 1 - PO Box": "", "Address 1 - Region": "", "Address 1 - Postal Code": "411001", "Address 1 - Country": "IN",
      "Organization 1 - Type": "", "Organization 1 - Name": "Example Ltd", "Organization 1 - Title": "Engineer", "Organization 1 - Department": "Design",
      "Relation 1 - Type": "Sister", "Relation 1 - Value": "Bina Rao", "Website 1 - Type": "Profile", "Website 1 - Value": "https://asha.example.com", "Event 1 - Type": "Anniversary", "Event 1 - Value": "2010-06-12", "Custom Field 1 - Type": "Shoe size", "Custom Field 1 - Value": "38", Photo: "https://example.com/p.jpg",
    }), "contacts.csv");
    expect(out.drafts).toEqual([{
      name: "Asha Rao", nickname: "Ash", company: "Example Ltd", role: "Engineer", about: "Likes tea,\nnot coffee", tags: ["Friends, near", "Book club"], birthday: { month: 5, day: 4 },
      emails: [{ value: "asha@example.com", label: "work" }, { value: "a.rao@example.com", label: "work" }, { value: "books@example.com", label: "Book club" }],
      phones: [{ value: "+1 555 0100", label: "mobile" }, { value: "555-0101", label: "fax" }], addresses: [{ value: "12 Lake Road, Pune 411001, IN", label: "home" }],
      links: [{ value: "asha.example", label: "Skype" }, { value: "https://asha.example.com", label: "Profile" }], dates: [{ month: 6, day: 12, year: 2010, label: "Anniversary" }], related: [{ name: "Bina Rao", word: "sister" }], from,
    }]);
    expect(out.left).toEqual({ department: 1, "other details": 1, "linked photo": 1 });
  });
  it("reads the new headings", () => {
    const out = readCsv(table({
      "First Name": "Asha", "Middle Name": "Meera", "Last Name": "Rao", "Phonetic First Name": "", "Name Prefix": "Dr.", "Name Suffix": "", "File As": "Rao, Asha", "Organization Name": "Example Ltd", "Organization Title": "Engineer", "Organization Department": "",
      Birthday: "1985-05-04", Labels: "* myContacts ::: Friends ::: * starred", "E-mail 1 - Label": "* Home", "E-mail 1 - Value": "asha@example.com", "Phone 1 - Label": "", "Phone 1 - Value": "555-0100", "Address 1 - Label": "Work", "Address 1 - Formatted": "1 Main St\nSpringfield, IL 62701",
    }), "contacts.csv");
    expect(out.drafts).toEqual([{ name: "Dr. Asha Meera Rao", company: "Example Ltd", role: "Engineer", birthday: { month: 5, day: 4, year: 1985 }, tags: ["Friends"], emails: [{ value: "asha@example.com", label: "home" }], phones: [{ value: "555-0100" }], links: [], dates: [], addresses: [{ value: "1 Main St, Springfield, IL 62701", label: "work" }], from }]);
    expect(out.left).toEqual({});
  });
});

describe("Outlook", () => {
  it("reads its headings, where Title is Mr or Dr", () => {
    const out = readCsv(table({
      Title: "Dr.", "First Name": "Asha", "Middle Name": "", "Last Name": "Rao", Suffix: "", Company: "Example Ltd", Department: "", "Job Title": "Engineer", "Business Street": "1 Main St", "Business Street 2": "Floor 3", "Business City": "Springfield", "Business State": "IL", "Business Postal Code": "62701", "Business Country/Region": "United States",
      "Home Street": "12 Lake Road", "Home City": "Pune", "Assistant's Phone": "", "Business Fax": "555-0103", "Business Phone": "555-0101", "Business Phone 2": "555-0102", "Company Main Phone": "555-0105", "Home Phone": "555-0104", "Mobile Phone": "555-0100", "Other Phone": "", Pager: "",
      Anniversary: "0/0/00", Birthday: "5/14/1985", Categories: "Friends;Book club", "E-mail Address": "asha@example.com", "E-mail Type": "SMTP", "E-mail Display Name": "Asha Rao (asha@example.com)", "E-mail 2 Address": "a@example.com", "E-mail 2 Type": "SMTP", "E-mail 2 Display Name": "Asha", Initials: "A.R.", Notes: "Met at the fair", Priority: "Normal", Private: "False", Sensitivity: "Normal", "Web Page": "https://asha.example.com",
    }), "contacts.csv");
    expect(out.drafts).toEqual([{
      name: "Dr. Asha Rao", company: "Example Ltd", role: "Engineer", about: "Met at the fair", tags: ["Friends", "Book club"], birthday: { month: 5, day: 14, year: 1985 }, dates: [],
      emails: [{ value: "asha@example.com" }, { value: "a@example.com" }], links: [{ value: "https://asha.example.com" }],
      phones: [{ value: "555-0103", label: "fax" }, { value: "555-0101", label: "work" }, { value: "555-0102", label: "work" }, { value: "555-0105", label: "work" }, { value: "555-0104", label: "home" }, { value: "555-0100", label: "mobile" }],
      addresses: [{ value: "1 Main St, Floor 3, Springfield, IL 62701, United States", label: "work" }, { value: "12 Lake Road, Pune", label: "home" }], from,
    }]);
    expect(out.left).toEqual({});
  });
});

describe("a plain file", () => {
  it.each([",", ";", "\t"])("finds the separator %j, whatever the case of the headings", (sep) => {
    const out = readCsv(`\uFEFF${table({ NAME: "Asha Rao", "e-mail": "asha@example.com", "Phone Number": "555-0100", organisation: "Example, Sons; Ltd", Title: "Engineer", Address: "12 Lake Road, Pune", Tags: "Friends, Tea", DOB: "4 May 1985", Comments: "Hi", LinkedIn: "https://example.com/asha", "Shoe size": "38" }, sep)}`, "contacts.csv");
    expect(out.drafts).toEqual([{ name: "Asha Rao", company: "Example, Sons; Ltd", role: "Engineer", about: "Hi", tags: ["Friends", "Tea"], birthday: { month: 5, day: 4, year: 1985 }, dates: [], emails: [{ value: "asha@example.com" }], phones: [{ value: "555-0100" }], links: [{ value: "https://example.com/asha", label: "LinkedIn" }], addresses: [{ value: "12 Lake Road, Pune" }], from }]);
    expect(out.left).toEqual({ "other details": 1 });
  });
  it("reads Excel's own first line, several emails in a cell, and address lines with or without a town", () => {
    expect(read("sep=;", "Name;Emails;Mobile;Contact number", "Asha;a@example.com, b@example.com;555-0100;555-0101").drafts[0]).toMatchObject({ emails: [{ value: "a@example.com" }, { value: "b@example.com" }], phones: [{ value: "555-0100", label: "mobile" }, { value: "555-0101" }] });
    expect(read("Name,Address 1,Address 2,City,Zip", "Asha,12 Lake Road,Flat 4,Pune,411001").drafts[0].addresses).toEqual([{ value: "12 Lake Road, Flat 4, Pune 411001" }]);
    expect(read("Name,Address 1,Address 2", "Asha,12 Lake Road,1 Main St").drafts[0].addresses).toEqual([{ value: "12 Lake Road" }, { value: "1 Main St" }]);
  });
  it("does not take a column that only mentions email for one", () => expect(read("Name,Email opt in", "Asha,yes")).toMatchObject({ drafts: [{ emails: [] }], left: { "other details": 1 } }));
  it("names a card by what it has, and counts a row with nothing to keep", () => {
    const out = read("Name,Email,Company,Notes", ",a@example.com,,", ",,Example Ltd,", ",,,only a note", ",,,", "");
    expect([out.drafts.map((d) => d.name), out.empty]).toEqual([["a@example.com", "Example Ltd"], 1]);
  });
  it("leaves out a phone number a spreadsheet has rounded", () => expect(read("Name,Phone", "Asha,9.19E+11")).toMatchObject({ drafts: [{ phones: [] }], left: { "unclear phone number": 1 } }));
});

describe("birthdays with the day and month either way round", () => {
  const days = (...cells: string[]) => { const out = read("Name,Birthday", ...cells.map((c, i) => `P${i},${c}`)); return [out.drafts.map((d) => d.birthday), out.left]; };
  it("leaves out what cannot be told", () => expect(days("03/04/1990", "05/05/1990")).toEqual([[undefined, { month: 5, day: 5, year: 1990 }], { "unclear date": 1 }]));
  it("reads the column by a row that shows it", () => {
    expect(days("03/04/1990", "25/12/1980")).toEqual([[{ month: 4, day: 3, year: 1990 }, { month: 12, day: 25, year: 1980 }], {}]);
    expect(days("03/04/1990 0:00", "12/25/1980")).toEqual([[{ month: 3, day: 4, year: 1990 }, { month: 12, day: 25, year: 1980 }], {}]);
  });
  it("trusts no row when the column shows both ways", () => expect(days("03/04/1990", "25/12/1980", "12/25/1980")).toEqual([[undefined, { month: 12, day: 25, year: 1980 }, { month: 12, day: 25, year: 1980 }], { "unclear date": 1 }]));
  it("does not read one column by another", () => {
    const out = read("Name,Birthday,Anniversary", "Asha,25/12/1980,03/04/2010");
    expect([out.drafts[0].dates, out.left]).toEqual([[], { "unclear date": 1 }]);
  });
});

describe("files that cannot be read", () => {
  it("says so when the first row has no headings", () => {
    for (const s of ["Asha Rao,asha@example.com,555-0100", "Colour,Size\nRed,4", "constructor,__proto__\n1,2", "<html><body>hi</body></html>"]) expect(readCsv(s, "x.csv")).toMatchObject({ problem: NO_HEADINGS, drafts: [] });
    expect(readCsv("", "x.csv").problem).toBe("This file is empty.");
  });
  it("says so when there are too many rows", () => {
    expect(readCsv(`Name\n${"A\n".repeat(LIMITS.people + 1)}`, "x.csv")).toMatchObject({ problem: expect.stringMatching(/more than 5,000 cards/), drafts: [] });
    expect(readCsv(`Name\n${"A\n".repeat(LIMITS.people)}`, "x.csv").drafts).toHaveLength(LIMITS.people);
  });
  it("is quick on a long file and on one made to be slow", () => {
    const start = performance.now();
    expect(readCsv(`Name,Email,Phone,Birthday,Notes\n${Array.from({ length: 5000 }, (_, i) => `Asha ${i},a${i}@example.com,555-01${i},1985-05-04,"${"a note, ".repeat(20)}"`).join("\n")}`, "x.csv").drafts).toHaveLength(5000);
    readCsv(`Name,Email\n${'"'.repeat(500_001)}`, "x.csv");
    readCsv(`Name,Email\n${'"a" '.repeat(200_000)}`, "x.csv");
    readCsv(`${"a ".repeat(300_000)},Name\n${" ".repeat(300_000)}x`, "x.csv");
    expect(performance.now() - start).toBeLessThan(4000);
  });
});

it("takes off the marks that keep a spreadsheet from changing a number, and nothing else", () => {
  const out = readCsv(`Name,Phone,Mobile\nAsha,"=""098400 12345""",'+44 20 7946 0958\nMei,'8.6E+12,1-800-O'NEIL`, "x.csv");
  expect(out.drafts.map((d) => d.phones.map((p) => p.value))).toEqual([["098400 12345", "+44 20 7946 0958"], ["1-800-O'NEIL"]]);
  expect(out.left).toEqual({ "unclear phone number": 1 });
});

it("reads who someone is connected to from Outlook's columns", () => {
  const out = readCsv(table({ "First Name": "Asha", "Last Name": "Rao", Spouse: "Dev Rao", Children: "Mira; Jo", "Manager's Name": "Lena Berg", "Assistant's Name": "Ida Holm", "Assistant's Phone": "555-0100" }), "contacts.csv");
  expect(out.drafts[0]?.related).toEqual([{ name: "Dev Rao", word: "partner" }, { name: "Mira", word: "child" }, { name: "Jo", word: "child" }, { name: "Lena Berg", word: "manager" }, { name: "Ida Holm", word: "assistant" }]);
  expect(out.left).toEqual({ "assistant's phone number": 1 });
});

describe("headings in other languages", () => {
  const card = (row: Record<string, string>) => { const { drafts, left } = readCsv(table(row), "x.csv"); const { from: _f, ...d } = drafts[0] ?? {}; return [Object.fromEntries(Object.entries(d).filter(([, v]) => !Array.isArray(v) || v.length)), left]; };
  const phones = [{ value: "+49 30 901820", label: "work" }, { value: "+49 151 23456789", label: "mobile" }], emails = [{ value: "jana@example.com" }];
  it("German, as Outlook writes them", () => expect(card({
    Vorname: "Jana", Nachname: "Groß", Firma: "Nordlicht", Position: "Lektorin", "Straße geschäftlich": "Hafenstr. 4", "Ort geschäftlich": "Kiel", "Postleitzahl geschäftlich": "24103",
    "Telefon geschäftlich": "+49 30 901820", Mobiltelefon: "+49 151 23456789", "E-Mail-Adresse": "jana@example.com", Geburtstag: "14.5.1990", Notizen: "Mag Tee",
  })).toEqual([{ name: "Jana Groß", company: "Nordlicht", role: "Lektorin", addresses: [{ value: "Hafenstr. 4, Kiel 24103", label: "work" }], phones, emails, birthday: { month: 5, day: 14, year: 1990 }, about: "Mag Tee" }, {}]));
  it.each([
    [{ Vorname: "Jana", Name: "Groß", Telefon: "1" }, "Jana Groß"], [{ "Prénom": "Zoé", Nom: "Petit", "Téléphone": "1" }, "Zoé Petit"], [{ Nombre: "Ana", Apellidos: "García Ruiz", "Teléfono": "1" }, "Ana García Ruiz"],
    [{ Nome: "Rui", Sobrenome: "Costa", Telefone: "1" }, "Rui Costa"], [{ Nome: "Ada", Cognome: "Neri", Telefono: "1" }, "Ada Neri"], [{ Voornaam: "Jan", Achternaam: "de Wit", Telefoon: "1" }, "Jan de Wit"], [{ Nom: "Zoé Petit", "Téléphone": "1" }, "Zoé Petit"],
  ])("the halves of a name: %o", (row, name) => expect(card(row as unknown as Record<string, string>)).toEqual([{ name, phones: [{ value: "1" }] }, {}]));
  it("labels, days and emails in French and Spanish", () => {
    expect(card({ Nom: "Zoé", "Téléphone (bureau)": "+49 30 901820", "Tél. portable": "+49 151 23456789", "Adresse de messagerie": "jana@example.com", "Date de naissance": "14/05/1990", Ville: "Lyon" })[0]).toMatchObject({ phones, emails, birthday: { month: 5, day: 14, year: 1990 }, addresses: [{ value: "Lyon" }] });
    expect(card({ Nombre: "Ana", "Correo electrónico": "jana@example.com", "Teléfono del trabajo": "+49 30 901820", "Teléfono móvil": "+49 151 23456789", "Cumpleaños": "1990-05-14" })[0]).toMatchObject({ phones, emails, birthday: { month: 5, day: 14, year: 1990 } });
  });
  it("leaves out and counts what it does not know, and reads an English file as before", () => {
    expect(card({ Vorname: "Jana", Schuhgröße: "39" })).toEqual([{ name: "Jana" }, { "other details": 1 }]);
    expect(card({ "First Name": "Jana", Name: "Jana Groß", Phone: "1" })[0]).toMatchObject({ name: "Jana Groß" });
  });
});
