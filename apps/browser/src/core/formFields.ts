// "Fill in with my details": which of a page's fields are which detail, and what would go into each. Pure: it decides on what
// core/formFillScript.ts read, which is a page's own words and so untrusted; nothing here is ever drawn as HTML.
//
// The page's `autocomplete` is read first, as the HTML standard names the details. A field that does not say is told by its name
// and id, its label and its placeholder, in the languages of FORM_LANGUAGES. A field is refused before it is recognised: a password, a
// payment card, a one-time code, an ID number, a date of birth and a search box are never filled in, whatever else they say.
import { textsFor, type DetailSet, type FieldKind, type FieldShape } from "./formDetails";
import { matchCountry, matchRegion, matchWords, plainWords, type PageOption } from "./formPlaces";

export const FORM_LIMITS = { fields: 300, options: 400, words: 120, optionWords: 80, key: 400, ms: 400 } as const;

export interface PageField {
  /** How the page script finds the field again. */
  key: string;
  tag: "input" | "textarea" | "select";
  type: string;
  autocomplete: string;
  name: string;
  id: string;
  label: string;
  placeholder: string;
  max: number;
  /** Something is typed or chosen in it already. */
  filled: boolean;
  /** Where a person could see it. */
  seen: boolean;
  /** A list the page has not opened yet, such as the regions before a country is chosen. */
  off: boolean;
  /** Which form on the page it is part of. */
  form: number;
  options: PageOption[];
  /** For a list: the choice the page itself made before anyone touched it, or -1. */
  preset: number;
}
export interface PageForm { url: string; lang: string; fields: PageField[]; /** The form the person was last in, or -1. */ at: number }

const words = (v: unknown, max: number = FORM_LIMITS.words): string =>
  typeof v === "string" ? Array.from(v.slice(0, max * 4).replace(/\s+/g, " ").replace(/[\p{Cc}\p{Cf}]/gu, "").trim()).slice(0, max).join("") : "";
const whole = (v: unknown, max: number): number => (typeof v === "number" && Number.isInteger(v) && v >= 0 && v <= max ? v : -1);

/** The page's answer, checked again: null when it is not one. */
export function readPageForm(raw: unknown): PageForm | null {
  if (!raw || typeof raw !== "object") return null;
  const r = raw as Record<string, unknown>;
  if (typeof r.url !== "string" || !Array.isArray(r.fields)) return null;
  const fields: PageField[] = [];
  for (const f of r.fields.slice(0, FORM_LIMITS.fields) as unknown[]) {
    if (!f || typeof f !== "object") continue;
    const x = f as Record<string, unknown>;
    if (typeof x.key !== "string" || !x.key || x.key.length > FORM_LIMITS.key || (x.tag !== "input" && x.tag !== "textarea" && x.tag !== "select")) continue;
    if (fields.some((y) => y.key === x.key)) continue;
    fields.push({
      key: x.key, tag: x.tag, type: words(x.type, 20).toLowerCase(), autocomplete: words(x.autocomplete).toLowerCase(),
      name: words(x.name), id: words(x.id), label: words(x.label), placeholder: words(x.placeholder),
      max: whole(x.max, 1e6), filled: x.filled !== false, seen: x.seen === true, off: x.off === true, form: whole(x.form, FORM_LIMITS.fields),
      options: (Array.isArray(x.options) ? x.options.slice(0, FORM_LIMITS.options) : []).map((o: unknown) =>
        Array.isArray(o) ? { value: words(o[0], FORM_LIMITS.optionWords), text: words(o[1], FORM_LIMITS.optionWords) } : { value: "", text: "" }),
      preset: whole(x.preset, FORM_LIMITS.options),
    });
  }
  return { url: r.url, lang: /^[a-z]{2,3}\b/i.exec(words(r.lang, 20))?.[0].toLowerCase() ?? "", fields, at: whole(r.at, FORM_LIMITS.fields) };
}

// ---------------------------------------------------------------- what a field is

/** `never`: a kind of field Mini does not fill in, worth naming. null: not one of the details. */
export type FieldIs = FieldKind | "never" | null;

