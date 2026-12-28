// biome-ignore-all lint/suspicious/noTemplateCurlyInString: pieces of the app's own script, whose template literals run there
// An app about the person's own things, from what they want to note down (docs/design/builder-from-sheet.md): a name, what one of
// them is called, and its fields. `ownApp` works out which views those fields are good for and writes the same spec a ready-made app
// has (spec.ts), so compose.ts draws it and a later change by asking knows what it is.
//
//   composeApp(ownApp({ name: "Members", one: "member", fields: [{ label: "Name", type: "text" }, { label: "Renewal", type: "date" }] }))
//
// The person's words stay as they wrote them, in any script: a field's key is made safe, and its label is kept beside it.
// Pure: no DOM, no Preact.
import { DESCRIPTION_MAX } from "../app/format";
import { MAX_NAME } from "../draftCreate";
import { kindOf } from "../app/recordKinds";
import { type FieldType, readField, RECORD_LIMITS } from "../app/records";
import { HUE, type Js, js, type ReadySpec, type ReadyView } from "./spec";

/** What a field can be. A link needs a second table, so it is not one of them. */
export type OwnType = Exclude<FieldType, "link"> | "files";

export interface OwnField {
  label: string;
  type: OwnType;
  /** `choice`: its words, in order. The first is what a new one gets. */
  options?: readonly string[];
  /** `record`: what it finds in other apps (core/app/recordKinds.ts). Absent: what its label says. */
  kind?: string;
  required?: boolean;
  /** No two have the same: a member number. */
  unique?: boolean;
  /** `number`: false when adding them up says nothing (a year, an age, a mark). Absent: judged by its label. */
  sum?: boolean;
}

export interface OwnApp {
  name: string;
  /** What one of them is called: "member". */
  one: string;
  many?: string;
  fields: readonly OwnField[];
  /** The label of the field that names one of them. Absent: the best one is found. */
  title?: string;
  /** A symbol (core/appIcon.ts). */
  icon?: string;
  /** "#rrggbb". */
  accent?: string;
}

// ---- words ---------------------------------------------------------------------------------------------

