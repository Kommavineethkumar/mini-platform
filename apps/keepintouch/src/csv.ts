// Tables (.csv): reading one with a column of names, and writing everything as one. Pure.
import { type Detail, type DetailKind, detailsOf, fold } from "./core";
import { type Contact, notesOf, tidy } from "./incoming";
import { everyText, fullDate, isDay, isMonthDay, MONTHS, RHYTHMS } from "./days";
import type { Whole } from "./worker";

/** Rows of cells. Reads quotes, line breaks inside them, and commas, semicolons or tabs, whichever the first row uses most. */
export function rowsOf(text: string): string[][] {
  // Excel's own first line, "sep=;", names the mark and is no row.
  const s = text.replace(/^\uFEFF/, "").replace(/^"?sep=[,;\t]"?(?:\r\n|\r|\n)/i, ""), first = s.slice(0, s.search(/[\r\n]|$/));
  const mark = [",", ";", "\t"].map((m) => [m, first.split(m).length] as const).sort((a, b) => b[1] - a[1])[0]?.[0] ?? ",";
  const rows: string[][] = [];
  let row: string[] = [], cell = "", quoted = false;
  const endCell = () => { row.push(cell.trim()); cell = ""; };
  const endRow = () => { endCell(); if (row.some(Boolean)) rows.push(row); row = []; };
  for (let i = 0; i < s.length; i++) {
    const c = s[i] ?? "";
    if (quoted) { if (c !== '"') cell += c; else if (s[i + 1] === '"') { cell += c; i++; } else quoted = false; }
    else if (c === '"' && !cell.trim()) { quoted = true; cell = ""; }
    else if (c === mark) endCell();
    else if (c === "\n" || c === "\r") { if (c === "\r" && s[i + 1] === "\n") i++; endRow(); }
    else cell += c;
  }
  endRow();
  return rows;
}

const COLUMNS = {
  name: ["name", "fullname", "displayname", "contact", "contactname", "person", "who"],
  first: ["firstname", "givenname", "first", "forename"], middle: ["middlename", "additionalname"], last: ["lastname", "familyname", "surname", "last"],
  birthday: ["birthday", "birthdate", "dateofbirth", "birthdayanddate", "dob", "bday", "born"],
  phone: ["phone", "phonenumber", "mobile", "mobilephone", "mobilenumber", "cell", "cellphone", "telephone", "tel", "phone1value", "primaryphone", "homephone"],
  email: ["email", "emailaddress", "mail", "email1value", "primaryemail"], address: ["address", "homeaddress", "postaladdress", "address1formatted"],
  circles: ["circles", "circle", "groups", "group", "labels", "label", "groupmembership", "categories", "category"],
  how: ["howyouknowthem"], every: ["howoftentotalk"], notes: ["worthremembering", "notes", "note", "comments"],
  talked: ["lasttalked", "lastcontact", "lastcontacted"], dates: ["otherdates"], gifts: ["giftideas"], promises: ["promises"], talks: ["talks"],
} as const;
type Column = keyof typeof COLUMNS;
/** The headings of Outlook and others in German, French, Spanish, Portuguese, Italian and Dutch, without accents, as the English ones above. Only for a heading that is none of those. */
const ELSEWHERE = new Map(([
  ["name", "nom nombre nome naam nomcomplet nombrecompleto nomecompleto vollstandigername volledigenaam"], ["firstname", "vorname prenom primernombre primeironome voornaam"], ["lastname", "nachname familienname nomdefamille apellido apellidos sobrenome apelido cognome achternaam"],
  ["birthday", "geburtstag geburtsdatum anniversaire datedenaissance cumpleanos fechadenacimiento aniversario datadenascimento compleanno datadinascita verjaardag geboortedatum"],
  ["mobilephone", "handy handynummer mobil mobiltelefon mobilnummer telephonemobile telephoneportable telefonomovil movil celular telemovel cellulare mobiel mobielnummer"],
  ["homephone", "telefonprivat telephonedomicile telefonoparticular telefoneresidencial telefonoabitazione telefoonthuis"], ["businessphone", "telefongeschaftlich telefondienstlich telephonebureau telefonodeltrabajo telefonecomercial telefonoufficio telefoonwerk"],
  ["phone", "telefon telefonnummer telephone telefono telefone telefoon telefoonnummer"], ["email", "emailadresse adressedemessagerie courriel correoelectronico correo postaelettronica indirizzodipostaelettronica mailadresse"],
  ["address", "adresse anschrift direccion endereco morada indirizzo adres"], ["notes", "notizen notiz bemerkungen remarques notas note notities"], ["categories", "kategorien kategorie gruppen categorie categorias etiquetas"],
] as const).flatMap(([english, words]) => words.split(" ").map((w) => [w, english] as const)));
/** What a column of numbers or addresses says about them by its name, in tables from Outlook and phones. */
const LABELS: Record<DetailKind, Record<string, readonly string[]>> = {
  phone: { mobile: ["mobile", "mobilephone", "mobilenumber", "cell", "cellphone"], home: ["homephone", "homephone2"], work: ["workphone", "businessphone", "businessphone2"], main: ["companymainphone"], "work fax": ["businessfax"], "home fax": ["homefax"], pager: ["pager"], "": ["otherphone"] },
  email: { home: ["homeemail", "personalemail"], work: ["workemail", "businessemail"], "": ["email2address", "email3address"] },
};
/** The app's own columns for a label and for the others, one on each line: "work: +49 30 1". */
const OWN: Record<DetailKind, { label: string; others: string }> = { phone: { label: "phonelabel", others: "otherphones" }, email: { label: "emaillabel", others: "otheremails" } };
const DETAIL_LINE = /^([^:]*): (.*)$/;
/** Google's own words for a label may have a star in front, and "Other" says nothing. */
const labelIn = (s: string): string => { const l = s.replace(/^\*\s*/, "").trim(); return /^other$/i.test(l) ? "" : l; };
const plain = (s: string): string => s.toLowerCase().replace(/[^\p{L}\p{N}]/gu, "");