const TOKENS: Record<string, FieldKind> = {
  name: "name", "given-name": "given", "family-name": "family", email: "email", tel: "tel", "tel-national": "telNational", organization: "organization",
  "street-address": "address", "address-line1": "line1", "address-line2": "line2", "address-level2": "city", "address-level1": "region",
  "postal-code": "postcode", country: "country", "country-name": "country",
};
/** The standard's other details: named, so a field that says it is one of them is not guessed at. */
const OTHER_TOKENS = /^(honorific-|additional-name|nickname|username|organization-title|address-l|address-level|tel-|url|impp|language|sex|photo|webauthn)/;
const NEVER_TOKENS = /^(cc-|transaction-|bday|one-time-code|new-password|current-password)/;

/** A pattern over plain words. `latin` stands between word ends; `raw` is as written, for scripts that put no space between words. */
const anywhere = (latin: string, raw = "") => new RegExp(`(?:^| )(?:${latin})(?= |$)${raw ? `|${raw}` : ""}`);
/** What may follow a field's own word: "City *" is a city, "City of birth" and "Phone type" are something else. */
const TAIL = "(?: (?:[a-z]?\\d\\w*|name|number|no|code|address|id|here|etc|again|confirm|shipping|billing|delivery|home|work|mobile|(?:or|and|for|if|we|where|with|without|including|eg|to|as|on|und|oder|y|o|et|ou|e|en|of residence)(?: .*)?))*$";
const named = (latin: string, raw = "") => new RegExp(`(?:^| )(?:${latin})${TAIL}${raw ? `|${raw}` : ""}`);

const NEVER = anywhere([
  // passwords and codes
  "pass ?(word|wort|code|phrase)|passwd|pwd|contrasena|clave|mot de passe|mdp|kennwort|senha|palavra passe|wachtwoord|otp|totp|2fa|mfa|pin|pin ?code|one time (code|password)",
  "(verification|security|confirmation|auth|authentication|sms|access) code|codigo de (verificacion|verificacao|seguridad|seguranca)|code de (verification|securite)|codice di (verifica|sicurezza)|sicherheitscode|captcha",
  // cards and accounts
  "cc|cvv ?2?|cvc ?2?|csc|card( ?(number|no|num|holder|name|code|expiry))?|credit ?card|cardholder|cardnumber|ccnumber|expiry|expiration|exp (month|year|date)|tarjeta|carte (bancaire|de credit|bleue)|kreditkarte|karteninhaber|carta di credito|cartao|creditcard|kaart(nummer|houder)",
  "iban|bic|swift|sort code|routing( number)?|account (number|no)|kontonummer|numero de (compte|cuenta|conta)",
  // identity numbers
  "ssn|social security( number)?|sin number|national (id|insurance)|id (number|card)|identity (number|card)|passport|pasaporte|passeport|reisepass(nummer)?|passaporto|passaporte|paspoort(nummer)?|driv(ing|ers?) ?s? licen[cs]e|licen[cs]e (number|no)|tax (id|number)|vat|dni|nie|nif|cpf|cnpj|rfc|curp|nir|numero de securite sociale|codice fiscale|steuer ?(id|nummer)|ausweisnummer|personalausweis(nummer)?|bsn|aadhaar|pan (number|card)",
  // birth
  "dob|birth ?(day|date|month|year|place)?|birth|bday|(fecha|data) (de|di) (nacimiento|nascimento|nascita)|date de naissance|geburts(datum|tag|ort)|geboorte(datum|plaats)|age",
].join("|"), "パスワード|暗証番号|認証コード|カード番号|カード名義|セキュリティコード|生年月日|マイナンバー|密码|密碼|验证码|驗證碼|卡号|卡號|身份证|身份證|护照|出生");
const SEARCH = anywhere("search|query|keywords?|buscar|recherche|rechercher|suche|suchen|cerca|pesquisa|pesquisar|zoeken", "検索|搜索");
/** Somebody else's details, or another thing's: "Mother's maiden name", "Friend's email", "Project name". */
const NOT_MINE = anywhere([
  "user ?name|login|nick ?name|screen ?name|display ?name|user ?id|maiden|mothers?|fathers?|parents?|childs?|children|kids?|spouse|partner|friends?|emergency|next of kin|referr?(er|al|ed by)|referee|references?|colleague|supervisor|pets?|issuing|citizenship|nationality",
  "event|project|file|product|domain|website|web ?site|web address|ip|url|homepage|subject|message|comments?|coupon|promo( ?code)?|gift|voucher|discount|fax|middle|ext|extension|title|department|usuario|utilisateur|benutzer(name)?|gebruikersnaam|utente",
].join("|"), "ユーザー名|フリガナ|ふりがな|カナ|かな|用户名|用戶名");

