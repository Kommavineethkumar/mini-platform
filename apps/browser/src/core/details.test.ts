// Fill in your details, the rules (core/details.ts, core/detailsFields.ts, core/detailsPlaces.ts): what a field asks for in the
// languages people meet, what is never kept or filled, and how one set is written into a form.
import { describe, expect, it } from "vitest";
import { MAX_SETS, dropSet, emptySet, filledWords, fullName, lateOption, phoneBoxes, phoneParts, pickOption, planFor, putSet, readKept, readSet, safePage, setProblems, splitStreet, wholeAddress, type DetailSet } from "./details";
import { kindOf, partOf, plainWords, type PageField } from "./detailsFields";
import { COUNTRIES, callingCode, callingCodeIn, countryName } from "./detailsPlaces";

const field = (x: Partial<PageField>): PageField => ({ i: 0, tag: "input", type: "text", auto: "", name: "", id: "", label: "", hint: "", max: 0, form: 0, caption: "", has: false, focus: false, seen: true, off: false, ...x });
const asks = (label: string, x: Partial<PageField> = {}) => kindOf(field({ label, ...x }));
const list = (...options: (string | [string, string])[]): Partial<PageField> => ({ tag: "select", type: "select-one", at: 0, options: options.map((o) => (typeof o === "string" ? { value: o, text: o } : { value: o[0], text: o[1] })) });
const form = (...fields: Partial<PageField>[]): PageField[] => fields.map((f, i) => field({ ...f, i }));
const ada: DetailSet = { ...emptySet("a", "Home", "DE"), given: "Ada", family: "Lovelace", email: "ada@example.com", phone: "+49 151 2345678", street: "Musterstraße 12a", more: "3. Stock", postcode: "10115", city: "Berlin", region: "Berlin", company: "Analytical Engines" };
const sam: DetailSet = { ...emptySet("s", "Work", "US"), given: "Sam", family: "Reyes", email: "sam@harbour.example", phone: "(555) 123-4567", street: "742 Evergreen Terrace", postcode: "97403", city: "Springfield", region: "Oregon" };
const rows = (fields: PageField[], s: DetailSet, lang = "en") => Object.fromEntries(planFor(fields, s, lang).rows.map((r) => [r.label, r.value]));

