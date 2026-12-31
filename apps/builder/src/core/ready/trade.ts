// biome-ignore-all lint/suspicious/noTemplateCurlyInString: these strings are pieces of the app's own script, whose template literals run there
// Ready-made apps for a small business (spec.ts says what each part is): stock, orders, hours for clients, and suppliers.
import { HUE, js, on, type ReadySpec, STYLES } from "./spec";

const stock: ReadySpec = {
  id: "stock", name: "Shop stock", icon: "shop", style: STYLES.stock,
  description: "What you have, how many are left, and what is running low.",
  tables: {
    items: { one: "item", many: "items", title: "item", fields: { item: "text!", kind: "text", inStock: "number!", lowAt: "number", price: "number", currency: "text", orderFrom: "text", place: "text", notes: "long", photos: "files" } },
  },
  main: "items",
  views: {
    all: { kind: "list", label: "Stock", about: "everything with how many there are; change a number with + and −", table: "items", search: js("(r) => [r.item, r.kind, r.place, r.orderFrom, r.notes]"),
      filters: { Kind: js("(r) => r.kind") }, sort: js('(a, b) => (a.kind || "~").localeCompare(b.kind || "~") || byName("item")(a, b)'), group: js('(r) => r.kind || "Other"'), empty: ["Nothing in stock yet", "Add the first thing you sell, with how many there are."] },
    low: { kind: "list", label: "Running low", about: "what to order, by who it is ordered from", table: "items", keep: js("isLow"), search: js("(r) => [r.item, r.orderFrom]"),
      sort: js('(a, b) => (a.orderFrom || "~").localeCompare(b.orderFrom || "~") || a.inStock - b.inStock'), group: js('(r) => (r.orderFrom ? `Order from ${r.orderFrom}` : "Nobody to order from yet")'),
      empty: ["Nothing is running low", "An item shows here when it is down to the number under Low at."] },
    worth: { kind: "summary", label: "Worth", about: "what the stock is worth, by kind", table: "items", of: js(`() => {
      const all = rows("items");
      return {
        figures: [["Worth", money(total(all, worth)), "at your prices"], ["Items", all.length, "different things"], ["Running low", all.filter(isLow).length, "to order"]],
        charts: [{ label: "Worth by kind", kind: "bars", format: money, empty: "Give items a price to see this.", rows: [...valuesOf(all, (r) => r.kind || "Other")].map((kind) => ({ label: kind, value: total(all.filter((r) => (r.kind || "Other") === kind), worth) })).filter((x) => x.value > 0).sort((a, b) => b.value - a.value) }],
      };
    }`) },
  },
  show: { items: { lead: js("(r) => mark(r.kind)"), sub: js("(r) => line(r.place, r.price !== null && money(r.price))"), tag: js('(r) => (r.inStock <= 0 ? "None left" : isLow(r) ? "Low" : "")'), steps: { field: "inStock", less: "One less", more: "One more" } } },
  pages: {
    items: { sub: js("(r) => r.kind"), figures: js('(r) => [["In stock", r.inStock, r.lowAt === null ? "" : `low at ${r.lowAt}`], ...(r.price === null ? [] : [["Worth", money(worth(r)), `${money(r.price)} each`]])]'), facts: ["orderFrom", "place"], texts: ["notes", "photos"] },
  },
  hues: { "None left": HUE.red, Low: HUE.amber, Bath: HUE.teal, Home: HUE.orange, Kitchen: HUE.green, "For the shop": HUE.grey },
  marks: { Bath: "soap", Home: "home", Kitchen: "coffee", "For the shop": "shop", Food: "food", Drinks: "glass", Clothes: "bag", Books: "book", Toys: "game", Gifts: "gift", Tools: "tools", Garden: "plant" },
  headline: js(`() => {
  const low = rows("items").filter(isLow).length;
  return line(count(rows("items").length, "item", "items"), low ? \`\${low} running low\` : "nothing running low");
}`),
  helpers: js(`const isLow = (r) => r.inStock <= (r.lowAt ?? 0);
const worth = (r) => Math.max(0, r.inStock) * (r.price || 0);`),
  fresh: { items: js("() => ({ inStock: 1 })") },
  check: { items: js('(v) => (v.inStock < 0 ? "There cannot be fewer than none." : "")') },
  widget: js(`(own) => {
  const low = own("items").filter(isLow).sort((a, b) => a.inStock - b.inStock);
  return low.length
    ? { label: "Running low", caption: count(low.length, "item to order", "items to order"), items: low.map((r) => ({ title: r.item, subtitle: r.orderFrom || "", badge: r.inStock ? \`\${r.inStock} left\` : "None left", table: "items", record: r.id })) }
    : { label: "Running low", value: "0", caption: "Enough of everything" };
}`),
  examples: {
    items: [
      { item: "Olive soap", kind: "Bath", inStock: 24, lowAt: 10, price: 6.5, orderFrom: "Yilmaz Soaps", place: "Shelf 1", notes: "" },
      { item: "Linen towel", kind: "Bath", inStock: 3, lowAt: 5, price: 28, orderFrom: "Yilmaz Soaps", place: "Shelf 2", notes: "Sells fast before the holidays." },
      { item: "Beeswax candle", kind: "Home", inStock: 0, lowAt: 6, price: 12, orderFrom: "Hill Farm", place: "Window", notes: "" },
      { item: "Clay bowl", kind: "Home", inStock: 11, lowAt: 4, price: 34, orderFrom: "Aroha Williams", place: "Shelf 4", notes: "Each one is a little different, so photograph it before sending." },
      { item: "Mint tea", kind: "Kitchen", inStock: 18, lowAt: 8, price: 7.9, orderFrom: "Hill Farm", place: "Counter", notes: "" },
      { item: "Wild honey", kind: "Kitchen", inStock: 5, lowAt: 5, price: 11, orderFrom: "Hill Farm", place: "Counter", notes: "" },
      { item: "Paper bags", kind: "For the shop", inStock: 240, lowAt: 100, price: null, orderFrom: "", place: "Back room", notes: "" },
    ],
  },
  plan: {
    who: "Someone who runs a small shop, a stall or a storeroom and wants to know what to order.",
    features: ["Add, edit and remove items, with Undo", "Take one off or add one with a press, in the list or on the item's page", "See what is running low, by who to order it from", "See what the stock is worth, by kind", "Search items and filter by kind"],
    rules: ["Running low: as many as the number under Low at, or fewer; with no such number, when none are left", "Worth: how many there are times the price"],
    widget: "what is running low, the emptiest first", doneWhen: ["Taking one off an item that is one above Low at puts it under Running low"],
  },
};