/** `14/03/1986` can be read in two ways; which one a whole file means is settled by the first day past the 12th in it. */
const NUMBERS = /^(\d{1,2})[/.\- ](\d{1,2})(?:[/.\- ](\d{4}|\d{2}))?\.?$/;
const pad = (s: string | number): string => String(s).padStart(2, "0");
function fullYear(y: string, today: string): string { return y.length === 4 ? y : `${Number(y) > Number(today.slice(2, 4)) ? 19 : 20}${y}`; }

/** A date as people write it in a table, as the app keeps it. Undefined when it is not one. */
export function looseDate(text: string, dayFirst: boolean, today: string): string | undefined {
  // A spreadsheet's long date has the day of the week in front: "Friday, March 14, 1986".
  const s = text.trim().replace(/^--/, "").replace(/^(?:mon|tue|wed|thu|fri|sat|sun)[a-z]*\.?,? +(?=\S)/i, ""), iso = /^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})(?:[T ].*)?$/.exec(s), n = NUMBERS.exec(s);
  // A name for the month, before or after the day: "14 March 1986", "Mar 14".
  const words = /^(?:(\d{1,2})(?:st|nd|rd|th)?[\s.-]+(?:of )?)?(\p{L}{3,})\.?(?:[\s-]+(\d{1,2})(?:st|nd|rd|th)?(?=$|[\s,]))?(?:[\s,-]+(\d{4}))?$/u.exec(s);
  const month = words ? MONTHS.findIndex((m) => m.toLowerCase().startsWith((words[2] ?? "").toLowerCase())) + 1 : 0, day = words?.[1] ?? words?.[3];
  // "14-Mar-86": what stands after a month that has its day already is the year.
  const wordYear = words?.[4] ?? (words?.[1] && words[3]?.length === 2 ? fullYear(words[3], today) : undefined);
  const [y, md] = iso ? [iso[1], `${pad(iso[2] ?? "")}-${pad(iso[3] ?? "")}`]
    : /^\d\d-\d\d$/.test(s) && text.trim().startsWith("--") ? [undefined, s]
    : n ? [n[3] && fullYear(n[3], today), dayFirst ? `${pad(n[2] ?? "")}-${pad(n[1] ?? "")}` : `${pad(n[1] ?? "")}-${pad(n[2] ?? "")}`]
    : month && day ? [wordYear, `${pad(month)}-${pad(day)}`] : [undefined, ""];
  if (!y || y === "1604" || y === "0000") return isMonthDay(md) ? md : undefined;
  return isDay(`${y}-${md}`) ? `${y}-${md}` : undefined;
}

