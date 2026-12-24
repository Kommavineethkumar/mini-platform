// What a file from another tool is, told by what is in it and only then by its name, and which app takes it in. For the shell's
// "Bring something in". Pure: text goes in, one answer comes out. Opening files, folders and ZIPs is look.ts.
//
// This decides where a file is sent, never what is read from it: the app reads the file again with its own reader, shows its own
// preview and leaves out what it cannot use. So a wrong guess costs a press, and when the content does not settle it the answer says
// so (`sure: false`) and names the likely apps. Column names and shapes are written from memory of each tool's export.
import { columnKey, parseCsv } from "./csv";
import { clippingsIn, hypothesisRows, isClippings, readingTable, referenceFile, referencesIn, savedPagesPage } from "./readings";

export const APPS = {
  notes: "dev.mini.notes", board: "dev.mini.teamboard", vault: "dev.mini.vault", schedule: "dev.mini.schedule", spending: "dev.mini.spending",
  people: "dev.mini.keepintouch", browser: "dev.mini.browser", flashcards: "dev.mini.flashcards", cookbook: "dev.mini.cookbook",
  belongings: "dev.mini.belongings", bills: "dev.mini.bills", trips: "dev.mini.trips", sharedcosts: "dev.mini.sharedcosts", habits: "dev.mini.habits",
  chores: "dev.mini.chores", canvas: "dev.mini.canvas", reader: "dev.mini.reader", workouts: "dev.mini.workouts", watchread: "dev.mini.watchread", vehicles: "dev.mini.vehicles", files: "dev.mini.files", contacts: "dev.mini.people", articles: "dev.mini.articles", agent: "dev.mini.agent",
} as const;
/** An app by its short name here, or "restore": a backup of Mini itself, which Settings opens. */
export type Taker = keyof typeof APPS | "restore";

export interface Kind {
  /** What it is, for the person: "Trello board". Never anything the file says, except where `secret` is not set and it helps. */
  what: string;
  /** How much is in it: "43 cards". */
  amount?: string;
  /** Who takes it, the best first. Empty: nothing here does, and `note` says what to do. */
  to: Taker[];
  /** False when the content could be more than one thing. */
  sure: boolean;
  /** One line the person needs before they go on. */
  note?: string;
  /** It holds passwords or the like: nothing in it is ever shown. */
  secret?: boolean;
  /** Several of these are one thing (notes, calendars): they are brought together. */
  together?: string;
}

const word = (n: number, one: string, many = `${one}s`): string => `${n.toLocaleString("en")} ${n === 1 ? one : many}`;
export const amountOf = word;
const kind = (what: string, to: Taker | Taker[], more: Partial<Kind> = {}): Kind => ({ what, to: Array.isArray(to) ? to : [to], sure: true, ...more });

export const PASSWORD_NOTE = "Anyone who opens this file can read the passwords in it. Delete it once they are in Vault.";
const passwords = (n: number | null): Kind => kind("Saved passwords", "vault", { secret: true, note: PASSWORD_NOTE, ...(n === null ? {} : { amount: word(n, "entry", "entries") }) });
const stuck = (what: string, note: string, to: Taker[] = []): Kind => ({ what, to, sure: true, note });

export const NOTES_TOGETHER = "notes", CALENDARS_TOGETHER = "calendars", PICTURES_TOGETHER = "pictures", RECIPES_TOGETHER = "recipes", OTHER_TOGETHER = "other", HIGHLIGHTS_TOGETHER = "highlights", REFERENCES_TOGETHER = "references", CHATS_TOGETHER = "chats";

const TOOL = { readwise: "Readwise", hypothesis: "Hypothesis", instapaper: "Instapaper", pocket: "Pocket" } as const;

type Rec = Record<string, unknown>;
const rec = (v: unknown): Rec | null => (typeof v === "object" && v !== null && !Array.isArray(v) ? (v as Rec) : null);
const own = (r: Rec, key: string): unknown => (Object.hasOwn(r, key) ? r[key] : undefined);
const list = (v: unknown): unknown[] | null => (Array.isArray(v) ? v : null);
const firstRec = (v: unknown): Rec | null => rec(list(v)?.[0]);