const orders: ReadySpec = {
  id: "orders", name: "Orders and deliveries", icon: "truck", style: STYLES.orders,
  description: "Each order with what is in it, what it costs and when it goes out.",
  tables: {
    orders: { one: "order", many: "orders", title: "customer", fields: { customer: "text!", status: "choice: New | Getting ready | On its way | Delivered", deliverOn: "date", paid: "choice: Not paid | Paid", address: "text", phone: "text", repeats: "repeat: deliverOn | paid", currency: "text", notes: "long" } },
    lines: { one: "item", many: "items", title: "item", fields: { order: "link!: orders", item: "text!", amount: "number!", price: "number" } },
    payments: { one: "payment", many: "payments", title: "how", fields: { order: "link!: orders", amount: "number!", paidOn: "date", how: "text" }, labels: { amount: "How much came in", paidOn: "On which day", how: "How it was paid" } },
  },
  main: "orders",
  views: {
    board: { kind: "board", label: "Board", about: "every order by how far it is; drag one to move it", table: "orders", by: "status", keep: js("(r) => isOpen(r) || !r.deliverOn || daysTo(r.deliverOn) > -14"), sort: js('byDate("deliverOn")'),
      sub: js("(r) => line(money(costOf(r)), r.deliverOn && nearWords(r.deliverOn))"), empty: ["No orders yet", "Add the first order, then what is in it."] },
    due: { kind: "list", label: "To deliver", about: "open orders by the day they go out, late ones first", table: "orders", keep: js("isOpen"), search: js("(r) => [r.customer, r.address, ...itemsOf(r).map((l) => l.item)]"), filters: { Status: js("(r) => r.status") },
      sort: js('byDate("deliverOn")'), group: js("(r) => dueGroup(r.deliverOn)"), empty: ["Nothing to deliver", "Open orders show here by their day."] },
    all: { kind: "list", label: "All orders", about: "every order, with search and filters", table: "orders", search: js("(r) => [r.customer, r.address, r.phone, r.notes, ...itemsOf(r).map((l) => l.item)]"),
      filters: { Status: js("(r) => r.status"), Payment: js("(r) => payWord(r)") }, order: { Status: ["New", "Getting ready", "On its way", "Delivered"], Payment: ["Not paid", "A part was paid", "Paid"] }, sort: js('newestFirst("deliverOn")'), empty: ["No orders yet", "Add the first order, then what is in it."] },
  },
  show: {
    orders: { lead: js("(r) => mark(\"\", r.customer)"), sub: js('(r) => line(itemsOf(r).map((l) => `${l.amount} × ${l.item}`).join(", ") || "Nothing in it yet", !isPaid(r) && (gotOf(r) > 0 ? `${money(gotOf(r))} came in${leftOf(r) > 0 ? `, ${money(leftOf(r))} still to pay` : ""}` : "not paid"), often(r.repeats))'), tag: js("(r) => r.status"), due: js("(r) => r.deliverOn"), side: js("(r) => money(costOf(r))"), done: js("(r) => !isOpen(r)") },
    lines: { sub: js("(r) => (r.price === null ? String(r.amount) : `${r.amount} at ${money(r.price)}`)"), side: js("(r) => (r.price === null ? \"\" : money(r.amount * r.price))") },
    payments: { title: js('(r) => r.how || "Payment"'), sub: js('(r, from) => line(!from && nameOf("orders", r.order), dateWords(r.paidOn))'), side: js("(r) => money(r.amount)") },
  },
  pages: {
    orders: { sub: js("(r) => r.deliverOn && `To deliver ${dateWords(r.deliverOn)}`"), quick: ["status", "paid"], picks: js('(r) => ["status", ...(r.paid !== "Paid" && isPaid(r) ? [] : ["paid"])]'), figures: js('(r) => [["Total", money(costOf(r)), count(itemsOf(r).length, "item", "items")], ...(!(gotOf(r) > 0) ? [] : isPaid(r) || !leftOf(r) ? [[isPaid(r) ? "Paid" : "Came in", money(gotOf(r))]] : [["Still to pay", money(leftOf(r)), `${money(gotOf(r))} came in`]])]'), facts: ["address", "phone", "repeats"], texts: ["notes"],
      lists: [{ table: "lines", by: "order", sort: js("(a, b) => a.createdAt - b.createdAt"), empty: "Nothing in this order yet. Add the first item.", start: js("sameAgain") },
        { table: "payments", by: "order", sort: js('byDate("paidOn")'), empty: "No payment written down. Add a deposit or a part of the total here." }] },
  },
  hues: { New: HUE.violet, "Getting ready": HUE.amber, "On its way": HUE.blue, Delivered: HUE.green, "Not paid": HUE.red, Paid: HUE.green },
  headline: js(`() => {
  const open = rows("orders").filter(isOpen);
  const owed = total(rows("orders"), leftOf);
  return line(count(open.length, "open order", "open orders"), owed > 0 && \`\${money(owed)} not paid yet\`);
}`),
  helpers: js(`const isOpen = (r) => r.status !== "Delivered";
const itemsOf = (order) => linked("lines", "order", order.id);
const costOf = (order) => total(itemsOf(order), (l) => l.amount * (l.price || 0));
const coins = {};
/** As \`money\` says it: 1.5 kg at 3.33 is 5.00, and there is no half yen. */
const cents = (n) => { const unit = (coins[currency()] ||= 10 ** new Intl.NumberFormat("en", { style: "currency", currency: currency() }).resolvedOptions().maximumFractionDigits); return Math.round(Number((n * unit).toPrecision(15))) / unit; };
/** What came in for it in parts, and what is still to come. Said to be paid, it is, whatever came in: some pay less by agreement. */
const gotOf = (order) => cents(total(linked("payments", "order", order.id), (p) => p.amount));
const isPaid = (order) => order.paid === "Paid" || (gotOf(order) > 0 && costOf(order) > 0 && gotOf(order) >= cents(costOf(order)));
const leftOf = (order) => (isPaid(order) ? 0 : cents(Math.max(0, costOf(order) - gotOf(order))));
const payWord = (order) => (isPaid(order) ? "Paid" : gotOf(order) > 0 ? "A part was paid" : "Not paid");
/** More than the order comes to is a slip. Without prices nobody can say. */
function payWrong(v, id) {
  const order = TABLES.orders.get(v.order), was = id && TABLES.payments.get(id);
  if (!(v.amount > 0)) return "Give an amount above zero.";
  const left = order ? cents(costOf(order) - gotOf(order) + (was && was.order === v.order ? was.amount : 0)) : 0;
  return order && costOf(order) > 0 && v.amount > left && v.amount !== was?.amount ? \`That is more than is still to come, \${money(Math.max(0, left))}.\` : "";
}
/** For an order with nothing in it: what this customer had the last time, put in with one press. */
function sameAgain(order) {
  const who = order.customer.trim().toLowerCase();
  const last = rows("orders").filter((r) => r.id !== order.id && r.createdAt <= order.createdAt && r.customer.trim().toLowerCase() === who && itemsOf(r).length).sort((a, b) => b.createdAt - a.createdAt)[0];
  if (!last || !mini.can("add", "lines")) return null;
  const items = itemsOf(last).sort((a, b) => a.createdAt - b.createdAt);
  const again = button("Same as last time", "", () => {
    const added = items.map(({ item, amount, price }) => TABLES.lines.add({ order: order.id, item, amount, price }));
    undoToast(\`Added \${count(added.length, "item", "items")}\`, () => { for (const r of added) TABLES.lines.remove(r.id); });
  });
  again.dataset.key = "again";
  return make("div", "toolbar", again, make("span", "sub grow", items.map((l) => \`\${l.amount} × \${l.item}\`).join(", ")));
}`),
  fresh: { lines: js("() => ({ amount: 1 })"), payments: js("(given) => { const o = TABLES.orders.get(given.order); return { amount: (o && leftOf(o)) || null, paidOn: today() }; }") },
  check: { lines: js('(v) => (v.amount > 0 ? "" : "Give an amount above zero.")'), payments: js("payWrong") },
  widget: js(`(own) => {
  const next = own("orders").filter(isOpen).sort(byDate("deliverOn"));
  return next.length
    ? { label: "To deliver", caption: count(next.length, "open order", "open orders"), items: next.map((r) => glance(r.customer, r.status, r.deliverOn, "orders", r.id)) }
    : { label: "To deliver", value: "0", caption: "All delivered" };
}`),
  reminders: js('(own) => own("orders").filter((r) => isOpen(r) && r.deliverOn).map((r) => ({ date: r.deliverOn, set: r.updatedAt, text: `Deliver today: ${line(r.customer, r.address, gotOf(r) > 0 && leftOf(r) > 0 && `${money(leftOf(r))} still to pay`)}` }))'),
  examples: {
    orders: [
      { id: "o1", customer: "Cedar Bakery", status: "Getting ready", deliverOn: on(0), paid: "Paid", address: "12 Station road", phone: "555 0142", notes: "Back door before nine." },
      { id: "o2", customer: "Liam Byrne", status: "New", deliverOn: on(2), paid: "Not paid", address: "4 Mill lane", phone: "555 0171", notes: "" },
      { id: "o3", customer: "Harbour Hotel", status: "New", deliverOn: on(4), paid: "Not paid", address: "1 Quay street", phone: "555 0119", repeats: "Every week", notes: "Ask for Amara at the desk." },
      { id: "o4", customer: "Mei Tanaka", status: "On its way", deliverOn: on(0), paid: "Paid", address: "27 Park view", phone: "", notes: "Leave it with the neighbour." },
      { id: "o5", customer: "Greenfield School", status: "Delivered", deliverOn: on(-3), paid: "Not paid", address: "School lane", phone: "555 0156", notes: "They pay at the end of the month." },
    ],
    lines: [
      { order: "o1", item: "Flour 25 kg", amount: 4, price: 22 },
      { order: "o1", item: "Rye flour 10 kg", amount: 2, price: 14.5 },
      { order: "o2", item: "Birthday cake", amount: 1, price: 48 },
      { order: "o3", item: "Bread rolls", amount: 120, price: 0.6 },
      { order: "o3", item: "Butter 5 kg", amount: 2, price: 41 },
      { order: "o4", item: "Gift box", amount: 1, price: 35 },
      { order: "o5", item: "Sandwich tray", amount: 6, price: 27.5 },
    ],
    payments: [{ order: "o2", amount: 20, paidOn: on(-1), how: "In cash, as a deposit" }],
  },
  plan: {
    who: "Someone who takes orders and brings or sends them: a kitchen, a farm, a maker or a small shop.",
    features: ["Add, edit and remove orders and what is in them, with Undo", "Drag an order from New to Delivered", "See what goes out today and next, late ones first", "Open an order to see its total, change its status and mark it paid", "Search customers, addresses and items; filter by status or payment", "Take a deposit or a payment in parts: how much came in on which day, and what is still to pay", "Say how often a standing order comes back: once it is delivered, the next one is there with its day", "Put in what a customer had the last time with one press"],
    rules: ["Total: for each item, the amount times the price, added up", "Not paid yet: what is still to pay of all orders, which is the total less what came in", "The payment that completes the total makes an order paid; one that says Paid is, whatever came in", "The board leaves out orders delivered more than two weeks ago"],
    widget: "open orders, the soonest delivery first", doneWhen: ["Adding 2 of an item at 10 to an order raises its Total by 20"],
  },
};

