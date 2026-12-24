// Which of a page's fields are which detail: the autocomplete standard first, then names and labels in several languages, and never a
// password, a card, a code, an ID number, a birth date or a search box.
import { describe, expect, it } from "vitest";
import { cleanSet, type DetailSet } from "./formDetails";
import { hasDetailFields, kindOfField, planFill, readPageForm, type PageField, type PageForm } from "./formFields";

const field = (f: Partial<PageField> = {}): PageField => ({ key: `k${Math.random()}`, tag: "input", type: f.tag === "select" ? "select-one" : "text", autocomplete: "", name: "", id: "", label: "", placeholder: "", max: 0, filled: false, seen: true, off: false, form: 0, options: [], preset: -1, ...f });
const is = (f: Partial<PageField>) => kindOfField(field(f));
const form = (...fields: Partial<PageField>[]): PageForm => ({ url: "https://shop.example/", lang: "en", at: -1, fields: fields.map(field) });
const ann = cleanSet({ id: "a", label: "Home", given: "Ann", family: "Lee", email: "ann@example.com", phone: "+44 7700 900123", line1: "1 High St", line2: "Flat 2", city: "Leeds", region: "Kent", postcode: "LS1 1AA", country: "GB" }) as DetailSet;

describe("the autocomplete standard", () => {
  it.each([
    ["name", "name"], ["given-name", "given"], ["family-name", "family"], ["email", "email"], ["tel", "tel"], ["tel-national", "telNational"], ["organization", "organization"],
    ["address-line1", "line1"], ["address-line2", "line2"], ["address-level2", "city"], ["address-level1", "region"], ["postal-code", "postcode"], ["country", "country"], ["country-name", "country"],
    ["shipping street-address", "address"], ["section-blue billing postal-code", "postcode"], ["work email", "email"], ["email webauthn", "email"],
  ])("%s is %s, whatever the name says", (autocomplete, kind) => expect(is({ autocomplete, name: "field_7" })).toBe(kind));
  it("wins over a misleading name, and stops a guess when it says something else", () => {
    expect(is({ autocomplete: "address-level2", name: "state" })).toBe("city");
    for (const autocomplete of ["username", "nickname", "additional-name", "address-line3", "honorific-prefix", "organization-title", "tel-extension"]) expect(is({ autocomplete, label: "First name" })).toBeNull();
    expect(is({ autocomplete: "off", label: "First name" })).toBe("given");
  });
});

describe("never filled in", () => {
  it.each([
    { type: "password" }, { autocomplete: "cc-number" }, { autocomplete: "cc-name" }, { autocomplete: "one-time-code" }, { autocomplete: "bday" }, { autocomplete: "new-password" },
    { name: "password", type: "text" }, { label: "Name on card", autocomplete: "name" }, { name: "cardNumber" }, { label: "Card holder name" }, { name: "cvv2" }, { label: "Expiry date" }, { label: "IBAN" },
    { label: "Account number" }, { label: "Verification code" }, { name: "otp" }, { label: "PIN" }, { label: "Social security number" }, { label: "Passport number" }, { label: "Date of birth" }, { name: "birthday" }, { label: "City of birth" },
    { label: "Mot de passe" }, { label: "Número de tarjeta" }, { label: "Kreditkartennummer", name: "kreditkarte" }, { label: "Geburtsdatum" }, { label: "Fecha de nacimiento" }, { label: "Codice fiscale" }, { label: "CPF" }, { label: "パスワード" }, { label: "カード番号" }, { label: "身份证号" }, { label: "验证码" },
  ])("%o", (f) => expect(is(f)).toBe("never"));
  it.each([
    { type: "search", name: "email" }, { type: "hidden", name: "email" }, { type: "date", label: "Name" }, { type: "url", label: "Address" }, { name: "q", label: "City" }, { label: "Search by postcode" },
    { label: "Username or email" }, { label: "Mother's maiden name" }, { label: "Friend's email" }, { label: "Emergency contact phone" }, { label: "Project name" }, { label: "Middle name" }, { label: "Room name" },
    { label: "Company size" }, { label: "Phone type" }, { label: "Address line 3" }, { label: "IP address" }, { label: "Website address" }, { label: "Country of citizenship" }, { label: "State your reason" }, { label: "Last 4 digits" },
    { label: "Fax number" }, { name: "phoneCountryCode" }, { label: "Area code" }, { label: "フリガナ" }, { label: "Message", tag: "textarea" as const }, { label: "Email", tag: "select" as const }, { label: "Discount code" },
  ])("nor guessed at: %o", (f) => expect(is(f)).toBeNull());
  it("reads a PIN code as a postcode only where the page says it is one", () => {
    expect(is({ label: "PIN code" })).toBe("never");
    expect(is({ label: "PIN code", autocomplete: "postal-code" })).toBe("postcode");
  });
});