/** Told apart in this order: a field called "address" and labelled "Email address" is an email. */
const KINDS: [FieldKind, RegExp][] = [
  ["email", named("e ?mail( ?(address|adresse?))?|emailaddr(ess)?|correo( electronico)?|courriel|adresse (e ?mail|electronique)|mail|posta elettronica|indirizzo e ?mail|endereco de e ?mail", "メール|电子邮件|电子邮箱|邮箱|電子郵件")],
  ["tel", named("(tele|cell)?phone|tel|mobile|cell|cellular|phonenumber|contact number|telefono( movil| fijo)?|movil|celular|portable|numero de telephone|telefon(nummer)?|handy(nummer)?|mobil(nummer|telefon)?|rufnummer|cellulare|telefone|telemovel|telefoonnummer|telefoon|mobiel( nummer)?", "電話|携帯|电话|手机|手機")],
  ["given", named("(first|given|fore) ?names?|fname|f name|name first|(primer )?nombre de pila|prenoms?|vorname|nome proprio|primeiro nome|voornaam", "^first$|^名$|お?名前 名$|名字$")],
  ["family", named("(last|family) ?names?|surname|sur name|lname|l name|name last|(primer )?apellidos?|nom de famille|nachname|familienname|zuname|cognome|sobrenome|apelido|achternaam|familienaam", "^last$|姓$|^姓|苗字")],
  ["postcode", named("(postal|post|zip)( ?code)?|postcode|zipcode|postalcode|codigo postal|c ?p|plz|postleitzahl|cap|codice postale|cep", "郵便番号|邮编|邮政编码|郵遞區號")],
  ["organization", named("company|companyname|organi[sz]ation|business|employer|firm|(nombre de (la )?)?empresa|razon social|(nom de l )?entreprise|societe|firma|firmenname|unternehmen|azienda|societa|ragione sociale|nome da empresa|bedrijf(snaam)?|organisatie", "会社名|法人名|公司|单位名称")],
  ["country", named("country( ?(name|region|code))?|countrycode|countryname|nation|pais|pays|land|staat land|paese|nazione", "^国$|国名|国家|國家|国 地域")],
  ["region", named("states?|province|stateprovince|state province|county|region|prefecture|address ?level ?1|provincia|estado|departamento|comunidad autonoma|departement|bundesland|regione|provincie", "都道府県|省份|^省$|省 市|州$")],
  ["city", named("city|town|suburb|locality|address ?level ?2|post town|ciudad|localidad|municipio|poblacion|ville|commune|stadt|ort|wohnort|citta|comune|localita|cidade|plaats|woonplaats|stad", "市区町村|市町村|城市")],
  ["line2", named("(address|addr|street|adresse?|direccion|indirizzo|endereco|adres)( ?(line|address|ligne|linea|linha|zeile|regel))? ?(2|two)|line ?2|apt|apartment|suite|unit|flat|building|floor|apto|apartamento|piso|complement( d adresse)?|complemento|appartement|adresszusatz|interno|toevoeging", "建物名|マンション|楼栋")],
  ["line1", named("(address|addr|street|adresse?|direccion|indirizzo|endereco|adres)( ?(line|address|ligne|linea|linha|zeile|regel))? ?(1|one)|line ?1", "番地")],
  ["address", /(?:^| )(?:address|streetaddress|street|addr|direccion( postal)?|calle|domicilio|adresse( postale)?|rue|strasse|anschrift|indirizzo|via|morada|endereco|rua|logradouro|adres|straat(naam)?)(?: (?:name|line|number|no|nr|nummer|here|shipping|billing|delivery|home|work|(?:and|or|und|y|et|e|en|for|we)(?: .*)?))*$|住所|地址/],
];
/** "Name" alone is a person's; beside other words it is something else's ("Room name"), so it has to be all there is. */
const NAME = /^((your|full|contact|recipient|billing|shipping|delivery|legal|complete|person|first and last|last and first) ?)*(names?)( ?(first and last|in full))?$|^nombre( completo| y apellidos?)?$|^nom( complet| et prenom)?$|^(vollstandiger |ihr )?name$|^vor und nachname$|^nome( completo| e cognome)?$|^(volledige )?naam$|^(お名前|氏名|名前|姓名)$/;
/** A part of a phone number, which the saved one is not split into. */
const PHONE_PART = /(^| )(phone|tel|telephone|mobile|cell|telefono?|telefone)( number)? (country|area|prefix|code|type)( |$)|^(area|dial|dialing|dialling) code$|vorwahl|indicatif|prefijo|prefisso/;
/** Words a form puts round a field's own: "customer[address][city]", "City *", "Phone (optional)". */
const AROUND = /(^| )(form|input|field|txt|text|required|optional|obligatoire|requis|pflichtfeld|obligatorio|opcional|facultatif|verplicht|optioneel|customer|checkout|details|attributes|fields|必須|任意)(?= |$)/g;
/** More words than this are a question, not a field's name. */
const NAME_WORDS = 9;