const hours: ReadySpec = {
  id: "hours", name: "Client hours", icon: "timer", style: STYLES.hours,
  description: "The hours you work for each client, and how much there is to invoice.",
  tables: {
    clients: { one: "client", many: "clients", title: "name", fields: { name: "text!", hourlyRate: "number", currency: "text", contact: "text", notes: "long" } },
    work: { one: "entry", many: "entries", title: "what", fields: { what: "text!", client: "link!: clients", date: "date!", hours: "number!", rate: "number", invoiced: "yesno" }, labels: { rate: "Hourly rate, if it is another one" } },
  },
  main: "work",
  views: {
    invoice: { kind: "summary", label: "To invoice", about: "the hours not invoiced yet, and what they come to, by client", table: "work", of: js(`() => {
      const open = rows("work").filter((r) => !r.invoiced);
      const week = rows("work").filter((r) => daysTo(r.date) > -7 && daysTo(r.date) <= 0);
      const all = [...rows("clients"), ...TABLES.clients.archived()].filter((c) => openOf(c).length).sort((a, b) => due(b) - due(a)), old = new Set(TABLES.clients.archived().map((c) => c.id)), clients = all.filter((c) => !old.has(c.id));
      return {
        figures: [["To invoice", money(total(open, worth)), hoursWords(open)], ["Last 7 days", hoursWords(week), "worked"]],
        charts: [{ label: "By client", kind: "bars", format: money, empty: "Give your clients an hourly rate to see this.", rows: all.map((c) => ({ label: c.name, value: due(c) })).filter((x) => x.value > 0) }],
        lists: [{ label: "Clients to invoice", table: "clients", records: clients, empty: open.length ? "What is left is for clients who are archived." : "Everything is invoiced." }],
      };
    }`) },
    work: { kind: "list", label: "Work", about: "everything you did, the newest first; tick what is invoiced", table: "work", search: js('(r) => [r.what, nameOf("clients", r.client)]'),
      filters: { Client: js('(r) => nameOf("clients", r.client)'), Invoice: js('(r) => (r.invoiced ? "Invoiced" : "To invoice")') }, sort: js('newestFirst("date")'), group: js('(r) => written(asDate(r.date), { month: "long", year: "numeric" })'), empty: ["No work yet", "Add what you did, for whom and how long it took."] },
    clients: { kind: "list", label: "Clients", about: "each client with their rate", table: "clients", search: js("(r) => [r.name, r.contact]"), sort: js('byName("name")'), empty: ["No clients yet", "Add a client with what an hour costs."] },
  },
  show: {
    clients: { lead: js("(r) => mark(\"\", r.name)"), sub: js("(r) => line(r.hourlyRate === null ? \"No rate yet\" : `${money(r.hourlyRate)} an hour`, openOf(r).length ? `${hoursWords(openOf(r))} to invoice` : \"all invoiced\")"), side: js('(r) => (due(r) ? money(due(r)) : "")') },
    work: { lead: js("(r, from) => (from === \"clients\" ? leaf(r.date) : mark(\"\", nameOf(\"clients\", r.client)))"), sub: js('(r, from) => line(dateWords(r.date), from !== "clients" && nameOf("clients", r.client), hoursWords([r]), r.rate != null && `${money(r.rate)} an hour`)'), side: js("(r) => (worth(r) ? money(worth(r)) : \"\")"), done: js("(r) => r.invoiced"), tick: js("(r) => ({ invoiced: !r.invoiced })"), tickWord: "Invoiced" },
  },
  pages: {
    clients: { sub: js("(r) => r.contact"), figures: js('(r) => [["To invoice", money(due(r)), hoursWords(openOf(r))], ["All hours", hoursWords(linked("work", "client", r.id)), "since you started"]]'), facts: [["Hourly rate", js("r.hourlyRate === null ? \"\" : money(r.hourlyRate)")]], texts: ["notes"],
      lists: [{ table: "work", by: "client", sort: js('(a, b) => a.invoiced - b.invoiced || newestFirst("date")(a, b)'), empty: "No work for this client yet.", every: { words: "All invoiced", keep: js("(r) => !r.invoiced"), makes: js("() => ({ invoiced: true })") } }] },
  },
  headline: js('() => `${money(total(rows("work").filter((r) => !r.invoiced), worth))} to invoice`'),
  helpers: js(`const worth = (r) => r.hours * (r.rate ?? TABLES.clients.get(r.client)?.hourlyRate ?? 0);
const openOf = (client) => linked("work", "client", client.id).filter((r) => !r.invoiced);
/** What a client still has to be invoiced: the hours times the rate. */
const due = (client) => total(openOf(client), worth);
const hoursWords = (records) => count(Math.round(total(records, (r) => r.hours) * 100) / 100, "hour", "hours");
/** A new rate is for the work from now on: what was done before keeps the one it was done for. Undo gives it the new one too. */
function newRate(v, { id, hourlyRate: was }) {
  if (id && was != null && v.hourlyRate !== undefined && v.hourlyRate !== was) setTimeout(() => {
    if (TABLES.clients.get(id)?.hourlyRate !== v.hourlyRate) return;
    const done = TABLES.work.all().filter((r) => r.client === id && r.rate == null && mini.can("edit", "work", r.id)).map((r) => [r, change("work", r.id, { rate: was })]);
    if (done.length) undoToast(\`\${count(done.length, "entry", "entries")} so far \${done.length === 1 ? "stays" : "stay"} at \${money(was)} an hour\`, () => { for (const [before, now] of done) TABLES.work.restore(before, now); });
  });
  return {};
}`),
  after: { clients: js("newRate") },
  fresh: { work: js("() => ({ date: today(), hours: 1 })") },
  check: { work: js('(v) => (!(v.hours > 0 && v.hours <= 24) ? "Give the hours as a number up to 24, like 1.5." : v.rate < 0 ? "Give a rate of zero or more." : "")') },
  widget: js(`(own) => {
  const open = own("clients").filter((c) => openOf(c).length).sort((a, b) => due(b) - due(a));
  return open.length
    ? { label: "To invoice", caption: money(total(open, due)), items: open.map((c) => ({ title: c.name, subtitle: hoursWords(openOf(c)), badge: money(due(c)), table: "clients", record: c.id })) }
    : own("work").some((r) => !r.invoiced)
      ? { label: "To invoice", value: money(total(own("work").filter((r) => !r.invoiced), worth)), caption: "For archived clients" }
      : { label: "To invoice", value: money(0), caption: "Everything is invoiced" };
}`),
  examples: {
    clients: [
      { id: "h1", name: "Nowak Garden Design", hourlyRate: 45, contact: "tomasz@nowakgardens.example", notes: "Invoice on the last day of the month." },
      { id: "h2", name: "Cedar Bakery", hourlyRate: 38, contact: "fatima@cedarbakery.example", notes: "" },
      { id: "h3", name: "Blue Door Studio", hourlyRate: 60, contact: "mei@bluedoor.example", notes: "They want each day on its own line." },
    ],
    work: [
      { what: "Drawings for the back garden", client: "h1", date: on(0), hours: 2.5, invoiced: false },
      { what: "New menu card", client: "h2", date: on(-1), hours: 3, invoiced: false },
      { what: "First ideas for the shop window", client: "h3", date: on(-2), hours: 4, invoiced: false },
      { what: "Call about the new shop", client: "h2", date: on(-3), hours: 0.5, invoiced: false },
      { what: "Visit to the garden", client: "h1", date: on(-5), hours: 1.5, invoiced: false },
      { what: "Price list", client: "h2", date: on(-24), hours: 2, invoiced: true },
      { what: "Photos of the studio", client: "h3", date: on(-33), hours: 5, invoiced: true },
    ],
  },
  plan: {
    who: "Someone who works for clients by the hour and sends their own invoices.",
    features: ["Add, edit and remove work and clients, with Undo", "See what there is to invoice, in all and for each client", "Tick work off when it is invoiced, or all of a client's at once", "Search the work, and filter by client or by what is not invoiced", "Open a client for their rate, hours and everything done for them"],
    rules: ["To invoice: the hours that are not ticked off, times the client's hourly rate", "A client's new rate is for the work from then on: what was done before keeps the rate it was done for", "A client with no rate counts hours and no money"],
    widget: "what to invoice, by client", doneWhen: ["Adding 2 hours for a client with a rate of 45 raises To invoice by 90; ticking it off lowers it again"],
  },
};