describe("names, labels and placeholders", () => {
  it.each([
    ["given", ["firstName", "fname", "billing_first_name", "First name *", "Given name(s)", "Prénom", "Vorname", "Voornaam", "Nombre de pila", "名"]],
    ["family", ["lastname", "customer[last_name]", "Surname", "Family name", "Apellidos", "Nom de famille", "Nachname", "Cognome", "Sobrenome", "Achternaam", "姓"]],
    ["name", ["name", "Your name", "fullName", "Full name (required)", "Contact name", "Nombre completo", "Nombre y apellidos", "Name", "Vor- und Nachname", "Nome e cognome", "Naam", "お名前", "姓名"]],
    ["email", ["email", "e-mail", "emailAddress", "customer-details-email-input", "Confirm email", "Correo electrónico", "Adresse e-mail", "E-Mail-Adresse", "Courriel", "メールアドレス", "电子邮箱"]],
    ["tel", ["phone", "mobileNumber", "Phone number", "Telephone", "Phone number (including area code)", "Teléfono", "Téléphone", "Telefonnummer", "Handynummer", "Cellulare", "Telemóvel", "Telefoonnummer", "電話番号", "手机号码"]],
    ["organization", ["company", "Company name", "Organisation", "Business name (optional)", "Empresa", "Entreprise", "Firma", "Azienda", "Bedrijfsnaam", "会社名", "公司名称"]],
    ["line1", ["address1", "billing_address_1", "Address line 1", "addressLine1", "Street address 1", "Adresszeile 1"]],
    ["line2", ["address2", "Address line 2", "Apartment, suite, etc.", "Apt", "Complément d'adresse", "Adresszusatz", "Complemento"]],
    ["address", ["address", "Street address", "streetAddress", "Street name and house number", "Dirección", "Adresse", "Straße und Hausnummer", "Indirizzo", "Endereço", "Straatnaam", "住所", "地址"]],
    ["city", ["city", "shipping[city]", "Town/City", "City or town", "Ciudad", "Ville", "Ort", "Città", "Cidade", "Plaats", "市区町村", "城市"]],
    ["region", ["state", "province", "State / Province / Region", "County", "Provincia", "Estado", "Bundesland", "Regione", "都道府県", "省份"]],
    ["postcode", ["zip", "postcode", "postalCode", "ZIP / Postal code", "Código postal", "Code postal", "PLZ", "CAP", "CEP", "郵便番号", "邮政编码"]],
    ["country", ["country", "countryCode", "Country/Region", "Country or region", "País", "Pays", "Land", "Paese", "国家"]],
  ])("%s", (kind, all) => { for (const w of all) expect([w, is(/^[a-z]/.test(w) || /^PLZ|^CAP|^CEP/.test(w) ? { name: w } : { label: w })]).toEqual([w, kind]); });

  it("weighs the label with the name: a field called name for a company is a company", () => {
    expect(is({ name: "name", label: "Company name" })).toBe("organization");
    expect(is({ name: "address", label: "Email address" })).toBe("email");
    expect(is({ name: "input_4", placeholder: "Town" })).toBe("city");
    expect(is({ type: "email" })).toBe("email");
    expect(is({ id: "s", label: "State" })).toBe("region");
    expect(is({ type: "tel" })).toBeNull();
    expect(is({ type: "email", label: "Name" })).toBeNull();
  });
});

it("does not slow down on words made to be slow", () => {
  const at = Date.now();
  for (const w of ["and ", "your ", "name ", "1", "city ", "contact", "or and "]) for (const end of ["", "x!", " name x"]) is({ name: (w.repeat(60) + end).slice(0, 120), label: (`phone ${w.repeat(60)}`).slice(0, 110) + end });
  expect(Date.now() - at).toBeLessThan(500);
});

describe("whether it is offered", () => {
  it("takes two different details in sight", () => {
    expect(hasDetailFields(form({ name: "email" }, { name: "phone" }))).toBe(true);
    expect(hasDetailFields(form({ name: "email" }))).toBe(false);
    expect(hasDetailFields(form({ name: "email" }, { label: "Confirm email" }))).toBe(false);
    expect(hasDetailFields(form({ name: "email" }, { name: "phone", seen: false }))).toBe(false);
    expect(hasDetailFields(form({ name: "email" }, { type: "password" }))).toBe(false);
    expect(hasDetailFields(null)).toBe(false);
  });
});