/** "billingAddress1", "first_name" and "First name *" as words: billing address 1, first name, first name. */
function fieldWords(s: string): string {
  return plainWords(s.replace(/\(s\)/g, "s").replace(/([a-z])([A-Z])/g, "$1 $2").replace(/([A-Za-z])(\d)/g, "$1 $2")).replace(AROUND, " ").replace(/\s+/g, " ").trim();
}

const guess = (w: string): FieldKind | null => (NAME.test(w) ? "name" : KINDS.find(([, p]) => p.test(w))?.[0] ?? null);
const ORDER = KINDS.map(([k]) => k);

export function kindOfField(f: Pick<PageField, "tag" | "type" | "autocomplete" | "name" | "id" | "label" | "placeholder">): FieldIs {
  if (f.type === "password") return "never";
  // Dates, files, ticks and buttons are no detail. The page script leaves most of them out; this is the rule.
  if (f.tag === "input" && !["", "text", "email", "tel", "number"].includes(f.type)) return null;
  const said = [f.name, f.id, f.label, f.placeholder].map(fieldWords).filter(Boolean);
  const tokens = f.autocomplete.split(" ").filter((t) => t && t !== "webauthn");
  const token = tokens[tokens.length - 1] ?? "";
  const known = TOKENS[token];
  // In India a PIN code is a postcode; only the page's own word for it can say so.
  if (NEVER_TOKENS.test(token) || said.some((w) => NEVER.test(known === "postcode" ? w.replace(/\bpin ?code\b/, "") : w))) return "never";
  if (tokens.includes("fax") || tokens.includes("pager") || said.some((w) => SEARCH.test(w)) || f.name === "q" || f.name === "s") return null;
  let kind: FieldKind | null = known ?? null;
  if (!kind) {
    if (OTHER_TOKENS.test(token) || said.some((w) => NOT_MINE.test(w) || PHONE_PART.test(w))) return null;
    const guesses = said.filter((w) => w.split(" ").length <= NAME_WORDS).map(guess);
    kind = ORDER.find((k) => guesses.includes(k)) ?? (guesses.includes("name") ? "name" : f.type === "email" ? "email" : null);
  }
  // A list is only ever a place, a large box an address, and a field for an email or a number takes nothing else.
  if (f.tag === "select" && kind !== "country" && kind !== "region" && kind !== "city") return null;
  if (f.tag === "textarea" && kind !== "address") return null;
  if (f.type === "email" && kind !== "email") return null;
  if (f.type === "number" && kind !== "postcode" && kind !== "tel" && kind !== "telNational") return null;
  return kind;
}

/** Every field with what it is. "Nom" beside "Prénom" is the family name, and "Nombre" beside "Apellidos" the first one. */
function kindsIn(fields: readonly PageField[]): { f: PageField; kind: FieldIs }[] {
  const all = fields.map((f) => ({ f, kind: kindOfField(f) }));
  const beside = (f: PageField, k: FieldKind) => all.some((o) => o.f.form === f.form && o.kind === k);
  return all.map(({ f, kind }) => ({
    f, kind: kind !== "name" || f.autocomplete.split(" ").includes("name") ? kind
      : beside(f, "given") && !beside(f, "family") ? "family" : beside(f, "family") && !beside(f, "given") ? "given" : kind,
  }));
}

/** Whether the page has a form these details are for: at least two different ones, in sight. */
export function hasDetailFields(form: PageForm | null): boolean {
  const kinds = new Set<FieldIs>();
  for (const f of form?.fields ?? []) if (f.seen) { const k = kindOfField(f); if (k && k !== "never") kinds.add(k); }
  return kinds.size >= 2;
}

// ---------------------------------------------------------------- what would go in