const contracts: ReadySpec = {
  id: "contracts", name: "Suppliers and contracts", icon: "bank", style: STYLES.contracts,
  description: "Who you buy from, what each contract costs, and the last day to cancel it.",
  tables: {
    suppliers: { one: "supplier", many: "suppliers", title: "name", fields: { name: "text!", whatFor: "text", contact: "text", email: "email", phone: "text", notes: "long" } },
    contracts: { one: "contract", many: "contracts", title: "contract", labels: { signedPaper: "Signed papers" }, fields: { contract: "text!", supplier: "link!: suppliers", yearlyCost: "number", currency: "text", renewsOn: "date!", daysOfNotice: "number", plan: "choice: Not decided | Keep | Cancel", signedPaper: "files", notes: "long" } },
  },
  main: "contracts",
  views: {
    next: { kind: "list", label: "To decide", about: "contracts to keep or cancel within 90 days, the soonest first", table: "contracts", keep: js("(r) => planOf(r) === \"Not decided\" && daysTo(cancelBy(r)) <= 90 && daysTo(renewsOn(r)) >= 0"), search: js('(r) => [r.contract, nameOf("suppliers", r.supplier)]'),
      sort: js("(a, b) => cancelBy(a).localeCompare(cancelBy(b))"), group: js('(r) => (daysTo(cancelBy(r)) < 0 ? "Too late to cancel" : daysTo(cancelBy(r)) <= 30 ? "Next 30 days" : "Next 90 days")'), empty: ["Nothing to decide now", "A contract shows here 90 days before the last day to cancel it."] },
    contracts: { kind: "list", label: "Contracts", about: "every contract by the day it renews", table: "contracts", search: js('(r) => [r.contract, nameOf("suppliers", r.supplier), r.notes]'), filters: { Plan: js("(r) => planOf(r)") }, order: { Plan: ["Not decided", "Keep", "Cancel"] },
      sort: js("(a, b) => renewsOn(a).localeCompare(renewsOn(b))"), empty: ["No contracts yet", "Add one with the day it renews and the days of notice."] },
    suppliers: { kind: "list", label: "Suppliers", about: "everyone you buy from and what they cost a year", table: "suppliers", search: js("(r) => [r.name, r.whatFor, r.contact, r.email, r.notes]"), sort: js('byName("name")'), empty: ["No suppliers yet", "Add who you buy from, then their contract."] },
  },
  show: {
    suppliers: { lead: js("(r) => mark(\"\", r.name)"), sub: js("(r) => line(r.whatFor, r.contact)"), side: js('(r) => { const cost = total(linked("contracts", "supplier", r.id).filter((c) => c.plan !== "Cancel"), (c) => c.yearlyCost); return cost ? `${money(cost)} a year` : ""; }') },
    contracts: { lead: js('(r) => (planOf(r) === "Not decided" ? leaf(cancelBy(r), daysTo(cancelBy(r)) <= 30) : mark("", nameOf("suppliers", r.supplier)))'), sub: js('(r, from) => line(from !== "suppliers" && nameOf("suppliers", r.supplier), r.plan === "Cancel" ? `${daysTo(r.renewsOn) < 0 ? "ended" : "ends"} ${dateWords(r.renewsOn)}` : daysTo(renewsOn(r)) < 0 ? `renewed ${dateWords(r.renewsOn)}` : planOf(r) === "Keep" ? `renews ${dateWords(renewsOn(r))}` : `cancel by ${dateWords(cancelBy(r))}`)'),
      tag: js('(r) => (daysTo(renewsOn(r)) < 0 && r.plan !== "Cancel" ? "Date has passed" : planOf(r))'), side: js('(r) => (r.yearlyCost === null ? "" : `${money(r.yearlyCost)} a year`)') },
  },
  pages: {
    suppliers: { sub: js("(r) => r.whatFor"), facts: ["contact", "email", "phone"], texts: ["notes"], lists: [{ table: "contracts", by: "supplier", sort: js("(a, b) => renewsOn(a).localeCompare(renewsOn(b))"), empty: "No contract yet." }] },
    contracts: { sub: js('(r) => nameOf("suppliers", r.supplier)'), quick: ["plan"], acts: js('(r) => (planOf(r) !== r.plan ? [["Keep it another year", { renewsOn: renewsOn(r) }]] : [])'), figures: js('(r) => [["Last day to cancel", dateWords(cancelBy(r)), daysTo(cancelBy(r)) < 0 ? "has passed" : count(daysTo(cancelBy(r)), "day left", "days left")], [r.plan === "Cancel" ? "Ends" : "Renews", dateWords(renewsOn(r)), r.daysOfNotice ? `${count(r.daysOfNotice, "day", "days")} of notice` : "no notice needed"], ...(r.yearlyCost === null ? [] : [["Costs", money(r.yearlyCost), "a year"]])]'),
      facts: [], texts: ["signedPaper", "notes"] },
  },
  tones: { "Date has passed": "hot" },
  hues: { "Not decided": HUE.amber, Keep: HUE.green, Cancel: HUE.red },
  headline: js(`() => {
  const cost = total(rows("contracts").filter((r) => r.plan !== "Cancel"), (r) => r.yearlyCost);
  return line(count(rows("contracts").length, "contract", "contracts"), cost > 0 && \`\${money(cost)} a year\`);
}`),
  // A contract that is kept goes on by itself, so nothing is written on its day: nobody may have the app open then. What is kept is the day
  // the decision was for. `renewsOn` reads the next one from it, and a new decision is written with that day (`after`).
  helpers: js(`/** The first day it renews from \`day\` on, a year at a time. One from a 29 February comes back to that day. */
function yearsOn(r, day) {
  const [y, m, d] = r.renewsOn.split("-").map(Number), on = (year) => dayOf(new Date(year, m - 1, Math.min(d, new Date(year, m, 0).getDate())));
  const now = asDate(day).getFullYear();
  return on(now) >= day && now > y ? on(now) : on(Math.max(now, y) + 1);
}
/** The day it renews next. One that was kept goes on by itself. */
function renewsOn(r) {
  return r.plan !== "Keep" || r.renewsOn >= today() ? r.renewsOn : yearsOn(r, today());
}
/** One that was kept is to decide again once the last day to cancel comes near. */
const planOf = (r) => (r.plan === "Keep" && renewsOn(r) !== r.renewsOn && daysTo(cancelBy(r)) <= 90 ? "Not decided" : r.plan);
/** The last day to say no: the day it renews less the days of notice. */
function cancelBy(r) {
  const d = asDate(renewsOn(r));
  d.setDate(d.getDate() - (r.daysOfNotice || 0));
  return dayOf(d);
}`),
  fresh: { contracts: js("() => ({ daysOfNotice: 30 })") },
  after: { contracts: js("(v, was) => (v.plan && was.plan && v.plan !== was.plan && (v.renewsOn ?? was.renewsOn) === was.renewsOn && renewsOn(was) !== was.renewsOn ? { renewsOn: renewsOn(was) } : {})") },
  check: { contracts: js('(v) => (v.daysOfNotice < 0 || v.daysOfNotice > 730 ? "Give the days of notice as a number up to 730." : "")') },
  widget: js(`(own) => {
  const next = own("contracts").filter((r) => planOf(r) === "Not decided" && renewsOn(r) >= today()).sort((a, b) => cancelBy(a).localeCompare(cancelBy(b)));
  return next.length
    ? { label: "Last day to cancel", items: next.map((r) => glance(r.contract, nameOf("suppliers", r.supplier), cancelBy(r), "contracts", r.id)) }
    : { label: "Contracts", value: String(own("contracts").length), caption: "Nothing to decide" };
}`),
  reminders: js(`(own) => own("contracts").filter((r) => r.plan !== "Cancel").map((was) => {
  // One that is kept has been decided up to its day, so the reminder is for the year after, also where nobody opens the app until then.
  const next = asDate(was.renewsOn);
  next.setDate(next.getDate() + 1);
  const r = was.plan === "Keep" && was.renewsOn >= today() ? { ...was, renewsOn: yearsOn(was, dayOf(next)) } : was, week = asDate(cancelBy(r));
  week.setDate(week.getDate() - 7);
  return { date: dayOf(week), set: r.updatedAt, text: \`\${line(r.contract, nameOf("suppliers", r.supplier))}: the last day to cancel is \${dateWords(cancelBy(r))}\` };
})`),
  examples: {
    suppliers: [
      { id: "u1", name: "Harbour Foods", whatFor: "Fruit and vegetables", contact: "Sofia Rossi", email: "orders@harbourfoods.example", phone: "555 0119", notes: "Order before noon for the next day." },
      { id: "u2", name: "Clearwater Cleaning", whatFor: "Cleaning", contact: "Kwame Mensah", email: "hello@clearwater.example", phone: "555 0190", notes: "" },
      { id: "u3", name: "North Telecom", whatFor: "Phones and internet", contact: "", email: "", phone: "555 0100", notes: "" },
      { id: "u4", name: "Oak Insurance", whatFor: "Insurance", contact: "Fatima Haddad", email: "fatima@oakinsurance.example", phone: "", notes: "" },
    ],
    contracts: [
      { contract: "Internet for the shop", supplier: "u3", yearlyCost: 720, renewsOn: on(44), daysOfNotice: 30, plan: "Not decided", notes: "A faster line costs the same with the other company on our street." },
      { contract: "Office cleaning", supplier: "u2", yearlyCost: 4680, renewsOn: on(118), daysOfNotice: 60, plan: "Not decided", notes: "Twice a week. The price went up last year." },
      { contract: "Weekly delivery", supplier: "u1", yearlyCost: 9100, renewsOn: on(200), daysOfNotice: 30, plan: "Keep", notes: "" },
      { contract: "Shop insurance", supplier: "u4", yearlyCost: 1340, renewsOn: on(81), daysOfNotice: 30, plan: "Not decided", notes: "" },
      { contract: "Mobile phones", supplier: "u3", yearlyCost: 960, renewsOn: on(23), daysOfNotice: 14, plan: "Cancel", notes: "Letter sent. They confirmed it." },
    ],
  },
  plan: {
    who: "Someone who looks after what a small business, club or home pays for on a contract.",
    features: ["Add, edit and remove suppliers and contracts, with Undo", "See which contracts to keep or cancel soon, with the last day to cancel", "Open a contract to decide, read its dates and keep the signed papers with it", "Open a supplier for who to call and all their contracts", "Search everything, and filter by what was decided"],
    rules: ["The last day to cancel: the day it renews less the days of notice", "To decide: not decided, with that day within 90 days", "A contract that is kept goes on a year after the day it renews, and is to decide again when the next last day to cancel comes near", "The cost a year leaves out what will be cancelled"],
    widget: "the last days to cancel, soonest first", doneWhen: ["A contract that renews in 40 days with 30 days of notice says 10 days left to cancel", "Setting a contract whose date has passed to Keep moves it to the next year"],
  },
};

