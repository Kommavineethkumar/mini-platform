// A made-up shop with a sign-in, for trying a website as an API in a real browser: a session cookie no script can read, a token against
// forged requests on the page and one in the page's storage, JSON and GraphQL behind buttons, and a plain form. It notes what it was asked.
import { createServer } from "node:http";
import { randomBytes } from "node:crypto";

const PRODUCTS = [["Rope, 20 m", 24.5], ["Deck lamp", 61], ["Rope ladder", 88], ["Fender", 19.9], ["Anchor, 5 kg", 74], ["Lamp oil", 9.5]].map(([name, price], i) => ({ id: 300 + i, name, price, currency: "EUR", inStock: i !== 3 }));
const page = (title, body, head = "") => `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>${title}</title>${head}</head><body><h1>${title}</h1>${body}</body></html>`;
const APP = String.raw`
const csrf = () => document.querySelector("meta[name=csrf-token]").content, bearer = () => JSON.parse(localStorage.getItem("harbor.auth")).tokens.access;
const get = (u, h = {}) => fetch(u, { headers: h }).then((r) => r.json()), show = (id, v) => { document.getElementById(id).textContent = JSON.stringify(v); };
get("/api/v1/orders?page=1").then((r) => show("orders", r));
fetch("/metrics/collect", { method: "POST", body: JSON.stringify({ page: "account" }) });
document.getElementById("find").addEventListener("submit", (e) => { e.preventDefault(); get("/api/v1/products?q=" + encodeURIComponent(document.getElementById("q").value) + "&limit=20").then((r) => show("found", r)); });
document.getElementById("open").onclick = () => get("/api/v1/orders/" + document.getElementById("no").value).then((r) => show("order", r));
document.getElementById("cancel").onclick = () => fetch("/api/v1/orders/" + document.getElementById("no").value + "/cancel", { method: "POST", headers: { "Content-Type": "application/json", "X-CSRF-Token": csrf(), "Idempotency-Key": crypto.randomUUID() }, body: JSON.stringify({ reason: document.getElementById("why").value, notify: true }) }).then((r) => r.json()).then((r) => show("order", r));
document.getElementById("points").onclick = () => { const x = new XMLHttpRequest(); x.open("GET", "/gateway/points"); x.setRequestHeader("Authorization", "Bearer " + bearer()); x.onload = () => show("order", JSON.parse(x.responseText)); x.send(); };
document.getElementById("add").onclick = () => fetch("/graphql", { method: "POST", headers: { "content-type": "application/json", "x-csrf-token": csrf() }, body: JSON.stringify({ operationName: "AddToBasket", query: "mutation AddToBasket($productId: ID!, $quantity: Int!) { addToBasket(productId: $productId, quantity: $quantity) { count total } }", variables: { productId: "301", quantity: 2 } }) }).then((r) => r.json()).then((r) => show("order", r));
document.getElementById("ready").textContent = "ready";
`;