describe("what a field asks for", () => {
  it.each([
    ["given", ["First name", "Vorname *", "Prénom", "Primeiro nome", "Voornaam", "Imię", "Förnamn", "Имя", "名"]],
    ["family", ["Last name", "Surname", "Nachname", "Nom de famille", "Apellidos", "Sobrenome", "Cognome", "Achternaam", "Nazwisko", "Soyadı", "Efternamn", "Фамилия", "姓"]],
    ["name", ["Full name", "Your name", "Vor- und Nachname", "Nombre y apellidos", "Nome e cognome", "Ad Soyad", "ФИО", "お名前", "氏名", "收货人", "이름"]],
    ["email", ["Email", "E-Mail-Adresse", "Adresse e-mail", "Correo electrónico", "E-posta", "Электронная почта", "メールアドレス", "电子邮件", "이메일"]],
    ["tel", ["Phone number", "Telefon", "Téléphone portable", "Teléfono", "Telefone / Celular", "Cellulare", "Телефон", "電話番号", "手机", "휴대폰 번호"]],
    ["line1", ["Street address", "Straße und Hausnummer", "Adresse", "Dirección", "Endereço", "Indirizzo", "Straat", "Ulica", "Adres", "Адрес", "番地", "详细地址", "주소"]],
    ["line2", ["Address line 2", "Apartment, suite, etc.", "Adresszusatz", "Complément d'adresse", "Complemento", "建物名・部屋番号"]],
    ["postcode", ["ZIP code", "Postcode", "PLZ", "Code postal", "Código postal", "CEP", "CAP", "Kod pocztowy", "Posta kodu", "Postnummer", "PIN code", "Индекс", "郵便番号", "邮编", "우편번호"]],
    ["city", ["City", "Town / City", "Ort", "Stadt", "Ville", "Ciudad", "Cidade", "Città", "Woonplaats", "Miasto", "Şehir", "Город", "市区町村", "城市"]],
    ["country", ["Country", "Country/Region", "Land", "Pays", "País", "Paese", "Kraj", "Ülke", "Страна", "国", "국가"]],
    ["region", ["State", "Province", "Bundesland", "Provincia", "Estado", "Województwo", "İl", "Область", "都道府県", "省份"]],
    ["house", ["Hausnummer", "House number", "Huisnummer", "Número", "Nr."]],
    ["company", ["Company", "Firma (optional)", "Société", "Empresa", "Azienda", "Компания", "会社名", "公司"]],
    ["familyReading", ["姓(カナ)", "セイ", "Last name (kana)"]], ["givenReading", ["名(カナ)", "メイ"]],
  ] as const)("reads %s in the words sites use", (kind, words) => {
    for (const w of words) expect([w, asks(w)]).toEqual([w, kind]);
  });

  it("goes by the page's own mark first, and by its name where there is no label", () => {
    expect(asks("Wohin sollen wir es schicken?", { auto: "section-a shipping address-line1" })).toBe("line1");
    expect(asks("", { name: "billing_address[first_name]" })).toBe("given");
    expect(asks("", { name: "customerZip" })).toBe("postcode");
    expect(asks("Flat, House no., Building, Company, Apartment", { name: "address-ui-widgets-enterAddressLine1" })).toBe("line1");
    expect(asks("Name", { name: "company_name" })).toBe("company");
    expect(plainWords("shippingAddress1")).toBe("shipping address 1");
  });

  it("never fills a card, an account, a birth date, an ID or tax number, a password, sex or gender, however it is marked", () => {
    for (const w of ["Card number", "Name on card", "CVV", "Security code", "Expiry date", "IBAN", "Account number", "Kontonummer", "Date of birth", "Geburtsdatum", "Fecha de nacimiento", "生年月日", "Social security number", "Passport number", "Personalausweisnummer", "DNI", "CPF", "Aadhaar number", "PAN card", "Tax ID", "VAT number", "Codice fiscale", "マイナンバー", "身份证号", "Gender", "Geschlecht", "性別", "Nationality", "Mother's maiden name", "Verification code", "Пароль", "Дата рождения"]) {
      expect([w, asks(w)]).toEqual([w, "never"]);
      // A page that calls it something harmless changes nothing.
      expect([w, asks(w, { auto: "name" })]).toEqual([w, "never"]);
    }
    expect(asks("City", { auto: "cc-name" })).toBe("never");
    expect(asks("Name", { type: "password" })).toBe("never");
  });

  it("leaves alone what only sounds like a detail", () => {
    for (const w of ["Username", "Coupon code", "Gift message", "Search by name", "File name", "Address nickname", "Fax", "Job title", "Delivery instructions", "Anrede", "How many?"]) expect([w, asks(w)]).toEqual([w, null]);
    expect(asks("Name", { type: "date" })).toBeNull();
    expect(asks("Email", { tag: "select", type: "select-one" })).toBeNull();
  });

  it("tells a delivery address from a billing one by mark, name or caption", () => {
    expect(partOf(field({ auto: "billing postal-code" }))).toBe(":bill");
    expect(partOf(field({ name: "shipping_city" }))).toBe(":ship");
    expect(partOf(field({ caption: "Rechnungsadresse" }))).toBe(":bill");
    expect(partOf(field({ caption: "お届け先" }))).toBe(":ship");
    expect(partOf(field({ caption: "Shipping and billing" }))).toBe("");
  });
});

describe("what is kept", () => {
  it("keeps only the fields there are, cleaned and bounded, whatever is stored or typed", () => {
    const set = readSet({ id: "x", label: " Home ", given: "Ada\u202e\n", birthday: "1815-12-10", password: "secret", cardNumber: "4111", street: "x".repeat(900), country: "Mars" });
    expect(set).toMatchObject({ label: "Home", given: "Ada", country: "" });
    expect(set?.street.length).toBe(160);
    expect(JSON.stringify(set)).not.toMatch(/1815|secret|4111/);
    expect(readSet({ id: "x", label: "Empty", country: "DE" })).toBeNull();
    expect(readKept("nonsense")).toEqual({ sets: [] });
    expect(readKept({ sets: [ada, ada, null, 4], quiet: true })).toEqual({ sets: [ada], quiet: true });
  });
  it("adds, changes in place and removes sets, up to six", () => {
    let kept = readKept(null);
    for (let i = 0; i < MAX_SETS; i++) kept = putSet(kept, { ...ada, id: `s${i}` }) ?? kept;
    expect(putSet(kept, { ...ada, id: "one more" })).toBeNull();
    expect(putSet(kept, { ...ada, id: "s2", city: "Bonn" })?.sets[2]?.city).toBe("Bonn");
    expect(dropSet(kept, "s2").sets.map((s) => s.id)).toEqual(["s0", "s1", "s3", "s4", "s5"]);
    expect(setProblems({ ...ada, email: "ada" }).email).toContain("@");
  });
});

