// biome-ignore-all lint/suspicious/noTemplateCurlyInString: these strings are pieces of the app's own script, whose template literals run there
// The ready-made apps for home (spec.ts says what each part is).
import { HUE, js, on, type ReadySpec, STYLES } from "./spec";

const shopping: ReadySpec = {
  id: "shopping", name: "Shopping list", icon: "cart", style: STYLES.shopping,
  description: "What to buy, in the order of the shop, to tick off as you go.",
  tables: {
    items: { one: "item", many: "items", title: "item", fields: { item: "text!", amount: "text", aisle: "choice: Fruit and vegetables | Bread | Milk and eggs | Meat and fish | Cupboard | Frozen | Drinks | Household | Other", buyOn: "date", repeats: "repeat: buyOn", got: "yesno" }, labels: { got: "Bought" } },
  },
  main: "items",
  views: {
    items: { kind: "list", label: "To buy", about: "what to buy by aisle, with what is in the basket below", table: "items", keep: js("(r) => !waits(r)"), search: js("(r) => [r.item, r.amount, r.aisle]"),
      sort: js("(a, b) => a.got - b.got || aisleAt(a) - aisleAt(b) || a.createdAt - b.createdAt"), group: js('(r) => (r.got ? "In the basket" : r.aisle)'),
      quick: { label: "Add something to buy", hint: "Add something, like 2 lemons", makes: js("fromWords") }, sweep: "Clear the basket", empty: ["Nothing to buy", "Type what you need above. It goes under its aisle by itself."] },
    later: { kind: "list", label: "Later", about: "what is to be bought on a later day, and what comes back by itself", table: "items", keep: js("waits"), search: js("(r) => [r.item, r.aisle]"), sort: js('byDate("buyOn")'), group: js("(r) => dueGroup(r.buyOn)"),
      empty: ["Nothing for later", "Press something you buy again and again, like milk, and choose how often. Once it is bought, the next one waits here until its day."] },
  },
  show: { items: { sub: js("(r) => often(r.repeats)"), due: js("(r) => (waits(r) ? r.buyOn : \"\")"), side: js("(r) => r.amount"), done: js("(r) => r.got"), tick: js("(r) => ({ got: !r.got })"), tickWord: "In the basket", tickOn: "items" } },
  pages: {},
  hues: { "Fruit and vegetables": HUE.green, Bread: HUE.amber, "Milk and eggs": HUE.blue, "Meat and fish": HUE.red, Cupboard: HUE.orange, Frozen: HUE.teal, Drinks: HUE.violet, Household: HUE.pink, Other: HUE.grey },
  marks: { "Fruit and vegetables": "apple", Bread: "bread", "Milk and eggs": "bottle", "Meat and fish": "fish", Cupboard: "jar", Frozen: "snow", Drinks: "glass", Household: "soap", Other: "basket" },
  headline: js(`() => {
  const left = rows("items").filter((r) => !r.got && !waits(r)).length;
  return left ? \`\${count(left, "thing", "things")} left to buy\` : "Nothing left to buy";
}`),
  helpers: js(`/** Not to buy yet: its day has still to come. */
const waits = (r) => !r.got && r.buyOn > today();
/** Words that say which aisle something is in. What is not here goes under Other, and can be moved with a press. */
const AISLE_WORDS = {
  "Fruit and vegetables": "apple banana orange lemon lime grape berr pear peach mango avocado tomato potato onion garlic carrot pepper cucumber lettuce salad spinach cabbage broccoli mushroom herb ginger bean",
  "Bread": "bread roll bun bagel tortilla wrap croissant pita",
  "Milk and eggs": "milk egg butter cheese yogurt yoghurt cream feta",
  "Meat and fish": "chicken beef pork ham bacon sausage fish salmon tuna prawn mince tofu",
  "Cupboard": "rice pasta noodle flour sugar salt oil vinegar sauce spice cereal oat lentil chickpea honey jam nut chocolate biscuit crisp stock",
  "Frozen": "frozen ice peas",
  "Drinks": "water juice coffee tea cola beer wine",
  "Household": "soap paper shampoo toothpaste detergent sponge foil battery bulb bag",
};
const AISLES = keeps("items").words("aisle");
const aisleAt = (r) => AISLES.indexOf(r.aisle);
function aisleFor(item) {
  const words = item.toLowerCase();
  // Where the same thing was put the last time comes first.
  const before = rows("items").filter((r) => !r.demo).reverse().find((r) => r.item.toLowerCase() === words);
  return before?.aisle || AISLES.find((a) => (AISLE_WORDS[a] || "").split(" ").some((w) => w && words.split(/[^\\p{L}]+/u).some((x) => x.startsWith(w)))) || (AISLES.includes("Other") ? "Other" : AISLES[0]);
}
/** "2 lemons" is two of them; "500 g flour" is an amount and a thing. */
function fromWords(text) {
  const said = /^(\\d[\\d.,/]*\\s*(?:kg|g|l|ml|x|lb|oz|packs?|bottles?|tins?|bags?)?)\\s+(.+)$/i.exec(text);
  const item = capital(said ? said[2] : text);
  return { item, amount: said ? said[1] : "", aisle: aisleFor(item) };
}`),
  widget: js(`(own) => {
  const all = own("items");
  const left = all.filter((r) => !r.got && !waits(r));
  return left.length
    ? { label: "To buy", caption: count(left.length, "thing", "things"), items: left.map((r) => ({ title: r.item, ...(r.amount ? { badge: r.amount } : {}), subtitle: r.aisle })) }
    : { label: "To buy", value: "Nothing", caption: "Everything is in the basket" };
}`),
  examples: {
    items: [
      { item: "Lemons", amount: "2", aisle: "Fruit and vegetables", got: false },
      { item: "Spinach", amount: "1 bag", aisle: "Fruit and vegetables", got: false },
      { item: "Eggs", amount: "12", aisle: "Milk and eggs", repeats: "Every week", got: false },
      { item: "Rice", amount: "1 kg", aisle: "Cupboard", got: false },
      { item: "Dish soap", amount: "", aisle: "Household", got: false },
      { item: "Bread", amount: "", aisle: "Bread", got: true },
      { item: "Coffee", amount: "1 kg", aisle: "Drinks", buyOn: on(6), repeats: "Every 2 weeks", got: false },
    ],
  },
  plan: {
    who: "Someone doing the shopping for a home, with a phone or a small window in one hand.",
    features: ["Type something and press Enter; it goes under its aisle by itself", "Tick things off as they go in the basket; clear the basket at the end, with Undo", "Press something to change its amount or its aisle", "Say how often you buy something: once it is bought, the next one waits under Later until its day"],
    rules: ["A number at the start is the amount: \"2 lemons\" is Lemons, 2", "Aisles are in the order of the shop; what is in the basket comes last"],
    widget: "what is left to buy", doneWhen: ["Typing \"2 lemons\" adds Lemons with the amount 2 under Fruit and vegetables"],
  },
};