/** One line that is safe as a name in the page: no control characters, no angle brackets, no quotes or backslashes. */
const line = (s: string, max: number) =>
  // biome-ignore lint/suspicious/noControlCharactersInRegex: they are what is taken out
  s.normalize("NFC").replace(/[\u0000-\u001f\u007f<>\\"`\u2028\u2029]+/g, " ").replace(/\s+/g, " ").trim().slice(0, max).trim();

/** A choice as the app keeps it. A word from outside goes through this too before it is compared (core/fromSheet.ts). */
export const ownOption = (s: string): string => line(s.replace(/\|/g, "/"), 60).replace(/[\s!]+$/, "");

const ASCII = /^[a-z][a-z ]*$/i;
/** "member" to "members", for English words. Another language keeps its word: a wrong ending reads worse than none. */
export function plural(one: string): string {
  if (!ASCII.test(one)) return one;
  if (/(person)$/i.test(one)) return one.replace(/person$/i, "people");
  if (/[^aeiou]y$/i.test(one)) return `${one.slice(0, -1)}ies`;
  return /(?:s|x|z|ch|sh)$/i.test(one) ? `${one}es` : `${one}s`;
}

/** A field's key: "Due date" is dueDate. "" when nothing of the label can be one. */
function keyOf(label: string): string {
  const parts = label.normalize("NFKD").replace(/[\u0300-\u036f'’]/g, "").replace(/([a-z])([A-Z])/g, "$1 $2").split(/[^A-Za-z0-9]+/).filter(Boolean);
  const key = parts.map((p, i) => (i === 0 ? p.toLowerCase() : p.charAt(0).toUpperCase() + p.slice(1).toLowerCase())).join("").replace(/^\d+/, "").slice(0, 28);
  // Mostly another script: what is left of it ("№ 2" is "2") says nothing.
  const letters = label.match(/\p{L}/gu)?.length ?? 0;
  return key.length * 2 >= letters && key ? key.charAt(0).toLowerCase() + key.slice(1) : "";
}
/** "dueDate" as the app would read it by itself: "Due date". */
const reads = (key: string) => {
  const w = key.replace(/([a-z0-9])([A-Z])/g, "$1 $2").toLowerCase();
  return w.charAt(0).toUpperCase() + w.slice(1);
};
/** Names Mini gives a shared record. */
const KEPT = /^(?:addedby|addedbyid|mine)$/i;

const has = (words: string) => new RegExp(`(?:^|[^\\p{L}])(?:${words})(?:[^\\p{L}]|$)`, "iu");
/** What a label or a choice is about, in the languages Mini's users write most. Not found: the app still has every field, only fewer extras. */
const IS = {
  name: has("name|full name|title|item|product|task|subject|what|nombre|nom|naam|nome|bezeichnung|artikel|produit|producto|titre|título|titel|ad|adı|имя|название|नाम|名前|名称|姓名|الاسم"),
  code: has("id|no|nr|num|number|nummer|code|sku|ref|reference|phone|mobile|tel|telephone|telefon|téléphone|teléfono|fax|zip|postcode|plz|编号|番号"),
  status: has("status|state|stage|progress|phase|step|estado|etapa|fase|état|etat|statut|étape|stand|stato|staat|durum|aşama|статус|этап|स्थिति|状态|狀態|ステータス|状態|الحالة|상태"),
  due: has("due|due back|deadline|renew\\w*|next|expir\\w*|expiry|valid until|return by|follow[- ]?up|service due|pay by|fällig\\w*|frist|ablauf\\w*|échéance|expiration|prochain\\w*|vence|vencimiento|vencimento|próxim\\w*|scadenza|prossim\\w*|vervaldatum|son tarih|bitiş|срок|मियाद|期限|到期|截止|마감"),
  money: has("price|amount|cost|total|value|fee|paid|budget|salary|revenue|sales|income|spent|balance|preis|betrag|kosten|summe|umsatz|prix|montant|coût|precio|importe|monto|coste?|preço|valor|prezzo|importo|bedrag|prijs|fiyat|tutar|цена|сумма|कीमत|राशि|金额|价格|価格|金額|السعر|المبلغ|가격|금액"),
  each: has("price|unit price|unit cost|preis|stückpreis|prix|precio|preço|prezzo|prijs|fiyat|цена|कीमत|价格|价格|単価|価格|السعر|가격"),
  amount: has("quantity|qty|count|stock|units|pieces|hours|minutes|km|miles|kg|anzahl|menge|stück|bestand|stunden|quantité|stock|cantidad|horas|quantidade|quantità|aantal|adet|miktar|количество|मात्रा|数量|수량|الكمية"),
  loose: has("year|age|rating|score|mark|grade|rank|floor|room|size|percent|rate|week|month|number|no|nr|lat|latitude|lng|longitude|jahr|alter|année|âge|note|año|edad|ano|idade|anno|età|jaar|leeftijd|yıl|yaş|год|возраст|वर्ष|年|年齢|年龄"),
  done: has("done|complete|completed|finished|closed|paid|returned|delivered|packed|received|erledigt|bezahlt|fertig|terminé|fini|payé|hecho|pagado|feito|pago|fatto|pagato|klaar|betaald|tamam|ödendi|готово|оплачено|पूरा|完成|完了|済|완료"),
  over: has("done|closed|complete|completed|finished|paid|won|lost|left|expired|cancelled|canceled|returned|sold|resolved|archived|delivered|past|inactive|former|published|erledigt|abgeschlossen|bezahlt|fertig|storniert|terminé|terminée|payé|annulé|fermé|hecho|cerrado|pagado|cancelado|terminado|concluído|pago|fechado|fatto|chiuso|pagato|klaar|betaald|gesloten|tamamlandı|bitti|kapalı|готово|закрыто|оплачено|पूरा|完成|已完成|完了|完成済み|완료"),
  lost: has("lost|left|expired|cancelled|canceled|closed|archived|past|inactive|former|no|storniert|annulé|cancelado|cancelada|annullato|geannuleerd|iptal|отменено|取消|キャンセル|已取消|취소"),
  begins: has("new|open|to do|todo|planned|not started|asked|requested|idea|offen|neu|geplant|nouveau|à faire|ouvert|nuevo|pendiente|abierto|novo|aberto|nuovo|aperto|nieuw|yeni|açık|новый|открыт|नया|新規|未着手|待办|신규"),
  hot: has("urgent|high|late|overdue|problem|blocked|broken|critical|out of stock|dringend|hoch|überfällig|haute|en retard|urgente|alta|atrasado|acil|срочно|紧急|緊急|高"),
  wait: has("waiting|pending|on hold|paused|low|wartet|wartend|en attente|pendiente|en espera|in attesa|wacht|bekliyor|ожидание|待機|等待|保留"),
  hands: has("who|owner|assignee|assigned to|responsible|zuständig|bearbeiter|responsable|encargado|responsável|incaricato|verantwoordelijk|sorumlu|ответственный|担当|担当者|负责人|담당자"),
  people: has("name|names|contact|person|supplier|vendor|employee|staff|lieferant|mitarbeiter|fournisseur|proveedor|fornecedor|fornitore|leverancier|tedarikçi|поставщик|供应商|仕入先|by|customer|client|company|manager|driver|teacher|student|patient|tenant|guest|kunde|firma|fahrer|client|société|cliente|empresa|klant|müşteri|клиент|компания|ग्राहक|顧客|客户|고객"),
  person: has("who|owner|assignee|assigned to|responsible|person|contact|by|company|client|customer|team|place|location|where|room|ort|firma|zuständig|responsable|lieu|société|empresa|lugar|cliente|verantwoordelijk|ответственный|担当|负责人"),
} as const;

const ICONS: readonly (readonly [RegExp, string])[] = [
  [has("members?|people|contacts?|team|staff|guests?|students?|volunteers?|players?|mitglieder|kontakte|personas|membres"), "users"],
  [has("customers?|clients?|leads?|kunden|clientes"), "deal"],
  [has("stock|inventory|parts?|products?|items?|assets?|equipment|lager|inventar|bestand|artikel|inventario"), "box"],
  [has("jobs?|work orders?|repairs?|maintenance|service|aufträge"), "tools"],
  [has("tasks?|to ?do|projects?|aufgaben|projekte|tareas"), "tasks"],
  [has("expenses?|invoices?|bills?|payments?|receipts?|rechnungen|ausgaben|facturas?|dépenses"), "receipt"],
  [has("budget|money|accounts?"), "wallet"],
  [has("orders?|sales|shopping|bestellungen|pedidos"), "cart"],
  [has("events?|bookings?|schedule|rota|shifts?|appointments?|termine"), "cal"],
  [has("cars?|vehicles?|fleet|fahrzeuge"), "car"], [has("books?|library|reading|bücher"), "book"], [has("plants?|garden|pflanzen"), "plant"],
  [has("pets?|animals?|dogs?|cats?|tiere"), "pet"], [has("recipes?|menu|food|meals?|rezepte"), "food"], [has("rooms?|houses?|flats?|properties|rentals?|tenants?"), "home"],
];
// style-ok: the colours of the apps that are made, not Builder's look
const COLOURS = ["#6d4fd8", "#c2410c", "#0e7490", "#15803d", "#1d63d8", "#a21caf", "#0b7069", "#4338ca"] as const;

// ---- the fields ------------------------------------------------------------------------------------------

export interface OwnKey extends OwnField {
  /** Its name in the table. */
  key: string;
}

/** The fields as the app keeps them, in the order given: keys made safe and unique, two of the same name told apart, 30 at most. */
export function ownFields(fields: readonly OwnField[]): OwnKey[] {
  const keys = new Set<string>();
  const labels = new Set<string>();
  return fields.slice(0, RECORD_LIMITS.fields).map((f, i) => {
    const said = line(f.label, 60) || `Column ${i + 1}`;
    let label = said;
    for (let n = 2; labels.has(label.toLowerCase()); n++) label = `${said} ${n}`;
    labels.add(label.toLowerCase());
    const base = keyOf(label) || `field${i + 1}`;
    let key = KEPT.test(base) || typeof readField("t", base, "text") === "string" ? `${base}Value` : base;
    for (let n = 2; keys.has(key.toLowerCase()); n++) key = `${base}${n}`;
    keys.add(key.toLowerCase());
    let { type } = f;
    const options = type === "choice" ? [...new Map((f.options ?? []).map(ownOption).filter(Boolean).map((o) => [o.toLowerCase(), o])).values()] : undefined;
    // A choice needs something to choose between, and no more than fits.
    if (options && (options.length < 2 || options.length > RECORD_LIMITS.options)) type = "text";
    // One that says nothing a record could be is kept as words.
    const kind = type === "record" ? kindOf(f.kind || f.label) : "";
    if (type === "record" && !kind) type = "text";
    return { ...f, label, key, type, kind: kind || undefined, ...(type === "choice" ? { options } : { options: undefined }) };
  });
}

const NAMES: readonly OwnType[] = ["text", "email", "url", "choice"];
/** The field that names one of them: one that is called so, else the first with words in it, which is made one when there is none. */
function titleOf(all: OwnKey[], wanted?: string): OwnKey {
  const asked = wanted === undefined ? undefined : all.find((f) => f.label.toLowerCase() === line(wanted, 60).toLowerCase());
  if (asked && NAMES.includes(asked.type)) return asked;
  const texts = all.filter((f) => f.type === "text");
  const names = texts.filter((f) => !IS.code.test(f.label));
  const found = asked ?? names.find((f) => IS.name.test(f.label)) ?? names.find((f) => f.required) ?? names[0] ?? texts[0] ?? all.find((f) => NAMES.includes(f.type)) ?? all.find((f) => f.type === "long") ?? (all[0] as OwnKey);
  if (!NAMES.includes(found.type)) found.type = "text";
  return found;
}

/** A field as the declaration in the page has it: "choice: New | Done". */
const declared = (f: OwnKey, title: OwnKey) => {
  const must = f.required || (f === title && f.required !== false && f.type !== "choice") ? "!" : "";
  if (f.type === "choice") return `choice: ${(f.options ?? []).join(" | ")}`;
  if (f.type === "record") return `record${must}: ${f.kind}`;
  return `${f.type}${f.type === "file" || f.type === "files" || f.type === "yesno" ? "" : must}${f.unique && ["text", "number", "date", "datetime", "email", "url"].includes(f.type) ? " unique" : ""}`;
};

/** The words of a status in the order work goes: what begins first, what is over last, the rest as they came. */
export const inOrder = (options: readonly string[]): string[] => {
  const at = (o: string) => (IS.begins.test(o) ? 0 : IS.over.test(o) ? 2 : 1);
  return [...options].sort((a, b) => at(a) - at(b));
};
/** Whether a field names people or companies. Their names belong in the records, not among the words of a choice, which are part of the app. */
export const namesPeople = (label: string): boolean => IS.hands.test(label) || IS.people.test(label);
export const isStatus = (label: string, options: readonly string[]): boolean =>
  options.length <= 8 && (IS.status.test(label) || (options.some((o) => IS.over.test(o)) && options.some((o) => IS.begins.test(o) || IS.wait.test(o))));

// ---- the app -----------------------------------------------------------------------------------------------

const J = JSON.stringify;
const capital = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

/** The spec of an app about the person's own things. Throws a sentence when there is no field at all. */
export function ownApp(app: OwnApp): ReadySpec {
  const all = ownFields(app.fields);
  if (all.length === 0) throw new Error("An app needs at least one thing to note down.");
  const name = line(app.name, MAX_NAME) || "My app";
  const one = line(app.one, 40) || "record";
  const many = line(app.many ?? "", 40) || plural(one);
  const title = titleOf(all, app.title);
  const rest = all.filter((f) => f !== title);
  // A table's name is kept in small letters (records.ts `readTables`), so "House plants" is houseplants everywhere.
  const table = keyOf(many) && !/^\d/.test(keyOf(many)) ? keyOf(many).slice(0, 24).toLowerCase() : "records";
  const own = `own(${J(table)})`;

  const choices = rest.filter((f) => f.type === "choice");
  const status = choices.find((f) => isStatus(f.label, f.options ?? []));
  const done = status ? undefined : rest.find((f) => f.type === "yesno" && IS.done.test(f.label));
  const over = (status?.options ?? []).filter((o) => IS.over.test(o));
  const hasOver = over.length > 0 || done !== undefined;
  const numbers = all.filter((f) => f.type === "number");
  const adds = new Set(numbers.filter((f) => f.sum ?? (IS.money.test(f.label) || IS.amount.test(f.label) || !IS.loose.test(f.label))));
  const sums = [...adds];
  // The price of one, beside how many there are, says nothing added up: then it is how many.
  const money = sums.find((f) => IS.money.test(f.label));
  const amount = sums.find((f) => IS.amount.test(f.label));
  const number = (money && amount && IS.each.test(money.label) ? amount : money) ?? amount ?? sums[0];
  const dates = rest.filter((f) => f.type === "date" || f.type === "datetime");
  const due = dates.find((f) => IS.due.test(f.label));
  const date = due ?? dates[0];
  const part = choices.find((f) => f !== status) ?? status;
  // What stands under a name in a list: who or where first, then the first other short words.
  const texts = rest.filter((f) => f.type === "text"), records = rest.filter((f) => f.type === "record");
  const words = (f: OwnKey) => (f.type === "record" ? `r.${f.key}?.name` : `r.${f.key}`);
  const under = [...records, ...texts.filter((f) => IS.person.test(f.label)), ...texts.filter((f) => !IS.person.test(f.label))].slice(0, 2);
  const tag = status ?? choices[0];
  const byTitle = js("inOrder");

  const day = (f: OwnKey) => (f.type === "datetime" ? `(r.${f.key} || "").slice(0, 10)` : `r.${f.key}`);
  const search = js(`(r) => [${all.filter((f) => !["number", "yesno", "file", "files"].includes(f.type)).map((f) => (f.type === "list" ? `...r.${f.key}` : f.type === "date" ? `dateWords(r.${f.key})` : words(f))).join(", ")}]`);
  // Up to three filters: the choices, then who has it.
  const picks = [...choices, ...rest.filter((f) => f.type === "text" && IS.hands.test(f.label))].slice(0, 3);
  const filters = Object.fromEntries(picks.map((f) => [f.label, js(`(r) => r.${f.key}`)]));
  const order = Object.fromEntries(choices.slice(0, 3).map((f) => [f.label, f.options ?? []]));
  const nothing = (words: string): readonly [string, string] => [`No ${many} yet`, words];
  const first = `Add the first ${one}, and it shows here.`;

  const views: Record<string, ReadyView> = {
    all: {
      kind: "list", label: capital(many), about: `every ${one}, with search${picks.length ? ` and a filter by ${picks.map((f) => f.label).join(", ")}` : ""}`, table, search,
      ...(picks.length ? { filters, order } : {}), sort: hasOver ? js("(a, b) => isOver(a) - isOver(b) || inOrder(a, b)") : byTitle, empty: nothing(first),
    },
  };
  if (status) views.board = {
    kind: "board", label: "Board", about: `every ${one} by ${status.label}; drag one to move it`, table, by: status.key, sort: date ? js(`byDate(${J(date.key)})`) : byTitle,
    sub: js(`(r) => line(${[...under.slice(0, 1).map(words), ...(due ? [`soon(r) && nearWords(${day(due)})`] : [])].join(", ") || '""'})`), empty: nothing(first),
  };
  if (due) views.soon = {
    kind: "list", label: "Coming up", about: `${many} with a date under ${due.label} that is near or just past`, table, keep: js("soon"), search, sort: js(`byDate(${J(due.key)})`), group: js(`(r) => dueGroup(${day(due)})`),
    empty: ["Nothing coming up", `A ${one} shows here from 30 days before its date under ${due.label}.`],
  };
  if (date && !(due && status && number)) views.calendar = {
    kind: "month", label: "Calendar", about: `${many} on a calendar by ${date.label}; press a day to add one`, table, date: date.key,
    day: js(`(date) => ({ ${date.key}: ${date.type === "datetime" ? "`${date}T09:00`" : "date"} })`),
  };
  if (number && (part || date)) {
    const charts = [
      ...(part ? [`{ label: ${J(`${number.label} by ${part.label}`)}, kind: "bars", format: numberWords, rows: totals(${J(part.key)}, keeps(MAIN).words(${J(part.key)})), empty: "Nothing to add up yet." }`] : []),
      ...(date ? [`{ label: ${J(`${number.label} by month`)}, kind: "bars", format: numberWords, rows: months(), empty: "Nothing to add up yet." }`] : []),
    ];
    views.summary = {
      kind: "summary", label: "Summary", about: `the total of ${number.label}${part ? `, by ${part.label}` : ""}${date ? ", and by month" : ""}`, table,
      of: js(`() => {
      const all = rows(MAIN);
      const known = all.filter((r) => r.${number.key} !== null);
      return {
        figures: [
          [${J(`Total ${number.label}`)}, numberWords(sum(all)), counted(all.length, ${J(one)}, ${J(many)})],
          ["Average", known.length ? numberWords(sum(all) / known.length) : "0", ${J(`for each ${one}`)}],
        ],
        charts: [${charts.join(", ")}],
      };
    }`),
    };
  }

  const helpers = [
    "const counted = (n, one, many) => `${n.toLocaleString()} ${n === 1 ? one : many}`;",
    `/** From A to Z, and 2 before 10. */\nconst letters = new Intl.Collator(undefined, { numeric: true });\nconst inOrder = (a, b) => letters.compare(a.${title.key}, b.${title.key});`,
    ...(numbers.length ? ["/** A number as a person writes it: 1,234.5. */\nconst numberWords = (n) => (n === null ? \"\" : new Intl.NumberFormat(undefined, { maximumFractionDigits: 2 }).format(n));"] : []),
    ...(hasOver ? [`const isOver = (r) => ${done ? `r.${done.key}` : `${J(over)}.includes(r.${status?.key})`};`] : []),
    ...(due ? [`/** Near, or past for less than 30 days. */\nconst soon = (r) => { const day = ${day(due)}; return !!day && Math.abs(daysTo(day)) <= 30${hasOver ? " && !isOver(r)" : ""}; };`] : []),
    ...(views.summary && number ? [`const sum = (records) => records.reduce((n, r) => n + (r.${number.key} || 0), 0);`] : []),
    ...(views.summary && part ? ["/** The sum for each word of a choice, the largest first. */\nconst totals = (field, words) => words.map((w) => ({ label: w, value: sum(rows(MAIN).filter((r) => r[field] === w)) })).filter((x) => x.value > 0).sort((a, b) => b.value - a.value);"] : []),
    ...(views.summary && date ? [`/** The sum of each of the last 12 months that has one. */
function months() {
  const by = new Map();
  for (const r of rows(MAIN)) if (r.${date.key}) by.set(r.${date.key}.slice(0, 7), (by.get(r.${date.key}.slice(0, 7)) || 0) + (r.${number?.key} || 0));
  return [...by].sort().slice(-12).map(([m, value]) => ({ label: asDate(\`\${m}-01\`).toLocaleDateString(undefined, { month: "short", year: "numeric" }), value }));
}`] : []),
  ].join("\n");

  const wide = (f: OwnKey) => f.type === "long" || f.type === "file" || f.type === "files";
  const long = rest.filter(wide);
  const facts = rest.filter((f) => !wide(f) && f !== status);
  // A number that adds up is written as one; every other field shows as its kind does (blocks.ts `tableFields`).
  const fact = (f: OwnKey) => (adds.has(f) ? [f.key, js(`numberWords(r.${f.key})`)] as const : f.key);
  const dueSet = due ? [`counted(rows(MAIN).filter(soon).length || "nothing", "coming up", "coming up")`] : [];
  const widget: Js = due
    ? js(`(own) => {
  const next = ${own}.filter((r) => ${day(due)}${hasOver ? " && !isOver(r)" : ""} && daysTo(${day(due)}) >= -30).sort(byDate(${J(due.key)}));
  return next.length
    ? { label: ${J(due.label)}, items: next.slice(0, 6).map((r) => glance(titleOf(MAIN, r), ${under[0] ? words(under[0]) : '""'}, ${day(due)}, MAIN, r.id)) }
    : { label: ${J(due.label)}, value: "0", caption: "Nothing coming up" };
}`)
    : views.summary && number
      ? js(`(own) => {
  const all = ${own};
  return { label: ${J(`Total ${number.label}`)}, value: numberWords(sum(all)), caption: counted(all.length, ${J(one)}, ${J(many)}) };
}`)
      : js(`(own) => {
  const all = ${own}${hasOver ? ".filter((r) => !isOver(r))" : ""};
  return { label: ${J(name)}, value: String(all.length), caption: ${hasOver ? `all.length ? "still open" : "all done"` : `all.length === 1 ? ${J(one)} : ${J(many)}`} };
}`);

  // Each word of a choice in a colour of its own, by what it means where that is known. A word of two choices has none: it is changed
  // by hand beside its field only (fieldsEdit.ts `followWord`).
  const said = choices.flatMap((f) => f.options ?? []);
  const others = [HUE.blue, HUE.teal, HUE.indigo, HUE.pink, HUE.lime, HUE.orange];
  let turn = 0;
  const hueOf = (o: string) => (IS.hot.test(o) ? HUE.red : IS.lost.test(o) ? HUE.grey : IS.over.test(o) ? HUE.green : IS.wait.test(o) ? HUE.amber : IS.begins.test(o) ? HUE.violet : (others[turn++ % others.length] ?? null));
  const hues = Object.fromEntries([...new Set(said)].filter((o) => said.filter((x) => x === o).length === 1).slice(0, 24).map((o) => [o, hueOf(o)]));
  const tones: Record<string, "hot" | "wait" | "calm"> = {};
  for (const o of choices.flatMap((f) => f.options ?? [])) {
    const tone = IS.over.test(o) ? "calm" : IS.hot.test(o) ? "hot" : IS.wait.test(o) ? "wait" : undefined;
    if (tone && !(o in hues)) tones[o] = tone;
  }
  const icon = app.icon || (ICONS.find(([re]) => re.test(name) || re.test(many))?.[1] ?? "list");
  // In front of each: a person's initials, or the first letter of its name. Beside a tick: who has it.
  const hands = rest.find((f) => f.type === "text" && IS.hands.test(f.label));
  const lead = done ? hands && `face(r.${hands.key})` : icon === "users" || icon === "deal" ? `face(r.${title.key})` : `mark(r.${title.key})`;
  const colour = app.accent && /^#[0-9a-f]{6}$/i.test(app.accent) ? app.accent.toLowerCase() : COLOURS[[...name].reduce((n, c) => (n * 31 + (c.codePointAt(0) ?? 0)) >>> 0, 7) % COLOURS.length];
  const list = views.all?.label ?? "";

  return {
    id: "own", name, icon,
    description: line(`${capital(many)} with ${[title, ...rest].slice(0, 3).map((f) => f.label).join(", ")}${all.length > 3 ? " and more" : ""}`, DESCRIPTION_MAX - 1).concat("."),
    style: `${status ? "board" : views.summary ? "dashboard" : "list-detail"} ${colour} regular sans soft`,
    tables: {
      [table]: {
        one, many, title: title.key, fields: Object.fromEntries(all.map((f) => [f.key, declared(f, title)])),
        ...(all.some((f) => reads(f.key) !== f.label) ? { labels: Object.fromEntries(all.filter((f) => reads(f.key) !== f.label).map((f) => [f.key, f.label])) } : {}),
      },
    },
    main: table, views,
    show: {
      [table]: {
        ...(lead ? { lead: js(`(r) => ${lead}`) } : {}),
        ...(under.length ? { sub: js(`(r) => line(${under.map(words).join(", ")})`) } : {}),
        ...(tag ? { tag: js(`(r) => r.${tag.key}`) } : {}),
        ...(due ? { due: js(`(r) => (soon(r) ? ${day(due)} : "")`) } : {}),
        ...(number ? { side: js(`(r) => numberWords(r.${number.key})`) } : {}),
        ...(hasOver ? { done: js("(r) => isOver(r)") } : {}),
        ...(done ? { tick: js(`(r) => ({ ${done.key}: !r.${done.key} })`), tickWord: done.label } : {}),
      },
    },
    pages: { [table]: { ...(status ? { quick: [status.key] } : {}), facts: facts.map(fact), texts: long.map(fact) } },
    tones, hues,
    headline: js(`() => line(counted(rows(MAIN).length, ${J(one)}, ${J(many)})${dueSet.length ? `, ${dueSet[0]}` : ""})`),
    ...(helpers ? { helpers: js(helpers) } : {}),
    widget,
    ...(due ? { reminders: js(`(own) => ${own}.filter((r) => r.${due.key}${hasOver ? " && !isOver(r)" : ""}).map((r) => ({ date: ${day(due)}, set: r.updatedAt, text: titleOf(MAIN, r) + ${J(`: ${due.label} is today`)} }))`) } : {}),
    examples: {},
    plan: {
      who: `Someone who keeps ${many} and wants to find, change and add them quickly.`,
      features: [
        `Add, edit and remove ${many}, with Undo`, `Search ${list}${picks.length ? ` and filter by ${picks.map((f) => f.label).join(", ")}` : ""}`, `Open one to see everything about it`,
        ...(status ? [`Drag a ${one} to another ${status.label} on the board`] : []), ...(views.calendar && date ? [`See ${many} on a calendar by ${date.label}`] : []), ...(done ? [`Tick a ${one} off as ${done.label}`] : []),
      ],
      rules: [
        `${list} are in order of ${title.label}${hasOver ? ", what is over last" : ""}`, ...(due ? [`Coming up: the date under ${due.label} is at most 30 days away, or past by at most 30`] : []),
        ...(views.summary && number ? [`The total adds up ${number.label}; the average leaves out the ones with none`] : []),
      ],
      widget: due ? `the next dates under ${due.label}` : views.summary && number ? `the total of ${number.label}` : `how many ${many} there are`,
      doneWhen: [`Adding a ${one} shows it under ${list}, and searching a word of it finds it`],
    },
  };
}