describe("one set in a form", () => {
  it("fills a German form: street and number apart, the country by name, the phone behind its own code", () => {
    const got = rows(form({ label: "Vorname" }, { label: "Nachname" }, { label: "Straße" }, { label: "Hausnummer" }, { label: "PLZ", max: 5 }, { label: "Ort" }, { label: "Land", ...list(["DEU", "Deutschland"], ["AUT", "Österreich"]), at: 1 }, { label: "Ländervorwahl", ...list("–", ["+43", "Österreich (+43)"], ["+49", "Deutschland (+49)"]) }, { label: "Telefon", type: "tel" }), ada, "de");
    expect(got).toEqual({ "First name": "Ada", "Last name": "Lovelace", Street: "Musterstraße", "House number": "12a", Postcode: "10115", City: "Berlin", Country: "Deutschland", "Country code": "Deutschland (+49)", Phone: "151 2345678" });
  });
  it("splits a phone over three boxes, and a postcode over two, and leaves out what doesn't fit", () => {
    const boxes = form({ label: "Phone number", max: 3 }, { label: "Phone, middle part", max: 3 }, { label: "Phone, last part", max: 4 });
    const plan = planFor(boxes, sam, "en");
    expect(plan.rows).toMatchObject([{ label: "Phone", value: "555 123 4567", targets: [{ i: 0, text: "555" }, { i: 1, text: "123" }, { i: 2, text: "4567" }] }]);
    expect(planFor(boxes, ada, "en").rows).toEqual([]);
    const jp = { ...ada, country: "JP", postcode: "150-0002" };
    expect(planFor(form({ label: "郵便番号", max: 3 }, { label: "", name: "zip2", max: 4 }), jp, "ja").rows[0]?.targets.map((t) => t.text)).toEqual(["150", "0002"]);
    expect(planFor(form({ label: "郵便番号", max: 3 }, { label: "", name: "zip2", max: 4 }), ada, "ja").rows).toEqual([]);
    expect(rows(form({ label: "Zip", type: "number" }), { ...sam, postcode: "SW1A 1AA" })).toEqual({});
    expect(rows(form({ label: "State", max: 2 }), sam)).toEqual({ "State or province": "OR" });
  });
  it("puts a lone address on one line, and keeps the flat number when there is no second line", () => {
    expect(rows(form({ label: "Name" }, { label: "Address" }), ada, "de")).toEqual({ Name: "Ada Lovelace", Street: "Musterstraße 12a, 3. Stock, 10115 Berlin, Deutschland" });
    expect(rows(form({ label: "Address" }, { label: "City" }), ada)).toEqual({ Street: "Musterstraße 12a, 3. Stock", City: "Berlin" });
    expect(rows(form({ label: "Address" }, { label: "Apartment" }, { label: "City" }), ada)).toEqual({ Street: "Musterstraße 12a", "Flat, floor or building": "3. Stock", City: "Berlin" });
    expect(wholeAddress(sam, "en")).toBe("742 Evergreen Terrace, Springfield, Oregon 97403, United States");
  });
  it("reads a lone Nom beside Prénom as the family name, and writes names the way their owners do", () => {
    expect(rows(form({ label: "Prénom" }, { label: "Nom" }), ada, "fr")).toEqual({ "First name": "Ada", "Last name": "Lovelace" });
    expect(fullName({ given: "花子", middle: "", family: "山田", country: "JP" })).toBe("山田 花子");
    expect(fullName({ given: "小明", middle: "", family: "王", country: "CN" })).toBe("王小明");
  });
  it("keeps delivery and billing apart, takes the shared email along, and says which address it is", () => {
    const shop = (focus: number) => form(...[{ label: "Email" }, { label: "City", caption: "Delivery address" }, { label: "Postcode", caption: "Delivery address" }, { label: "City", caption: "Billing address" }, { label: "Postcode", caption: "Billing address" }, { label: "Card number" }].map((f, i) => ({ ...f, focus: i === focus })));
    const at = (focus: number) => { const p = planFor(shop(focus), ada, "en"); return [p.part, p.rows.flatMap((r) => r.targets.map((t) => t.i)), p.yours]; };
    expect(at(1)).toEqual(["ship", [0, 1, 2], true]);
    expect(at(3)).toEqual(["bill", [0, 3, 4], true]);
    expect(at(0)).toEqual(["ship", [0, 1, 2], true]);
  });
  it("starts a new part when a second address follows with no word of its own, and never reaches into another form", () => {
    const two = form({ label: "Name", focus: true }, { label: "City" }, { label: "Zip" }, { label: "Name" }, { label: "City" }, { label: "Zip" }, { label: "Email", form: 1 });
    expect(planFor(two, ada, "en").rows.flatMap((r) => r.targets.map((t) => t.i))).toEqual([0, 1, 2]);
  });
  it("fills both boxes of an email asked for twice, unticks what the person already typed, and skips a list that is right already", () => {
    const p = planFor(form({ label: "Email", has: true }, { label: "Confirm email", seen: false }, { label: "Country", ...list("Germany", "France") }), ada, "en");
    expect(p.rows.map((r) => [r.label, r.has, r.below])).toEqual([["Email", true, false], ["Email, again", false, true]]);
  });
  it("waits with the state until the country has brought its choices", () => {
    const f = form({ label: "Country", ...list(["", "Choose"], ["US", "United States"]) }, { label: "State", ...list(["", "Choose a country first"]), off: true });
    expect(planFor(f, sam, "en").rows.map((r) => [r.value, r.targets])).toEqual([["United States", [{ i: 0, option: { value: "US", text: "United States" } }]], ["Oregon", [{ i: 1, waits: true }]]]);
    expect(lateOption(field({ label: "State", ...list(["NY", "New York"], ["OR", "Oregon"]) }), sam, "en")).toEqual({ value: "OR", text: "Oregon" });
  });
});