const accounts: ReadySpec = {
  id: "accounts", name: "Customer accounts", icon: "growth", style: STYLES.accounts,
  description: "The customers your team looks after: how each is doing, renewals, meetings and what to do next.",
  tables: {
    accounts: { one: "account", many: "accounts", title: "name", fields: { name: "text!", owner: "text", health: "choice: Good | Watch | At risk | Left", why: "text", contact: "text", about: "long" }, labels: { contact: "Who to call" } },
    renewals: { one: "renewal", many: "renewals", title: "plan", fields: { plan: "text!", account: "link!: accounts", renewsOn: "date!", yearlyValue: "number", currency: "text", status: "choice: Not started | In talks | Renewed | Not renewing", comesBack: "repeat: renewsOn", notes: "long" }, labels: { plan: "What they buy" } },
    followups: { one: "follow-up", many: "follow-ups", title: "what", fields: { what: "text!", account: "link: accounts", meeting: "link: meetings", who: "text", due: "date", repeats: "repeat: due", done: "yesno" } },
    meetings: { one: "meeting", many: "meetings", title: "about", fields: { about: "text!", account: "link!: accounts", date: "date!", who: "text", said: "long" }, labels: { who: "Who was there", said: "What was said" } },
  },
  main: "accounts",
  views: {
    accounts: { kind: "list", label: "Accounts", about: "every account by its health, those at risk first", table: "accounts", search: js('(r) => [r.name, r.owner, r.why, r.contact, r.about, ...linked("meetings", "account", r.id).flatMap((m) => [m.about, m.who, m.said])]'), filters: { Owner: js("(r) => r.owner"), "Last meeting": js('(r) => (stays(r) ? (quiet(r) > 30 ? "Over 30 days ago" : "Last 30 days") : "")') }, sort: js('(a, b) => HEALTH.indexOf(a.health) - HEALTH.indexOf(b.health) || byName("name")(a, b)'), group: js("(r) => r.health"), empty: ["No accounts yet", "Add a customer you look after, then when they renew."] },
    todo: { kind: "list", label: "Follow-ups", about: "what the team still has to do for its customers, late ones first", table: "followups", keep: js("(r) => !r.done"), search: js('(r) => [r.what, r.who, nameOf("accounts", r.account)]'),
      filters: { Person: js("(r) => r.who") }, sort: js('byDate("due")'), group: js("(r) => dueGroup(r.due)"), empty: ["Nothing to do", "Add what you promised, with who does it and by when."] },
    renewals: { kind: "list", label: "Renewals", about: "what renews next, by date, with what it is worth", table: "renewals", keep: js("isOpen"), search: js('(r) => [r.plan, nameOf("accounts", r.account), r.notes]'),
      filters: { Owner: js("ownerOf") }, sort: js('byDate("renewsOn")'), group: js('(r) => (daysTo(r.renewsOn) < 0 ? "Date has passed" : daysTo(r.renewsOn) <= 90 ? "Next 90 days" : "Later")'), empty: ["No renewals yet", "Add what a customer buys, with the day it renews."] },
    meetings: { kind: "list", label: "Meetings", about: "every meeting and call, those to come first, then the newest", table: "meetings", search: js('(r) => [r.about, nameOf("accounts", r.account), r.who, r.said]'),
      sort: js('newestFirst("date")'), group: js('(r) => (daysTo(r.date) > 0 ? "Coming up" : written(asDate(r.date), { month: "long", year: "numeric" }))'), empty: ["No meetings yet", "Write down a call or a meeting while you still remember it."] },
  },
  show: {
    accounts: { lead: js("(r) => mark(\"\", r.name)"), sub: js("(r) => line(r.owner, stays(r) && spoken(r), r.why)"), side: js("(r) => { const next = nextOf(r); return next && stays(r) ? `${goes(next)} ${nearWords(next.renewsOn)}` : \"\"; }"), done: js("(r) => !stays(r)") },
    renewals: { title: js('(r, from) => (from === "accounts" ? r.plan : line(nameOf("accounts", r.account), r.plan))'), sub: js('(r, from) => line(from !== "accounts" && ownerOf(r), !settled(r) && r.status, r.yearlyValue !== null && `${money(r.yearlyValue)} a year`, !r.comesBack && "only once")'),
      due: js("(r) => r.renewsOn"), done: js("settled"), tick: js('(r) => ({ status: settled(r) ? "In talks" : "Renewed" })'), tickWord: "Renewed" },
    followups: { lead: js("(r) => face(r.who)"), sub: js('(r, from) => line(from !== "accounts" && nameOf("accounts", r.account), r.who, often(r.repeats))'), due: js("(r) => r.due"), done: js("(r) => r.done"), tick: js("(r) => ({ done: !r.done })"), tickWord: "Done" },
    meetings: { lead: js("(r) => leaf(r.date)"), sub: js('(r, from) => { const left = linked("followups", "meeting", r.id).filter((f) => !f.done).length; return line(from !== "accounts" && nameOf("accounts", r.account), dateWords(r.date), r.who, left > 0 && `${left} to do`); }') },
  },
  pages: {
    accounts: { sub: js("(r) => line(r.owner, stays(r) && spoken(r))"), quick: ["health"], figures: js('(r) => { const next = nextOf(r), value = worth(r); return [...(next ? [[capital(goes(next)), dateWords(next.renewsOn), next.status]] : []), ...(value ? [["Worth", money(value), "a year"]] : [])]; }'), facts: ["why", "contact"], texts: ["about"],
      lists: [{ table: "followups", by: "account", sort: js('(a, b) => a.done - b.done || byDate("due")(a, b)'), empty: "Nothing to do for them." }, { table: "meetings", by: "account", sort: js('newestFirst("date")'), empty: "No meeting yet." }, { table: "renewals", by: "account", sort: js('newestFirst("renewsOn")'), empty: "Add what they buy, and when it renews." }],
      others: { kind: "request", many: "requests", ask: ["Do your customers ask for help in {app}?", "What each one asked for then stands here, as far as you may see it there."], person: js('(r) => (r.contact || "").split(/[,;(@\\d]/)[0]'), by: ["from", "customer", "client", "askedBy"], over: ["Done"],
        sub: js("(v) => line(v.came && dateWords(v.came.slice(0, 10)), v.topic, v.who || v.takenBy)"), sort: js('(a, b) => String(b.values.came || "").localeCompare(String(a.values.came || ""))'), empty: "They have not asked for anything." } },
    meetings: { sub: js('(r) => line(nameOf("accounts", r.account), dateWords(r.date))'), facts: ["who"], texts: ["said"], lists: [{ table: "followups", by: "meeting", sort: js('(a, b) => a.done - b.done || byDate("due")(a, b)'), empty: "Nothing agreed yet." }] },
  },
  tones: { "At risk": "hot", Left: "calm" },
  hues: { Good: HUE.green, Watch: HUE.amber, "At risk": HUE.red, Left: HUE.grey },
  headline: js(`() => {
  const all = rows("accounts").filter(stays), risk = all.filter((r) => r.health === "At risk").length;
  const soon = rows("renewals").filter((r) => isOpen(r) && goes(r) === "renews" && daysTo(r.renewsOn) <= 30).length;
  const value = total(all, worth);
  return line(count(all.length, "account", "accounts"), value > 0 && \`\${money(value)} a year\`, risk > 0 && \`\${risk} at risk\`, soon > 0 && \`\${count(soon, "renewal", "renewals")} in 30 days\`);
}`),
  helpers: js(`const HEALTH = ["At risk", "Watch", "Good", "Left"];
const stays = (r) => r.health !== "Left";
const settled = (r) => r.status === "Renewed";
/** One the customer said no to counts until its day. */
const isOpen = (r) => !settled(r) && TABLES.accounts.get(r.account)?.health !== "Left" && (r.status !== "Not renewing" || daysTo(r.renewsOn) >= 0);
const goes = (r) => (r.status === "Not renewing" ? "ends" : "renews");
const nextOf = (account) => linked("renewals", "account", account.id).filter(isOpen).sort(byDate("renewsOn"))[0];
const worth = (account) => total(linked("renewals", "account", account.id).filter(isOpen), (r) => r.yearlyValue);
const ownerOf = (r) => (r.account && TABLES.accounts.get(r.account)?.owner) || "";
/** The days since the last meeting, or since the account was added. */
const lastMet = (account) => linked("meetings", "account", account.id).filter((m) => daysTo(m.date) <= 0).sort(newestFirst("date"))[0]?.date;
const quiet = (account) => -daysTo(lastMet(account) || dayOf(new Date(account.createdAt)));
const spoken = (account) => { const date = lastMet(account); return date ? \`last spoken \${dateWords(date)}\` : "not spoken yet"; };`),
  hands: { accounts: "owner", followups: "who" },
  fresh: { meetings: js("() => ({ date: today() })"), followups: js("(given) => ({ account: TABLES.meetings.get(given.meeting)?.account })"), renewals: js('() => ({ comesBack: "Every year" })') },
  check: { renewals: js('(v) => (v.yearlyValue < 0 ? "What it is worth cannot be below zero." : "")') },
  widget: js(`(own) => {
  const open = own("followups").filter((r) => !r.done).sort(byDate("due"));
  return open.length
    ? { label: "Follow-ups", caption: \`\${open.length} to do\`, items: open.map((r) => glance(r.what, nameOf("accounts", r.account), r.due, "followups", r.id)) }
    : { label: "Follow-ups", value: "0", caption: "Nothing to do" };
}`),
  reminders: js(`(own) => [...own("followups").filter((r) => !r.done && r.due).map((r) => ({ date: r.due, set: r.updatedAt, text: line(r.what, nameOf("accounts", r.account)) })), ...own("renewals").filter((r) => r.status === "Not started" && isOpen(r)).map((r) => {
  const early = asDate(r.renewsOn);
  early.setDate(early.getDate() - 60);
  return { date: dayOf(early), set: r.updatedAt, text: \`\${line(nameOf("accounts", r.account), r.plan)} renews \${dateWords(r.renewsOn)}\` };
})]`),
  examples: {
    accounts: [
      { id: "a1", name: "Birch Dental", owner: "Amara", health: "At risk", why: "Half the team stopped using it", contact: "Elif Yilmaz, 555 0142", about: "Four practices, one desk." },
      { id: "a2", name: "Harbour Hotels", owner: "Jonas", health: "Good", why: "", contact: "Liam Byrne" },
      { id: "a3", name: "Cedar Bakery", owner: "Amara", health: "Watch", why: "The person who knew it best has left", contact: "Sofia Rossi, 555 0177" },
      { id: "a4", name: "Northside School", owner: "Mei", health: "Good", why: "", contact: "Kwame Mensah", about: "Closed in the school holidays." },
    ],
    renewals: [
      { plan: "Team plan, 40 seats", account: "a1", renewsOn: on(38), yearlyValue: 9600, status: "In talks", comesBack: "Every year", notes: "They ask for a lower price for the two small practices." },
      { plan: "Team plan, 120 seats", account: "a2", renewsOn: on(150), yearlyValue: 24000, status: "Not started", comesBack: "Every year" },
      { plan: "Starter plan", account: "a3", renewsOn: on(17), yearlyValue: 1800, status: "Not started", comesBack: "Every year" },
      { plan: "School plan", account: "a4", renewsOn: on(83), yearlyValue: 3200, status: "Not started", comesBack: "Every year" },
    ],
    meetings: [
      { id: "m1", about: "Why the desk stopped using it", account: "a1", date: on(-6), who: "Elif Yilmaz, Amara", said: "The new people were never shown how it works. Elif wants a session for each practice first." },
      { id: "m2", about: "Look back at the quarter", account: "a2", date: on(-21), who: "Liam Byrne, Jonas", said: "All six hotels are on it. Liam would like to see hours by hotel." },
      { id: "m3", about: "First call with the new manager", account: "a3", date: on(3), who: "Sofia Rossi, Amara", said: "" },
      { about: "Start of term", account: "a4", date: on(-47), who: "Kwame Mensah, Mei", said: "" },
    ],
    followups: [
      { what: "Set up a session for each practice", account: "a1", meeting: "m1", who: "Amara", due: on(1), done: false },
      { what: "Send the price for two small practices", account: "a1", meeting: "m1", who: "Jonas", due: on(-1), done: false },
      { what: "Show Liam the hours by hotel", account: "a2", meeting: "m2", who: "Jonas", due: on(5), done: false },
      { what: "Ask how the month went", account: "a4", who: "Mei", due: on(8), repeats: "Every month", done: false },
    ],
  },
  plan: {
    who: "A small team that looks after customers they already have: customer success, account managers, an agency.",
    features: ["Add, edit and remove accounts, renewals, meetings and follow-ups, with Undo", "Search finds what was said in a meeting too", "See the accounts at risk first, with why and when somebody last spoke to them", "Write down a meeting, and add what was agreed right there with who and by when", "See what renews next with what it is worth; a renewed one comes back a year later by itself", "Filter the accounts by who looks after them, and by who nobody has spoken to for 30 days", "See on an account what they asked for in the app where the team answers customers, once the person allowed it; a press opens it there"],
    rules: ["Last spoken is the newest meeting up to today", "An account is worth what its open renewals say; one the customer said no to counts until its day", "The line at the top counts no account that left", "A request is from an account when it is from its name or from who to call there", "An account handed over in Mini has the new owner"],
    widget: "what to do next for customers, soonest first", doneWhen: ["Setting a renewal to Renewed adds the next one a year later, not started", "A follow-up added on a meeting is on its account's page too"],
  },
};

export const TRADE: readonly ReadySpec[] = [stock, orders, hours, contracts, accounts];