export const KIND_LABELS: Record<FieldKind, string> = {
  name: "Name", given: "First name", family: "Last name", email: "Email", tel: "Phone", telNational: "Phone", organization: "Organisation", address: "Address",
  line1: "Address line 1", line2: "Address line 2", city: "City", region: "State, county or region", postcode: "Postcode", country: "Country",
};

export interface PlanRow {
  key: string;
  kind: FieldKind;
  /** What the page calls the field. */
  label: string;
  /** What will be in it. */
  shown: string;
  texts: string[];
  /** For a list: the place chosen in it. -1 while the list does not hold it yet (a region that waits for its country). */
  option?: number;
  /** What a list says now, when the page chose something by itself. */
  now?: string;
  /** In the form the person is in; a field elsewhere on the page starts without a tick. */
  main: boolean;
}
export interface FillPlan {
  rows: PlanRow[];
  /** By what the page calls them: already filled in; nothing saved for it, or not in the page's list; never filled in by Mini. */
  kept: string[]; missing: string[]; never: string[];
  /** Fields that ask for a detail where nobody can see them. */
  unseen: number;
}

const PLACE = new Set<FieldKind>(["address", "line1", "city", "postcode"]);
const labelOf = (f: PageField, kind?: FieldKind): string =>
  words((f.label || f.placeholder || (kind ? KIND_LABELS[kind] : "") || f.name || "Unnamed field").replace(/[\s*:：]+$/, ""), 60) || (kind ? KIND_LABELS[kind] : "Unnamed field");

export function planFill(form: PageForm, set: DetailSet): FillPlan {
  const plan: FillPlan = { rows: [], kept: [], missing: [], never: [], unseen: 0 };
  const known = kindsIn(form.fields);
  const mine = known.filter((k): k is { f: PageField; kind: FieldKind } => !!k.kind && k.kind !== "never");
  plan.unseen = mine.filter(({ f }) => !f.seen).length;
  const seen = mine.filter(({ f }) => f.seen);
  // The form the person was in when it asks for any detail; otherwise the one that asks for the most.
  const count = new Map<number, number>();
  for (const { f } of seen) count.set(f.form, (count.get(f.form) ?? 0) + 1);
  const main = count.has(form.at) ? form.at : [...count].sort((a, b) => b[1] - a[1])[0]?.[0];
  for (const { f, kind } of known) if (kind === "never" && f.seen && f.form === main) plan.never.push(labelOf(f));
  for (const { f, kind } of seen) {
    const label = labelOf(f, kind);
    if (f.off && kind !== "region") continue;
    if (f.filled) { plan.kept.push(label); continue; }
    const has = (...ks: FieldKind[]) => seen.some((o) => o.f.form === f.form && ks.includes(o.kind));
    const shape: FieldShape = { multiline: f.tag === "textarea", digits: f.type === "number", hasLine2: has("line2"), wholeAddress: !has("city", "postcode") };
    if (f.max > 0) shape.max = f.max;
    const row = { key: f.key, kind, label, main: f.form === main };
    if (f.tag !== "select") {
      const texts = textsFor(kind, set, shape);
      if (Array.isArray(texts)) plan.rows.push({ ...row, texts, shown: texts[0] ?? "" });
      else if (f.form === main) plan.missing.push(label);
      continue;
    }
    const texts = textsFor(kind, set);
    const option = !Array.isArray(texts) ? -1 : kind === "country" ? matchCountry(f.options, set.country, form.lang) : kind === "region" ? matchRegion(f.options, set.region, set.country) : matchWords(f.options, set.city);
    // The regions of a country often arrive once the country is chosen.
    const waits = option < 0 && kind === "region" && Array.isArray(texts) && seen.some((o) => o.kind === "country" && o.f.form === f.form && !o.f.filled) && !!set.country;
    // A page that already holds this person's address (an account page) keeps its own country and region; a page that only guessed does not.
    const guessed = f.preset >= 0 && f.preset !== option;
    if (option >= 0 && (f.preset === option || (guessed && seen.some((o) => o.f.form === f.form && o.f.filled && PLACE.has(o.kind))))) plan.kept.push(label);
    else if (option >= 0 || waits) plan.rows.push({ ...row, texts: Array.isArray(texts) ? texts : [], option, shown: f.options[option]?.text || (texts[0] ?? ""), ...(guessed ? { now: f.options[f.preset]?.text } : {}) });
    else if (f.form === main) plan.missing.push(label);
  }
  plan.rows.sort((a, b) => Number(b.main) - Number(a.main));
  return plan;
}