describe("the plan", () => {
  const rows = (f: PageForm, s = ann) => planFill(f, s).rows.map((r) => [r.label, r.shown]);

  it("names each field as the page does, with what goes in", () => {
    expect(rows(form({ label: "Your name *" }, { name: "email", placeholder: "E-mail" }, { autocomplete: "tel" }))).toEqual([["Your name", "Ann Lee"], ["E-mail", "ann@example.com"], ["Phone", "+44 7700 900123"]]);
  });
  it("reads Nom beside Prénom as the family name, and Nombre beside Apellidos as the first", () => {
    expect(rows(form({ label: "Nom" }, { label: "Prénom" }))).toEqual([["Nom", "Lee"], ["Prénom", "Ann"]]);
    expect(rows(form({ label: "Nombre" }, { label: "Apellidos" }))).toEqual([["Nombre", "Ann"], ["Apellidos", "Lee"]]);
  });
  it("leaves out what is filled in, hidden, never filled in or not saved, and says so", () => {
    const p = planFill(form({ label: "Email", filled: true }, { label: "City", seen: false }, { label: "Card number" }, { label: "Company" }, { label: "Postcode" }), ann);
    expect(p.rows.map((r) => r.label)).toEqual(["Postcode"]);
    expect(p).toMatchObject({ kept: ["Email"], never: ["Card number"], missing: ["Company"], unseen: 1 });
  });
  it("ticks the form the person was in, or the fullest one, and lists the rest after it", () => {
    const f = form({ label: "Email", form: 1 }, { label: "Name", form: 0 }, { label: "City", form: 0 });
    expect(planFill(f, ann).rows.map((r) => [r.label, r.main])).toEqual([["Name", true], ["City", true], ["Email", false]]);
    expect(planFill({ ...f, at: 1 }, ann).rows[0]).toMatchObject({ label: "Email", main: true });
  });
  it("chooses from a list, waits for a region the country brings, and leaves an unknown one out", () => {
    const country = { label: "Country", tag: "select" as const, options: [{ value: "", text: "Choose" }, { value: "GB", text: "UK" }] };
    const region = { label: "County", tag: "select" as const, off: true, options: [{ value: "", text: "Choose a country first" }] };
    expect(planFill(form(country, region), ann).rows.map((r) => [r.shown, r.option])).toEqual([["UK", 1], ["Kent", -1]]);
    expect(planFill(form({ ...country, filled: true }, region), ann)).toMatchObject({ rows: [], missing: ["County"] });
  });
  it("changes a country the page guessed, and keeps one beside an address that is there already", () => {
    const country = { label: "Country", tag: "select" as const, preset: 0, options: [{ value: "US", text: "United States" }, { value: "GB", text: "United Kingdom" }] };
    expect(planFill(form(country, { label: "City" }), ann).rows[0]).toMatchObject({ shown: "United Kingdom", now: "United States" });
    expect(planFill(form(country, { label: "City", filled: true }), ann)).toMatchObject({ rows: [], kept: ["Country", "City"] });
    expect(planFill(form({ ...country, preset: 1 }), ann)).toMatchObject({ rows: [], kept: ["Country"] });
  });
});

describe("the page's answer", () => {
  it("is checked: wrong shapes are dropped and long or invisible text is cut", () => {
    for (const bad of [null, "x", {}, { url: 1, fields: [] }, { url: "x" }]) expect(readPageForm(bad)).toBeNull();
    const read = readPageForm({ url: "https://x.example/", lang: "EN-gb", at: 99999, fields: [null, { key: "a", tag: "div" }, { key: "", tag: "input" }, { key: "b", tag: "input", label: `Em\u202eail${"x".repeat(999)}`, seen: 1, options: "no" }, { key: "b", tag: "input" }] });
    expect(read).toMatchObject({ lang: "en", at: -1 });
    expect(read?.fields).toHaveLength(1);
    // What the page does not say plainly counts against filling.
    expect(read?.fields[0]).toMatchObject({ filled: true, seen: false, options: [] });
    expect(read?.fields[0]?.label).toHaveLength(120);
    expect(read?.fields[0]?.label.startsWith("Emailx")).toBe(true);
  });
});