const budget: ReadySpec = {
  id: "budget", name: "Monthly budget", icon: "wallet", style: STYLES.budget,
  description: "What you spend each month in each category, and what is left.",
  tables: {
    categories: { one: "category", many: "categories", title: "name", fields: { name: "text!", monthlyLimit: "number", currency: "text" } },
    spending: { one: "expense", many: "expenses", title: "what", fields: { what: "text!", amount: "number!", date: "date!", category: "link: categories", paid: "choice: Paid | To pay", repeats: "repeat: date", currency: "text", receipts: "files" } },
  },
  main: "spending",
  views: {
    overview: { kind: "summary", label: "Overview", about: "spent and left this month, and where it went", table: "spending", top: js("monthBar"), of: js(`() => {
      const now = spentIn(shownMonth());
      const total = sum(now), due = toPayIn(shownMonth());
      const limit = rows("categories").reduce((n, c) => n + (c.monthlyLimit || 0), 0);
      const parts = [...rows("categories"), ...TABLES.categories.archived()].map((c) => ({ label: c.name, value: spentOn(c) }));
      const loose = sum(now.filter((r) => !nameOf("categories", r.category)));
      return {
        figures: [
          ["Spent", money(total), count(now.length, "expense", "expenses")],
          ...(limit ? [[total > limit ? "Over by" : "Left", money(Math.abs(limit - total)), \`of \${money(limit)} for the month\`]] : []),
          ...(due.length ? [["To pay", money(sum(due)), count(due.length, "expense", "expenses")]] : []),
        ],
        charts: [{ label: "Where it went", kind: "bars", format: money, rows: [...parts, ...(loose ? [{ label: "No category", value: loose }] : [])].filter((x) => x.value > 0).sort((a, b) => b.value - a.value), empty: "Nothing spent in this month yet." }],
        lists: [{ label: "Categories", table: "categories", records: rows("categories").sort(byName("name")), empty: "No categories yet. Add a few under Categories, with a limit for the month." }],
      };
    }`) },
    spending: { kind: "list", label: "Expenses", about: "everything spent, the newest first, with search and a filter by category", table: "spending", keep: js("(r) => !unpaid(r)"), search: js('(r) => [r.what, nameOf("categories", r.category)]'),
      filters: { Category: js('(r) => nameOf("categories", r.category)') }, sort: js('newestFirst("date")'), group: js("(r) => monthWords(r.date.slice(0, 7))"), empty: ["Nothing spent yet", "Add an expense as soon as you pay for something."] },
    topay: { kind: "list", label: "To pay", about: "what is still to be paid, by its day, late ones first; what comes back every month is here by itself", table: "spending", keep: js("unpaid"), search: js('(r) => [r.what, nameOf("categories", r.category)]'), sort: js('byDate("date")'), group: js("(r) => dueGroup(r.date)"),
      empty: ["Nothing to pay", "Add the rent or a subscription and choose how often it comes back. Each time you pay it, the next one is here."] },
    categories: { kind: "list", label: "Categories", about: "each category with its limit for a month", table: "categories", search: js("(r) => [r.name]"), sort: js('byName("name")'), empty: ["No categories yet", "Add the ones you use, like Food or Travel, with a limit for the month."] },
  },
  show: {
    categories: { lead: js("(r) => mark(r.name)"), sub: js("(r) => { const s = spentOn(r); return line(r.monthlyLimit ? `${money(s)} of ${money(r.monthlyLimit)}` : `${money(s)}, no limit`, view === \"categories\" && pickedMonth && monthWords(pickedMonth)); }"), tag: js('(r) => (r.monthlyLimit && spentOn(r) > r.monthlyLimit ? "Over" : "")'), side: js("(r) => (r.monthlyLimit && spentOn(r) <= r.monthlyLimit ? `${money(r.monthlyLimit - spentOn(r))} left` : \"\")") },
    spending: { lead: js('(r) => mark(nameOf("categories", r.category))'), sub: js('(r, from) => line(!unpaid(r) && dateWords(r.date), from !== "categories" && nameOf("categories", r.category), often(r.repeats))'), due: js("(r) => unpaid(r) && r.date"), side: js("(r) => money(r.amount)"), tag: js("(r) => unpaid(r) && view !== \"topay\" && r.paid"),
      done: js("(r) => !unpaid(r)"), tick: js('(r) => ({ paid: unpaid(r) ? "Paid" : "To pay" })'), tickWord: "Paid", tickOn: "topay" },
  },
  pages: {
    categories: { sub: js("() => monthWords(shownMonth())"), figures: js('(r) => [["Spent", money(spentOn(r))], ...(r.monthlyLimit ? [[spentOn(r) > r.monthlyLimit ? "Over by" : "Left", money(Math.abs(r.monthlyLimit - spentOn(r))), `of ${money(r.monthlyLimit)}`]] : [])]'), facts: [], texts: [],
      lists: [{ table: "spending", by: "category", stays: true, sort: js('newestFirst("date")'), empty: "Nothing spent here yet." }] },
  },
  tones: { Over: "hot" },
  hues: { "To pay": HUE.amber, Food: HUE.orange, Home: HUE.blue, Travel: HUE.teal, Fun: HUE.pink },
  marks: { Food: "food", Home: "home", Travel: "plane", Fun: "ticket", Health: "health", Clothes: "bag", Gifts: "gift", Car: "car", Bills: "receipt" },
  headline: js("() => `${money(sum(spentIn(today().slice(0, 7))))} spent in ${monthWords(today().slice(0, 7))}`"),
  helpers: js(`/** The month the overview is about: "2026-03". This month, until another is picked. */
let pickedMonth = "";
const thisMonth = () => today().slice(0, 7), shownMonth = () => pickedMonth || thisMonth();
const sum = (records) => Math.round(records.reduce((n, r) => n + r.amount, 0) * 100) / 100;
const unpaid = (r) => r.paid === "To pay";
const spentIn = (m) => rows("spending").filter((r) => !unpaid(r) && r.date.startsWith(m));
const toPayIn = (m) => rows("spending").filter((r) => unpaid(r) && r.date.startsWith(m));
/** What a category cost in the month shown. */
const spentOn = (category) => sum(linked("spending", "category", category.id).filter((r) => !unpaid(r) && r.date.startsWith(shownMonth())));
const monthWords = (m) => written(asDate(\`\${m}-01\`), { month: "long", year: "numeric" });

/** Rent that is paid as it is written down comes back too: how often is set once it is there, which makes the next one. */
function paidAlready(v, before) {
  if (before.id || unpaid(v) || !often(v.repeats)) return {};
  setTimeout(() => {
    const made = TABLES.spending.all().filter((r) => !r.demo).sort((a, b) => b.createdAt - a.createdAt)[0];
    if (made?.what === v.what && mini.can("edit", "spending", made.id)) change("spending", made.id, { repeats: v.repeats });
  });
  return { repeats: "Does not repeat" };
}

/** Above the overview: a month back or on. */
function monthBar() {
  const step = (words, by) => {
    const el = button(words, "", () => { const d = asDate(\`\${shownMonth()}-01\`); d.setMonth(d.getMonth() + by); const to = dayOf(d).slice(0, 7); pickedMonth = to === thisMonth() ? "" : to; draw(); });
    el.dataset.key = words;
    return el;
  };
  return make("div", "toolbar bar", make("h2", "grow", monthWords(shownMonth())), step("Previous month", -1), step("Next month", 1));
}`),
  fresh: { spending: js("() => ({ date: today() })") },
  check: { spending: js('(v) => (v.amount > 0 ? "" : "Give an amount above zero.")') },
  after: { spending: js("paidAlready") },
  widget: js(`(own) => {
  const m = today().slice(0, 7);
  const spent = Math.round(sum(own("spending").filter((r) => !unpaid(r) && r.date.startsWith(m))));
  const limit = Math.round(own("categories").reduce((n, c) => n + (c.monthlyLimit || 0), 0));
  const label = \`Spent in \${monthWords(m)}\`;
  return limit > 0 ? { label, progress: { value: spent, max: limit }, caption: spent > limit ? \`\${money(spent - limit)} over\` : \`\${money(limit - spent)} left\` } : { label, value: money(spent) };
}`),
  examples: {
    categories: [
      { id: "k1", name: "Food", monthlyLimit: 400 },
      { id: "k2", name: "Home", monthlyLimit: 250 },
      { id: "k3", name: "Travel", monthlyLimit: 120 },
      { id: "k4", name: "Fun", monthlyLimit: 90 },
    ],
    spending: [
      { what: "Weekly shopping", amount: 84.2, date: on(0), category: "k1" },
      { what: "Train to the coast", amount: 46, date: on(0), category: "k3" },
      { what: "Cinema", amount: 24, date: on(-1), category: "k4" },
      { what: "Electricity", amount: 71.35, date: on(-2), category: "k2" },
      { what: "Lunch at work", amount: 11.5, date: on(-3), category: "k1" },
      { what: "Birthday present", amount: 82, date: on(-4), category: "k4" },
      { what: "Weekly shopping", amount: 78.9, date: on(-7), category: "k1" },
      { what: "New lamp", amount: 39, date: on(-26), category: "k2" },
      { what: "Phone and internet", amount: 32, date: on(5), category: "k2", paid: "To pay", repeats: "Every month" },
    ],
  },
  plan: {
    who: "Someone who wants to know where the money goes, without a bank connection.",
    features: ["Add, edit and remove expenses and categories, with Undo", "See what was spent and what is left this month, by category; step to other months", "Search expenses and filter them by category", "Keep the receipts with an expense", "Say how often the rent or a subscription comes back: each time it is paid, the next one is under To pay", "Choose the currency amounts are written in"],
    rules: ["Spent: the sum of the paid expenses with a date in the month; what is still to pay is not in it", "Left: the sum of the limits less what was spent"],
    widget: "how much of the month's limits is spent", doneWhen: ["Adding an expense of 10 raises Spent by 10 and lowers Left by 10"],
  },
};