/** Groups in one cell, with commas between them. One that holds a mark that would part it is in quotes. */
const joinCircles = (circles: readonly string[]): string => circles.map((c) => (/[",;]|:::/.test(c) ? `"${c.replaceAll('"', '""')}"` : c)).join(", ");
const splitCircles = (cell: string): string[] =>
  (cell.match(/\s*"(?:[^"]|"")*"\s*(?=:::|[;,]|$)|:::|[;,]|(?:(?!:::)[^;,])+/g) ?? []).filter((c) => !/^(?::::|[;,])$/.test(c)).map((c) => { const t = c.trim(); return /^"(?:[^"]|"")*"$/.test(t) ? t.slice(1, -1).replaceAll('""', '"') : t; });

/** The lists in a table the app wrote itself: one entry on each line, as `writeTable` puts them. */
const linesOf = (cell: string): string[] => cell.split("\n").map((l) => l.trim()).filter(Boolean);
const DAY = "\\d{4}-\\d\\d-\\d\\d", DATE_LINE = new RegExp(`^(.*): (${DAY}|\\d\\d-\\d\\d)( \\(once\\))?$`), GIFT_LINE = new RegExp(`^(.+) \\(given (${DAY})\\)$`), PROMISE_LINE = new RegExp(`^(.+?)(?: \\(for (${DAY})\\))?(?: \\(done (${DAY})\\))?$`), TALK_LINE = new RegExp(`^(${DAY})(?:: (.*))?$`);
const datesIn = (cell: string) => linesOf(cell).flatMap((l) => { const m = DATE_LINE.exec(l); return m ? [{ title: m[1], date: m[2], yearly: !m[3] }] : []; });
const giftsIn = (cell: string) => linesOf(cell).map((l) => { const m = GIFT_LINE.exec(l); return m ? { idea: m[1], given: m[2] } : { idea: l }; });
const promisesIn = (cell: string) => linesOf(cell).map((l) => { const m = PROMISE_LINE.exec(l); return m ? { text: m[1], ...(m[2] ? { by: m[2] } : {}), ...(m[3] ? { done: m[3] } : {}) } : { text: l }; });
/** The newest is written first and kept last. */
const talksIn = (cell: string) => linesOf(cell).flatMap((l) => { const m = TALK_LINE.exec(l); return m ? [{ date: m[1], note: m[2] }] : []; }).reverse();

export interface Table {
  people: Contact[]; unnamed: number;
  /** How many birthdays were written in a way that is no day, or are still to come. They are left empty. */
  noDay: number;
  /** Set when the file's dates can be read in two ways: one of them, to show how it is read. */
  unsure?: { text: string; date: string };
  dayFirst: boolean;
}
const NO_NAMES = "This table has no column of names. Its first row should name the columns, like Name and Birthday.";

export function readTable(text: string, today: string, dayFirstChosen?: boolean, dayFirstHere = true): Table {
  const rows = rowsOf(text), said = (rows[0] ?? []).map(plain), known = new Set<string>(Object.values(COLUMNS).flat());
  const there = said.map((h) => (known.has(h) ? undefined : ELSEWHERE.get(fold(h).replace(/ß/g, "ss")))), has = (k: Column) => said.some((h, i) => (COLUMNS[k] as readonly string[]).includes(there[i] ?? h));
  // "Vorname; Name" and "Nome; Cognome": the word for a whole name is also the one for the half that has no other.
  const half = !there.some((h) => h === "firstname" || h === "lastname") ? undefined : has("first") && !has("last") ? "lastname" : has("last") && !has("first") ? "firstname" : undefined;
  const head = said.map((h, i) => { const k = there[i] ?? h; return half && k === "name" ? half : k; });
  const at = (c: Column): number[] => (COLUMNS[c] as readonly string[]).flatMap((k) => { const i = head.indexOf(k); return i < 0 ? [] : [i]; });
  if (!at("name").length && !at("first").length && !at("last").length) throw new Error(NO_NAMES);
  const cell = (row: string[], c: Column): string => at(c).map((i) => (row[i] ?? "").replace(/^'(?='*[=+\-@])/, "")).find(Boolean) ?? "";
  // A number that is kept from being counted with, ="0984", is that number.
  const under = (row: string[], i: number): string => (row[i] ?? "").replace(/^="([\d ()+./-]*)"$/, "$1").replace(/^'(?='*[=+\-@])/, "");
  /** Everybody's numbers or addresses: the first column that has one, as ever, then the others. Several in a cell stand apart as Google writes them. */
  const details = (row: string[], kind: DetailKind): Detail[] => {
    const named = Object.entries(LABELS[kind]).flatMap(([label, keys]) => keys.map((k) => [k, label] as const)), labels = new Map(named), out: Detail[] = [];
    const nth = Array.from({ length: 10 }, (_, i) => `${kind}${i + 1}value`), columns = [...(COLUMNS[kind] as readonly string[]), ...nth, ...named.map(([k]) => k)];
    for (const key of new Set(columns)) {
      const i = head.indexOf(key);
      if (i < 0) continue;
      const beside = nth.includes(key) ? [key.replace(/value$/, "label"), key.replace(/value$/, "type")].map((k) => head.indexOf(k)).find((j) => j >= 0) : key === kind ? head.indexOf(OWN[kind].label) : -1;
      const label = labels.get(key) ?? labelIn(under(row, beside ?? -1));
      for (const value of under(row, i).split(" ::: ")) if (value.trim()) out.push({ value, ...(label ? { label } : {}) });
    }
    for (const l of linesOf(under(row, head.indexOf(OWN[kind].others)))) { const m = DETAIL_LINE.exec(l); out.push(m ? { value: m[2] ?? "", ...(m[1] ? { label: m[1] } : {}) } : { value: l }); }
    return out;
  };
  const body = rows.slice(1), numbers = (["birthday", "talked"] as const).flatMap((c) => body.map((r) => NUMBERS.exec(cell(r, c)))).filter((m) => m !== null);
  const first = numbers.some((m) => Number(m[1]) > 12), second = numbers.some((m) => Number(m[2]) > 12);
  const dayFirst = dayFirstChosen ?? (first === second ? dayFirstHere : first);
  const people: Contact[] = [];
  let unnamed = 0, noDay = 0;
  for (const r of body) {
    const every = cell(r, "every").toLowerCase(), talks = talksIn(cell(r, "talks"));
    const person = tidy({
      name: cell(r, "name") || [cell(r, "first"), cell(r, "middle"), cell(r, "last")].filter(Boolean).join(" "), birthday: looseDate(cell(r, "birthday"), dayFirst, today), phones: details(r, "phone"), emails: details(r, "email"), address: cell(r, "address"),
      circles: splitCircles(cell(r, "circles")).filter((c) => !/^(\* )?(my ?contacts|starred)$/i.test(c)), how: cell(r, "how"), every: RHYTHMS.find((x) => x.text === every)?.id, notes: notesOf(cell(r, "notes")),
      dates: datesIn(cell(r, "dates")), gifts: giftsIn(cell(r, "gifts")), promises: promisesIn(cell(r, "promises")), talks: talks.length ? talks : [{ date: looseDate(cell(r, "talked"), dayFirst, today) }],
    }, today);
    if (person) people.push(person); else unnamed++;
    // Outlook writes 0/0/00 for no day.
    if (person && !person.birthday && /[1-9\p{L}]/u.test(cell(r, "birthday"))) noDay++;
  }
  const example = first === second ? numbers.find((m) => m[1] !== m[2]) : undefined, date = example && looseDate(example[0], dayFirst, today);
  return { people, unnamed, noDay, dayFirst, ...(example && date ? { unsure: { text: example[0], date } } : {}) };
}

/** A cell that a spreadsheet would run as a formula is marked as text. A phone number that starts with + is left as it is. */
const cellOf = (s: string): string => { const safe = /^'*[=@]|^'+[+-]|^[+-](?![\d (]+[\d ()-]*$)/.test(s) ? `'${s}` : s; return /[",;\n\r\t]|^\s|\s$/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe; };
const others = (p: Whole, kind: DetailKind): string => detailsOf(p, kind).slice(1).map((d) => (d.label || DETAIL_LINE.test(d.value) ? `${d.label ?? ""}: ${d.value}` : d.value)).join("\n");
export function writeTable(people: readonly Whole[]): string {
  // Only where somebody has them: a table of people with one number each has no column for others.
  const more = ([["Phone label", (p) => p.phones?.[0]?.label ?? ""], ["Other phones", (p) => others(p, "phone")], ["Email label", (p) => p.emails?.[0]?.label ?? ""], ["Other emails", (p) => others(p, "email")]] as [string, (p: Whole) => string][]).filter(([, say]) => people.some(say));
  const rows = people.map((p) => [
    p.name, p.birthday?.length === 5 ? fullDate(p.birthday) : (p.birthday ?? ""), joinCircles(p.circles ?? []), p.how ?? "", p.every ? everyText(p.every) : "", p.talks[p.talks.length - 1]?.date ?? "", p.phone ?? "", p.email ?? "", p.address ?? "",
    p.notes.map((n) => n.text).join("\n"), (p.dates ?? []).map((d) => `${d.title}: ${d.date}${d.yearly ? "" : " (once)"}`).join("\n"), p.gifts.map((g) => `${g.idea}${g.given ? ` (given ${g.given})` : ""}`).join("\n"),
    (p.promises ?? []).map((x) => `${x.text}${x.by ? ` (for ${x.by})` : ""}${x.done ? ` (done ${x.done})` : ""}`).join("\n"),
    [...p.talks].reverse().map((t) => `${t.date}${t.note ? `: ${t.note}` : ""}`).join("\n"), ...more.map(([, say]) => say(p)),
  ]);
  const head = ["Name", "Birthday", "Circles", "How you know them", "How often to talk", "Last talked", "Phone", "Email", "Address", "Worth remembering", "Other dates", "Gift ideas", "Promises", "Talks", ...more.map(([name]) => name)];
  return `\uFEFF${[head, ...rows].map((r) => r.map(cellOf).join(",")).join("\r\n")}\r\n`;
}