describe("the parts of a phone number and a street", () => {
  it("knows a number with its country code from one without", () => {
    expect(phoneParts("+49 151 2345678", "DE")).toMatchObject({ code: "49", national: "0151 2345678", after: "151 2345678" });
    expect(phoneParts("0151 2345678", "DE")).toMatchObject({ full: "+49 151 2345678", after: "151 2345678", national: "0151 2345678" });
    expect(phoneParts("+44 (0)20 7946 0000", "GB")).toMatchObject({ code: "44", after: "20 7946 0000", national: "020 7946 0000" });
    expect(phoneParts("+1 555 123 4567", "US")).toMatchObject({ code: "1", national: "555 123 4567" });
    expect(phoneBoxes(phoneParts("090-1234-5678", "JP"), [4, 4, 4])).toEqual(["090", "1234", "5678"]);
    expect(phoneBoxes(phoneParts("0151 2345678", "DE"), [3, 3, 4])).toBeNull();
  });
  it("splits a street only where the number is plain to see", () => {
    expect(splitStreet("Musterstraße 12a")).toEqual({ street: "Musterstraße", house: "12a" });
    expect(splitStreet("10 Downing Street")).toEqual({ street: "Downing Street", house: "10" });
    expect(splitStreet("Rosenhof")).toBeNull();
    expect(splitStreet("10 Avenue 5")).toBeNull();
  });
});

describe("countries and choices", () => {
  it("has a calling code and a name for each country, and no code that starts another", () => {
    expect(COUNTRIES.length).toBeGreaterThan(230);
    for (const c of COUNTRIES) { expect(callingCode(c)).toMatch(/^\d{1,3}$/); expect(callingCodeIn(`${callingCode(c)}55512345`)).toBe(callingCode(c)); expect(countryName(c)).not.toBe(""); }
  });
  it("picks the one choice that means it, and none when two could", () => {
    const o = (...t: string[]) => t.map((x) => ({ value: x, text: x }));
    expect(pickOption(o("United States Minor Outlying Islands", "United States"), ["United States"])).toBe(1);
    expect(pickOption(o("Germany (+49)", "France (+33)"), ["Germany"])).toBe(0);
    expect(pickOption(o("Guinea-Bissau", "Equatorial Guinea"), ["Guinea"])).toBe(-1);
    expect(pickOption([{ value: "US-OR", text: "Ore." }], ["Oregon"], "OR")).toBe(0);
  });
});

describe("where and what is said", () => {
  it("runs only on https pages, and on ones this computer serves itself", () => {
    for (const u of ["https://shop.example/", "http://localhost:8080/", "http://127.0.0.1/"]) expect(safePage(u)).toBe(true);
    for (const u of ["http://shop.example/", "file:///form.html", "mini://newtab", "http://127.0.0.1.evil.example/"]) expect(safePage(u)).toBe(false);
  });
  it("says how it went", () => {
    expect(filledWords(7, [])).toBe("Filled in 7 fields.");
    expect(filledWords(1, ["phone"])).toBe("Filled in 1 field. This page didn't take phone.");
    expect(filledWords(0, ["phone", "city", "street"])).toBe("This page didn't take phone, city and 1 more.");
  });
});