const reading: ReadySpec = {
  id: "reading", name: "Reading log", icon: "book", style: STYLES.reading,
  description: "Books you want to read, are reading and have finished.",
  tables: {
    books: { one: "book", many: "books", title: "title", rules: { "shelf: Finished": { "finished?": "today" } }, fields: { title: "text!", author: "text", shelf: "choice: Want to read | Reading | Finished", finished: "date", stars: "choice: No stars yet | 1 star | 2 stars | 3 stars | 4 stars | 5 stars", thoughts: "long" } },
  },
  main: "books",
  views: {
    shelves: { kind: "board", label: "Shelves", about: "books to read, being read and finished; drag one to move it", table: "books", by: "shelf", sort: js('newestFirst("finished")'), sub: js("(r) => line(r.author, starred(r))"),
      empty: ["No books yet", "Add one you want to read, or the one on your bedside table."] },
    books: { kind: "list", label: "All books", about: "every book, with search and filters by shelf and author", table: "books", search: js("(r) => [r.title, r.author, r.thoughts]"),
      filters: { Shelf: js("(r) => r.shelf"), Author: js("(r) => r.author") }, order: { Shelf: ["Want to read", "Reading", "Finished"] }, sort: js('byName("title")'), empty: ["No books yet", "Add one you want to read, or the one on your bedside table."] },
    year: { kind: "summary", label: "This year", about: "how many books were finished in each month of this year, or of a year before", table: "books", top: js("() => yearBar()"), of: js(`() => {
      const y = year(), done = finishedIn(y), when = y === thisYear() ? "this year" : \`in \${y}\`;
      const months = Array.from({ length: y === thisYear() ? Number(today().slice(5, 7)) : 12 }, (_, i) => \`\${y}-\${String(i + 1).padStart(2, "0")}\`);
      return {
        figures: [["Finished", done.length, when], ["Reading", rows("books").filter((r) => r.shelf === "Reading").length, "right now"], ["Want to read", rows("books").filter((r) => r.shelf === "Want to read").length, "waiting"]],
        charts: [{ label: "Finished each month", kind: "bars", format: String, empty: "Books you finish this year show here.", rows: months.map((m) => ({ label: written(asDate(\`\${m}-01\`), { month: "short" }), value: done.filter((r) => r.finished.startsWith(m)).length })) }],
        lists: [{ label: \`Finished \${when}\`, table: "books", records: done, empty: "None yet." }],
      };
    }`) },
  },
  show: { books: { lead: js("(r) => cover(r.title)"), sub: js("(r) => line(r.author, starred(r))"), tag: js("(r) => r.shelf"), side: js('(r) => (r.shelf === "Finished" ? dateWords(r.finished) : "")') } },
  pages: { books: { sub: js("(r) => r.author"), quick: ["shelf", "stars"], facts: ["finished"], texts: ["thoughts"] } },
  hues: { "Want to read": HUE.grey, Reading: HUE.blue, Finished: HUE.green },
  headline: js(`() => {
  const now = rows("books").filter((r) => r.shelf === "Reading").map((r) => r.title);
  return now.length ? \`Reading \${few(now, " and ")}\` : \`\${count(finishedIn(today().slice(0, 4)).length, "book", "books")} finished this year\`;
}`),
  helpers: js(`const starred = (r) => (r.stars === "No stars yet" ? "" : r.stars);
const finishedIn = (year) => rows("books").filter((r) => r.shelf === "Finished" && (r.finished || "").startsWith(year)).sort(newestFirst("finished"));
const thisYear = () => today().slice(0, 4);
/** The year that "This year" shows, once another is picked above it. */
let picked = null;
const year = () => picked || thisYear();
/** The years in which a book was finished, so that last year is still there in January. */
function yearBar() {
  const years = [...new Set([thisYear(), ...rows("books").filter((r) => r.shelf === "Finished" && r.finished).map((r) => r.finished.slice(0, 4))])].sort().reverse();
  if (years.length < 2) return null;
  if (!years.includes(year())) picked = null;
  const select = make("select", "field", ...years.map((y) => new Option(y, y)));
  select.value = year();
  select.setAttribute("aria-label", "Year");
  select.dataset.key = "year";
  select.addEventListener("change", () => { picked = select.value; draw(); });
  return make("div", "toolbar", select);
}`),
  widget: js(`(own) => {
  const reading = own("books").filter((r) => r.shelf === "Reading");
  const next = own("books").filter((r) => r.shelf === "Want to read");
  const some = reading.length ? reading : next;
  return some.length ? { label: reading.length ? "Reading now" : "Read next", items: some.map((r) => ({ title: r.title, subtitle: r.author })) } : { label: "Finished", value: String(own("books").length), caption: "books" };
}`),
  examples: {
    books: [
      { title: "The Left Hand of Darkness", author: "Ursula K. Le Guin", shelf: "Reading", finished: null, stars: "No stars yet", thoughts: "Slow start, and now I cannot put it down." },
      { title: "Things Fall Apart", author: "Chinua Achebe", shelf: "Finished", finished: on(-12), stars: "5 stars", thoughts: "The last page changes the whole book." },
      { title: "Kitchen", author: "Banana Yoshimoto", shelf: "Finished", finished: on(-47), stars: "4 stars", thoughts: "Short and warm." },
      { title: "The Summer Book", author: "Tove Jansson", shelf: "Want to read", finished: null, stars: "No stars yet", thoughts: "Recommended by my aunt." },
      { title: "Pachinko", author: "Min Jin Lee", shelf: "Want to read", finished: null, stars: "No stars yet", thoughts: "" },
      { title: "Invisible Cities", author: "Italo Calvino", shelf: "Finished", finished: on(-80), stars: "3 stars", thoughts: "" },
    ],
  },
  plan: {
    who: "Someone who reads and wants to remember what, and what comes next.",
    features: ["Add, edit and remove books, with Undo", "Drag a book to another shelf; one that is moved to Finished gets today's date", "Open a book to give it stars and write what you thought", "Search titles, authors and thoughts, and filter by shelf or author", "See how many books were finished each month this year"],
    rules: ["Finished this year: on the shelf Finished, with a date in this year"],
    widget: "the books being read now", doneWhen: ["Moving a book to Finished gives it today's date and adds one to this month"],
  },
};

export const HOME: readonly ReadySpec[] = [shopping, budget, reading];