export function shop() {
  const log = [], sessions = new Map(), orders = new Map([[1041, { id: 1041, item: "Fender", total: 19.9, status: "delivered" }], [1042, { id: 1042, item: "Rope ladder", total: 88, status: "on its way" }], [1043, { id: 1043, item: "Deck lamp", total: 61, status: "on its way" }]]);
  const state = { log, orders, sessions, basket: 0, wait: 0, mode: "", signIn(user = "ada") { const sid = randomBytes(12).toString("hex"); sessions.set(sid, { user, csrf: `Cx${randomBytes(16).toString("hex")}`, bearer: `eyJhbGciOiJub25lIn0.${Buffer.from(user + randomBytes(9).toString("hex")).toString("base64url")}.${randomBytes(12).toString("base64url")}` }); return sid; } };
  const server = createServer(async (req, res) => {
    const u = new URL(req.url, "http://x"), chunks = [];
    for await (const c of req) chunks.push(c);
    const body = Buffer.concat(chunks).toString(), sid = /(?:^|; )sid=(\w+)/.exec(req.headers.cookie ?? "")?.[1], me = sessions.get(sid);
    log.push({ method: req.method, url: req.url, body, headers: req.headers, me: me?.user });
    if (state.wait) await new Promise((r) => setTimeout(r, state.wait));
    const say = (status, v, type = "application/json", more = {}) => { res.writeHead(status, { "content-type": type, ...more }); res.end(typeof v === "string" ? v : JSON.stringify(v)); };
    const html = (v, more) => say(200, v, "text/html; charset=utf-8", more), api = (f) => (me ? f() : say(401, { error: "Please sign in" })), safe = (f) => api(() => (req.headers["x-csrf-token"] === me.csrf ? f() : say(403, { message: "Bad token" })));
    const p = u.pathname;
    if (p === "/robots.txt") return say(200, "User-agent: *\nDisallow:\n", "text/plain");
    if (p === "/signin" && req.method === "GET") return html(page("Sign in", `<form method="post" action="/signin"><input name="user"><input type="password" name="password"><button>Sign in</button></form>`));
    if (p === "/signin") return say(302, "", "text/plain", { location: "/account", "set-cookie": `sid=${state.signIn(new URLSearchParams(body).get("user") || "ada")}; Path=/; HttpOnly; SameSite=Lax` });
    if (p === "/account") return me ? html(page("Your account", `<p id="ready"></p><form id="find" action="/products"><label for="q">Search products</label><input id="q" name="q"><button>Search</button></form><label for="no">Order number</label><input id="no"><button id="open">Show order</button><label for="why">Reason</label><input id="why"><button id="cancel">Cancel order</button><button id="points">Your points</button><button id="add">Add to basket</button><pre id="orders"></pre><pre id="found"></pre><pre id="order"></pre><script>localStorage.setItem("harbor.auth", ${JSON.stringify(JSON.stringify({ user: me.user, tokens: { access: me.bearer } }))})</script><script>${APP}</script>`, `<meta name="csrf-token" content="${me.csrf}">`)) : say(302, "", "text/plain", { location: "/signin" });
    if (p === "/contact" && req.method === "GET") return html(page("Write to us", `<form method="post" action="/contact"><input type="hidden" name="form_token" value="${me?.csrf ?? "none"}"><input type="hidden" name="lang" value="en"><label>Your name <input name="name" required></label><label>Topic <select name="topic"><option value="order">An order</option><option value="other">Something else</option></select></label><label>Message <textarea name="message"></textarea></label><button>Send message</button></form>`));
    if (p === "/contact") { const f = new URLSearchParams(body); return f.get("form_token") === (me?.csrf ?? "none") ? html(page("Thank you", `<p>We got your message about ${f.get("topic")}, ${f.get("name")}, and will write back.</p>`)) : say(419, page("Expired", "<p>This page has expired.</p>"), "text/html"); }
    if (state.mode === "down" && p.startsWith("/api/")) return say(503, { error: "Down for a moment" });
    if (p === "/api/v1/orders") return api(() => say(200, { orders: [...orders.values()], page: Number(u.searchParams.get("page") ?? 1), sessionToken: me.bearer }));
    const one = /^\/api\/v1\/orders\/(\d+)(\/cancel)?$/.exec(p), order = orders.get(Number(one?.[1]));
    if (one && !one[2]) return api(() => (order ? say(200, order) : say(404, { message: "There is no such order" })));
    if (one) return safe(() => { if (!order) return say(404, { message: "There is no such order" }); if (order.status === "delivered") return say(409, { message: "It was delivered already" }); order.status = "cancelled"; order.reason = JSON.parse(body).reason; if (state.mode === "silent") return res.destroy(); return say(200, { ok: true, order }); });
    if (p === "/api/v1/products") { const q = (u.searchParams.get("q") ?? "").toLowerCase(); return api(() => say(200, { results: PRODUCTS.filter((x) => x.name.toLowerCase().includes(q)), total: PRODUCTS.length })); }
    if (p === "/products") return html(page("Products", `<ul>${PRODUCTS.filter((x) => x.name.toLowerCase().includes((u.searchParams.get("q") ?? "").toLowerCase())).map((x) => `<li>${x.name}, €${x.price}</li>`).join("")}</ul>`));
    if (p === "/gateway/points") return me && req.headers.authorization === `Bearer ${me.bearer}` ? say(200, { points: 240, level: "Mate" }) : say(401, { error: "No token" });
    if (p === "/graphql") return safe(() => { const g = JSON.parse(body); state.basket += g.variables.quantity; return say(200, { data: { addToBasket: { count: state.basket, total: 61 * state.basket } } }); });
    // Does it, and leads on to another page, as shops do.
    if (p.startsWith("/done/then/")) return say(302, "", "text/plain", { location: `/${p.slice(11)}` });
    if (p === "/metrics/collect") return say(204, "");
    return say(404, page("Not here", "<p>There is no page at this address.</p>"), "text/html");
  });
  return Object.assign(state, { server, listen: (port = 0, host = "127.0.0.1") => new Promise((done) => server.listen(port, host, () => done(`http://${host}:${server.address().port}`))), close: () => new Promise((done) => { server.closeAllConnections?.(); server.close(done); }) });
}
if (process.argv[1]?.endsWith("shop.fixture.mjs")) { const s = shop(); console.log(await s.listen(Number(process.argv[2] ?? 0))); }