// ------------------------------------------------------------------ chats

/** The file that holds the chats in what ChatGPT, Claude and Mini give out. A long history with ChatGPT comes in several. */
export const isChatsFile = (path: string): boolean => /^conversations(?:-\d+)?\.json$/i.test(bare(path));
/** What ChatGPT and Claude put beside it: the same chats as a page, and lists about the account. Nobody brings these in by themselves. */
export const isBesideChats = (path: string): boolean => /^(chat\.html|(users?|user_settings|projects|memories|message_feedback|model_comparisons|shared_conversations|group_chats|export_manifest)\.json)$/i.test(bare(path));

/** Chats in a list, as the Agent's own import reads them (apps/agent/src/core/chats-import.ts), or null when it is something else. */
function chatsIn(v: unknown): Kind | null {
  const chats = (list(v) ?? []).filter((x) => { const c = rec(x); return !!c && (Array.isArray(own(c, "chat_messages")) || !!rec(own(c, "mapping"))); }) as Rec[], [first] = chats;
  return first ? chatsKind(own(first, "chat_messages") === undefined ? "ChatGPT" : own(first, "mini") === 1 ? "Mini" : "Claude", chats.length) : null;
}
const chatsKind = (from: string, n?: number): Kind => kind(`Chats from ${from}`, "agent", { ...(n === undefined ? {} : { amount: word(n, "chat") }), together: CHATS_TOGETHER });
/** The same from only the beginning of a long list: the first chat's own keys. A quote inside what somebody said has a backslash before it. */
function chatsBegin(head: string): Kind | null {
  if (!/^\s*\[\s*\{/.test(head)) return null;
  if (/[^\\]"mapping"\s*:\s*\{/.test(head)) return chatsKind("ChatGPT");
  return /[^\\]"chat_messages"\s*:\s*\[/.test(head) ? chatsKind(/^\s*\[\s*\{\s*"mini"\s*:\s*1\b/.test(head) ? "Mini" : "Claude") : null;
}

// ------------------------------------------------------------------ JSON

const isRecipe = (v: unknown): boolean => {
  const r = rec(v), type = r && own(r, "@type");
  return type === "Recipe" || (Array.isArray(type) && type.includes("Recipe")) || (!!r && (Array.isArray(own(r, "recipeIngredient")) || (own(r, "ingredients") !== undefined && own(r, "directions") !== undefined)));
};
/** The recipes in a JSON value: by itself, in a list, or among other things of a page (`@graph`). */
function recipesIn(v: unknown): number {
  const r = rec(v);
  if (isRecipe(v)) return 1;
  const many = list(v) ?? (r ? list(own(r, "@graph")) ?? list(own(r, "itemListElement")) ?? list(own(r, "recipes")) : null);
  return many ? many.slice(0, 5000).filter((x) => isRecipe(x) || isRecipe(rec(x)?.item)).length : 0;
}

/** Tasks in lists, as Google Tasks and tools for Microsoft To Do write them: how many, or null when it is something else. */
function tasksIn(v: unknown): number | null {
  const r = rec(v), lists = list(v) ?? (r ? list(own(r, "lists")) ?? list(own(r, "items")) ?? list(own(r, "tasks")) : null);
  if (!lists?.length) return null;
  let n = 0, seen = false;
  for (const x of lists.slice(0, 5000)) {
    const l = rec(x), inside = l && (list(own(l, "items")) ?? list(own(l, "tasks")));
    if (inside) { seen = true; n += inside.length; }
    else if (l && typeof (own(l, "title") ?? own(l, "content") ?? own(l, "name")) === "string" && ["status", "due", "dueDate", "completed", "done", "dueDateTime"].some((k) => own(l, k) !== undefined)) { seen = true; n++; }
  }
  return seen ? n : null;
}

function kindOfJson(v: unknown, name: string): Kind | null {
  const r = rec(v), first = firstRec(v), chats = chatsIn(v);
  if (chats) return chats;
  if (r) {
    // Not how many shapes: the words in a box and the strokes of one drawing are counted another way once they are on a board.
    if (own(r, "format") === "mini.canvas.board") return kind("Board from Canvas", "canvas");
    if (own(r, "type") === "excalidraw" && Array.isArray(own(r, "elements"))) return kind("Excalidraw drawing", "canvas");
    if (Array.isArray(own(r, "cards")) && Array.isArray(own(r, "lists"))) return kind("Trello board", "board", { amount: word((own(r, "cards") as unknown[]).filter((c) => rec(c)?.closed !== true).length, "card") });
    // Bitwarden: `encrypted` stands beside the items, or alone with the locked data.
    if (typeof own(r, "encrypted") === "boolean" && (Array.isArray(own(r, "items")) || own(r, "encrypted") === true)) {
      if (own(r, "encrypted") === true) return stuck("Locked password file", "Bitwarden saved this file encrypted, and only Bitwarden can open it. Export it again there as .json or .csv, then bring that file.");
      return passwords((own(r, "items") as unknown[]).length);
    }
    const roots = own(r, "roots");
    if (rec(roots) && rec(own(rec(roots) as Rec, "bookmark_bar"))) return kind("Browser bookmarks", "browser");
    if (own(r, "type") === "text/x-moz-place-container") return kind("Browser bookmarks", "browser", { note: "From Firefox." });
    if (own(r, "sidebar") !== undefined && own(r, "sidebarSyncState") !== undefined) return kind("Tabs from Arc", "browser");
    if ((own(r, "textContent") !== undefined || own(r, "listContent") !== undefined || own(r, "attachments") !== undefined) && (own(r, "isTrashed") !== undefined || own(r, "userEditedTimestampUsec") !== undefined)) return kind("Google Keep notes", "notes", { together: NOTES_TOGETHER });
  }
  const marked = hypothesisRows(v);
  if (marked) return kind("Highlights from Hypothesis", "notes", { amount: word(marked.length, "annotation"), together: HIGHLIGHTS_TOGETHER });
  const recipes = recipesIn(v);
  if (recipes) return kind(recipes === 1 ? "Recipe" : "Recipes", "cookbook", { ...(recipes > 1 ? { amount: word(recipes, "recipe") } : {}), together: RECIPES_TOGETHER });
  if (first && typeof own(first, "number") === "number" && typeof own(first, "state") === "string" && typeof own(first, "title") === "string") return kind("GitHub issues", "board", { amount: word((v as unknown[]).length, "issue") });
  const tasks = tasksIn(v);
  if (tasks !== null) return kind(r && String(own(r, "kind") ?? "").startsWith("tasks#") ? "Google Tasks" : "Task list", "board", { amount: word(tasks, "task") });
  return /^tasks\.json$/i.test(name) ? kind("Task list", "board", { sure: false }) : null;
}

// ------------------------------------------------------------------ money

/** Money apps by columns only they have. Spending reads each of them (its own list of what the columns mean is apps/spending/src/tools.ts). */
const MONEY_APPS: readonly (readonly [name: string, columns: readonly string[]])[] = [
  ["YNAB", ["payee", "outflow", "inflow"]], ["Mint", ["originaldescription", "transactiontype", "accountname"]], ["Monarch", ["merchant", "originalstatement", "amount"]],
  ["Copilot", ["parentcategory", "excluded", "amount"]], ["Money Manager", ["category", "incomeexpense", "amount"]], ["Wallet", ["account", "refcurrencyamount", "paymenttype"]],
  ["Spendee", ["wallet", "type", "categoryname", "amount"]], ["Toshl", ["account", "expenseamount", "incomeamount"]],
];

/** What banks offer as OFX, QFX, "Money" or "Quicken". Null: neither. */
function kindOfBankFile(head: string, count: (re: RegExp) => { amount?: string }): Kind | null {
  if (/^(?:ofxheader\s*:|<\?ofx|<ofx>|<\?xml[^>]{0,200}\?>\s*(?:<\?ofx|<ofx>))/i.test(head)) return kind("Bank or card statement", "spending", count(/<STMTTRN>/gi));
  return /^!(?:type|account|option|clear)\s*:?/i.test(head) ? kind("Payments from Quicken or a bank", "spending", count(/^\^/gm)) : null;
}

// ------------------------------------------------------------------ tables

const DATE = ["date", "transactiondate", "txndate", "postingdate", "posteddate", "bookingdate", "completeddate", "starteddate", "valuedate", "buchungstag", "datum", "fecha", "data", "datadellatransazione", "dateoperation"];
const MONEY = ["amount", "amountspent", "transactionamount", "txnamount", "debit", "credit", "debitamount", "creditamount", "withdrawal", "withdrawals", "withdrawalamt", "deposit", "deposits", "depositamt", "paidout", "paidin", "moneyout", "moneyin", "betrag", "importe", "montant", "importo", "soll", "haben"];

/** What a column of passwords is called. */
const PASSWORD_KEYS = new Set(["password", "login_password", "pass", "passwd", "pwd", "passphrase", "passwords", "passwort", "kennwort", "mot de passe", "contraseña", "senha", "wachtwoord", "hasło", "пароль", "密码", "パスワード"].map(columnKey));

/** The first row that looks like the names of columns. Banks and spreadsheets put a title or an address above it. */
function headerOf(rows: readonly string[][]): { keys: string[]; at: number } {
  const known = new Set([...DATE, ...MONEY, ...PASSWORD_KEYS, "name", "title", "summary", "subject", "password", "front", "term", "question", "firstname", "givenname", "content", "habit", "item", "task", "fullname"]);
  const at = rows.slice(0, 25).findIndex((r) => r.length > 1 && r.some((c) => known.has(columnKey(c))));
  const row = at < 0 ? rows[0] ?? [] : rows[at] ?? [];
  return { keys: row.slice(0, 300).map(columnKey), at: Math.max(0, at) };
}

function kindOfTable(rows: string[][]): Kind | null {
  if (!rows.length) return null;
  const { keys, at } = headerOf(rows), n = rows.length - at - 1, set = new Set(keys);
  const any = (...names: string[]): boolean => names.some((x) => set.has(x));
  const all = (...names: string[]): boolean => names.every((x) => set.has(x));
  const starts = (...names: string[]): boolean => keys.some((k) => names.some((x) => k.startsWith(x)));
  const rowsOf = (one: string, many?: string): { amount: string } => ({ amount: word(n, one, many) });

  // Passwords first: such a file is never described by anything else in it, and one Vault cannot read goes to no other app.
  if (keys.some((k) => PASSWORD_KEYS.has(k))) {
    if (any("password", "loginpassword") && any("url", "loginuri", "website", "urls", "uri", "site", "username", "loginusername", "user", "login", "loginname", "title", "name", "account", "email")) return passwords(n);
    return { ...stuck("Passwords", "Vault can’t read this list. Export the passwords as CSV from the app they are in, then bring that file."), secret: true };
  }

  // What was read elsewhere: highlights go to Notes, a list of pages to the Browser. Instapaper's list can hold both.
  const read = readingTable(keys, (c) => rows.slice(at + 1).some((r) => r[c]?.trim()));
  if (read?.pages) return kind(`Saved pages${read.highlights ? " and highlights" : ""} from ${TOOL[read.pages]}`, read.highlights ? ["browser", "notes"] : "browser", rowsOf("page"));
  if (read?.highlights) return kind(`Highlights from ${TOOL[read.highlights]}`, "notes", { ...rowsOf("highlight"), together: HIGHLIGHTS_TOGETHER });

  // Mini's own files next, then tools by columns that only they have.
  if (all("title", "status", "boardtask")) return kind("Tasks from Board", "board", rowsOf("task"));
  if (keys.length === 2 && all("content", "createdby")) return kind("Sticky notes from FigJam", "canvas", rowsOf("note"));
  if (any("frame", "framename") && any("text", "content", "note", "sticky", "stickynote")) return kind("Sticky notes", "canvas", rowsOf("note"));
  if (all("deck", "front", "back")) return kind("Flashcards", "flashcards", rowsOf("card"));
  if (all("name", "howoften", "nextpayment")) return kind("Bills", "bills", rowsOf("bill"));
  if (all("name", "howoften", "lastdone")) return kind("Chores", "chores", rowsOf("chore"));
  if (all("date", "kind", "what", "paidby", "for", "amount")) return kind("Shared costs", "sharedcosts", rowsOf("entry", "entries"));
  if (all("date", "description", "category", "cost", "currency")) return kind("Splitwise group", "sharedcosts", rowsOf("row"));
  const app = any("date") && MONEY_APPS.find(([, columns]) => all(...columns));
  if (app) return kind(`Spending from ${app[0]}`, "spending", rowsOf("row"));
  if (all("type", "content") && any("indent", "priority")) return kind("Todoist project", "board", rowsOf("row"));
  if (all("name", "sectioncolumn") && any("taskid", "completedat")) return kind("Asana project", "board", rowsOf("task"));
  if (all("summary", "issuekey")) return kind("Jira issues", "board", rowsOf("issue"));
  if (all("id", "team", "title", "status") && any("creator", "cyclenumber", "estimate")) return kind("Linear issues", "board", rowsOf("issue"));
  if (all("position", "name", "numrepetitions", "interval")) return kind("Habits from Loop", "habits", rowsOf("habit"));
  // The last row of what Habits exports, for what only it needs.
  if (keys[0] === "date" && rows[rows.length - 1]?.[0] === "Kept by Mini") return kind("Habits", "habits", { amount: word(keys.length - 1, "habit") });
  if (all("date", "amountspent", "category")) return kind("Entries from Spending", "spending", rowsOf("entry", "entries"));
  // Fuelio and Drivvo write several tables, each under a line with its name.
  if (/^#{1,3}\s*\p{L}/u.test(rows[0]?.[0] ?? "") && rows.slice(0, 40).some((r) => r.some((c) => /^odo(?:meter)?\b/i.test(c)))) return kind("Fill-ups", "vehicles");
  if (all("entry", "fulltank")) return kind("Fill-ups and work", "vehicles", rowsOf("entry", "entries"));
  if (starts("odometer", "odo") && starts("litres", "liters", "gallons", "volume", "fuel", "kwh")) return kind("Fill-ups", "vehicles", rowsOf("row"));
  if (all("exercise", "workoutnumber")) return kind("Workouts", "workouts", rowsOf("set"));
  if (all("exercisename", "setorder")) return kind("Workouts from Strong", "workouts", rowsOf("set"));
  if (all("exercisetitle", "starttime")) return kind("Workouts from Hevy", "workouts", rowsOf("set"));
  if (all("date", "exercise") && any("reps", "weight", "weightkg", "weightkgs", "weightlbs", "distance")) return kind("Workouts", "workouts", rowsOf("set"));
  if (all("title", "list", "toldby")) return kind("Titles from Watch and read", "watchread", rowsOf("title"));
  if (all("title", "exclusiveshelf")) return kind("Books from Goodreads", "watchread", rowsOf("book"));
  if (all("name", "letterboxduri")) return kind("Films from Letterboxd", "watchread", rowsOf("film"));
  if (any("startdate") && any("subject", "title", "summary")) return kind("Calendar", "schedule", { ...rowsOf("event"), together: CALENDARS_TOGETHER });

  // An address book: a person's name, and a way to reach them or their birthday.
  const reach = starts("email", "phone", "mobile", "homephone", "businessphone", "telephone", "tel", "birthday", "birthdate", "dateofbirth", "geburtstag");
  if (reach && any("firstname", "givenname", "lastname", "familyname", "fullname", "displayname", "name", "vorname", "nachname") && !any(...MONEY)) return kind("Contacts", ["people", "contacts"], rowsOf("person", "people"));

  if (any("serialnumber", "serial", "warranty", "warrantyuntil", "warrantyexpires", "purchasedate", "purchaseprice", "boughton", "datepurchased") && any("name", "itemname", "item", "product", "productname", "assetname", "description")) return kind("List of belongings", "belongings", rowsOf("thing"));
  if (any("front", "term", "question", "vocabulary", "side1") && any("back", "definition", "answer", "translation", "meaning", "side2")) return kind("Flashcards", "flashcards", rowsOf("card"));
  const often = any("howoften", "often", "frequency", "billingcycle", "billingfrequency", "recurrence", "repeats", "interval", "nextpayment", "nextbillingdate", "renewaldate");
  const named = any("name", "title", "bill", "subscription", "service", "payee", "chore", "task", "item");
  if (often && named && any("amount", "price", "cost", "fee", "monthlycost")) return kind("Bills or subscriptions", ["bills", "spending"], rowsOf("row"));
  if (any("status", "duedate", "due", "assignee", "assignedto", "priority", "milestone", "section") && any("title", "task", "taskname", "name", "summary", "todo", "content") && !any(...MONEY)) return kind("Task list", ["board", "chores"], rowsOf("row"));
  if (any("lastdone", "lastcompleted") && named) return kind("Chores", ["chores", "board"], rowsOf("row"));
  if (often && named) return kind("Chores", ["chores", "board"], { ...rowsOf("row"), sure: false });
  if (any("habit", "habitname") && any("date", "status", "day")) return kind("Habits", "habits", rowsOf("row"));
  // A bank says when, how much and what for. With only two of them it could be any table.
  if (any(...DATE) && any(...MONEY)) return kind("Bank or card statement", ["spending", "bills"], rowsOf("row"));
  if (keys.length > 1 && n > 0) {
    const money = any(...MONEY, "price", "cost", "total", "value"), dated = starts("date") || any(...DATE);
    // One row of names over days of marks is how a habit tracker writes its grid.
    if (keys[0] === "date" && !money && keys.length > 2) return kind("Table with a row for each day", ["habits", "board"], { ...rowsOf("row"), sure: false });
    return kind("Table", money ? ["spending", "bills", "belongings"] : dated ? ["board", "schedule"] : ["board", "belongings", "flashcards"], { ...rowsOf("row"), sure: false });
  }
  return null;
}

// ------------------------------------------------------------------ text

const count = (text: string, re: RegExp): number => { let n = 0; for (const _ of text.matchAll(re)) n++; return n; };
const TASKS_ONLY = "It holds tasks, and Board can’t read them in this form.";

export const bare = (name: string): string => name.replace(/^.*\//, "");
const ends = (name: string, ...of: string[]): boolean => of.some((e) => name.toLowerCase().endsWith(`.${e}`));

/** What a text file is. `whole` is false when only its beginning was read, so nothing is counted. */
export function kindOfText(path: string, text: string, whole = true): Kind {
  const name = bare(path), head = text.slice(0, 20_000).replace(/^\ufeff/, "").trimStart(), start = head.slice(0, 600).toLowerCase();
  const many = (re: RegExp, one: string, more?: string): { amount?: string } => (whole ? { amount: word(count(text, re), one, more) } : {});

  if (start.startsWith("begin:vcalendar")) {
    const events = count(text, /^BEGIN:VEVENT\s*$/gim);
    if (!events && /^BEGIN:VTODO/im.test(text)) return stuck("Reminders from a calendar", TASKS_ONLY, ["files"]);
    return kind("Calendar", ["schedule", "trips"], { ...(whole ? { amount: word(events, "event") } : {}), together: CALENDARS_TOGETHER });
  }
  if (start.startsWith("begin:vcard")) return kind("Contacts", ["people", "contacts"], many(/^BEGIN:VCARD\s*$/gim, "person", "people"));
  if (start.includes("<!doctype netscape-bookmark-file")) return kind("Browser bookmarks", "browser", many(/<a\s[^>]*href/gi, "bookmark"));
  if (/<en-export[\s>]/.test(start) || (ends(name, "enex") && start.startsWith("<"))) return kind("Evernote notebook", "notes", { ...many(/<note>/g, "note"), together: NOTES_TOGETHER });

  if (/^(?:<\?xml[^>]{0,200}\?>\s*)?(?:<!--[\s\S]{0,1000}?-->\s*)?<opml[\s>]/i.test(head)) return kind("Sites from another reader", "articles", many(/<outline\b[^<>]*\bxmlUrl\s*=/gi, "site"));
  const bank = kindOfBankFile(head, (re) => many(re, "payment"));
  if (bank) return bank;
  if (isClippings(head)) return kind("Highlights from Kindle", "notes", { ...(whole ? { amount: word(clippingsIn(text), "entry", "entries") } : {}), together: HIGHLIGHTS_TOGETHER });
  const refs = referenceFile(head, name);
  if (refs) return kind(refs === "bibtex" ? "References in BibTeX" : "References in RIS", "reader", { ...(whole ? { amount: word(referencesIn(text, refs), "reference") } : {}), together: REFERENCES_TOGETHER });

  if (head.startsWith("{") || head.startsWith("[{") || /^\[\s*\{/.test(head)) {
    let v: unknown;
    try { v = whole ? JSON.parse(text.replace(/^\ufeff/, "")) : undefined; } catch { v = undefined; }
    const known = v === undefined ? chatsBegin(text) : kindOfJson(v, name);
    if (known) return known;
    if (!whole && /^\{\s*"format"\s*:\s*"mini\.canvas\.board"/.test(head)) return kind("Board from Canvas", "canvas");
    if (!whole && /^\{\s*"type"\s*:\s*"excalidraw"/.test(head)) return kind("Excalidraw drawing", "canvas");
    if (ends(name, "json")) return kind("Data file", "files", { sure: false, together: OTHER_TOGETHER });
  }
  if (/^(<\?xml[^>]*\?>\s*)?(<!--[^>]*-->\s*)?<(mxfile|mxgraphmodel)[\s>]/.test(start)) return kind("draw.io diagram", "canvas");
  const pages = savedPagesPage(start);
  if (pages) return kind(`Saved pages from ${pages}`, "browser", many(/<a\s[^>]*href/gi, "page"));
  if (/^\s*<(!doctype html|html|\?xml|head|body|meta)/i.test(start) || ends(name, "html", "htm")) {
    if (/application\/ld\+json/i.test(text) && /"@type"\s*:\s*(\[[^\]]*)?"Recipe"/.test(text)) return kind("Recipe page", ["cookbook", "notes"], { together: RECIPES_TOGETHER });
    if (!start.includes("<?xml") || start.includes("<html")) return kind("Web page", "notes", { sure: false, together: NOTES_TOGETHER });
    return kind("Data file", "files", { sure: false, together: OTHER_TOGETHER });
  }
  if (/^#(separator|html|deck|notetype|tags)( column)?:/im.test(head.slice(0, 200))) return kind("Anki deck", "flashcards", whole ? { amount: word(text.split(/\r\n?|\n/).filter((l) => l.trim() && !l.startsWith("#")).length, "card") } : {});
  if (ends(name, "mmd", "mermaid")) return kind("Mermaid diagram", "canvas");
  if (ends(name, "md", "markdown", "mdown")) return kind("Notes in Markdown", ["notes", "cookbook"], { together: NOTES_TOGETHER });

  const lines = head.split(/\r\n?|\n/).filter((l) => l.trim()).slice(0, 200), sample = whole && text.length <= 20_000 ? lines : lines.slice(0, -1);
  if (sample.length > 1 && sample.every((l) => /^https?:\/\/\S+(\s.*)?$/i.test(l.trim()))) return kind("List of web addresses", ["browser", "notes"], { sure: true, ...(whole ? { amount: word(text.split(/\r\n?|\n/).filter((l) => l.trim()).length, "address", "addresses") } : {}) });
  if (ends(name, "csv", "tsv") || (ends(name, "txt") && sample.length > 1 && /[,;\t]/.test(sample[0] ?? ""))) {
    const table = kindOfTable(parseCsv(text).rows);
    if (table && (ends(name, "csv", "tsv") || table.sure)) {
      if (!whole) delete table.amount;
      return table;
    }
  }
  // Quizlet and Anki write a word, a tab and its meaning on each line, with nothing above.
  if (sample.length > 2 && sample.filter((l) => /^[^\t]+\t[^\t]+/.test(l)).length >= sample.length * 0.9) return kind("Flashcards", ["flashcards", "notes"], { ...(whole ? { amount: word(text.split(/\r\n?|\n/).filter((l) => l.includes("\t")).length, "card") } : {}) });
  // One column with no name, as Miro writes the words of a board: Canvas can make notes of it.
  if (ends(name, "csv", "tsv")) return kind("Table", ["files", "canvas"], { sure: false });
  if (ends(name, "txt", "text") || !name.includes(".")) return kind("Text", ["notes", "files"], { together: NOTES_TOGETHER });
  return otherKind(name);
}

// ------------------------------------------------------------------ by the first bytes and the name

const PICTURE = /\.(jpe?g|png|gif|webp|heic|heif|bmp|tiff?|svg|avif)$/i;
export const isPicture = (name: string): boolean => PICTURE.test(name);
export const otherKind = (name: string): Kind => (isPicture(name) ? kind("Pictures", "files", { together: PICTURES_TOGETHER }) : kind("Other files", "files", { together: OTHER_TOGETHER }));

const OWN_DATABASES: readonly (readonly [RegExp, Kind])[] = [
  [/\.minibackup$/i, kind("Backup of Mini", "restore", { note: "Settings opens it, asks for its password, and shows what is inside before anything comes back." })],
  [/\.(apkg|colpkg)$/i, stuck("Anki deck, packed", "Mini can’t read this kind of Anki file. In Anki, choose File, then Export, and pick “Notes in Plain Text (.txt)”. Then bring that file.")],
  [/\.1pux$/i, stuck("1Password export", `Mini can’t read this kind of file. In 1Password, export again as CSV, then bring that file. ${PASSWORD_NOTE.replace(" once they are in Vault", " when you are done")}`)],
  [/\.(kdbx?|agilekeychain|opvault|dashlane|psafe3)$/i, stuck("Locked password file", "Only the app that made it can open it. Export the passwords there as CSV, then bring that file.")],
  [/\.(xlsb|numbers|ods)$/i, stuck("Spreadsheet", "Save it as CSV in your spreadsheet app, then bring the CSV file. Or keep it as it is in Files.", ["files"])],
];

/** What the name alone settles, or null: formats nobody else uses, and files Mini has no reader for. */
export function kindOfName(path: string): Kind | null {
  const name = bare(path);
  for (const [re, k] of OWN_DATABASES) if (re.test(name)) return { ...k };
  return null;
}

const at = (b: Uint8Array, ...bytes: number[]): boolean => bytes.every((x, i) => b[i] === x);
/** What the first bytes settle, or null when it may be text. A ZIP is for look.ts. */
export function kindOfBytes(path: string, head: Uint8Array): Kind | null {
  if (at(head, 0x25, 0x50, 0x44, 0x46, 0x2d)) return kind("PDF", ["reader", "files"]);
  if (/\.paprikarecipe$/i.test(path) && at(head, 0x1f, 0x8b)) return kind("Recipe from Paprika", "cookbook", { together: RECIPES_TOGETHER });
  if (isPicture(path) || at(head, 0xff, 0xd8, 0xff) || at(head, 0x89, 0x50, 0x4e, 0x47)) return kind("Pictures", "files", { together: PICTURES_TOGETHER });
  // UTF-16 text has zeros in it and says so in its first two bytes.
  const utf16 = at(head, 0xff, 0xfe) || at(head, 0xfe, 0xff);
  return !utf16 && head.subarray(0, 4096).includes(0) ? otherKind(bare(path)) : null;
}
