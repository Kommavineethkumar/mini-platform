// Watches in other languages than English (docs/design/watch-languages.md) in the real Mini: the sentence as a person writes it, on small
// shops and stations that write the same language. No AI service is set up, and none may be asked for.
//
//   MINI_WATCH_SITE=93.184.216.34:80 node tools/e2e/page-watch-languages.mjs --binary target/debug/mini
//
// Not in the gate, for the same reason as page-watch.mjs: the site has to answer at a public address that belongs to this machine alone.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import http from "node:http";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

const arg = (n) => { const i = process.argv.indexOf(n); return i > 0 ? process.argv[i + 1] : undefined; };
const BIN = resolve(arg("--binary") ?? "target/debug/mini"), APP = "dev.mini.browser", [ip, port = "80"] = (process.env.MINI_WATCH_SITE ?? "93.184.216.34:80").split(":");
const SITE = `http://${ip}${port === "80" ? "" : `:${port}`}`, sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let failures = 0;
const check = async (name, fn) => { try { await fn(); console.log(`ok    ${name}`); } catch (e) { failures++; console.log(`FAIL  ${name}\n      ${String(e.message ?? e).slice(0, 700)}`); } };

/** What is asked, the page at first, a page that is no news yet, and the page that is. `said`: what the event shows of it. */
const TRIES = [
  { lang: "de", ask: "Sag mir Bescheid, wenn der Preis unter 1.200 € fällt", rule: { kind: "price", below: 1200, u: "EUR" }, was: ["<h1>Espressomaschine</h1>", "<p>1.349,00 €</p>", "<p>Auf Lager</p>", "<button>In den Warenkorb</button>"], same: { "1.349,00 €": "1.299,00 €" }, now: { "1.349,00 €": "1.199,00 €" } },
  { lang: "fr", ask: "Préviens-moi quand c'est de nouveau en stock", rule: { kind: "stock" }, was: ["<h1>Bouilloire</h1>", "<p>49,90 €</p>", "<p>Épuisé</p>", "<button>Prévenez-moi quand il est disponible</button>"], same: { "49,90 €": "44,90 €" }, now: { "Épuisé": "En stock", "Prévenez-moi quand il est disponible": "Ajouter au panier" } },
  { lang: "es", ask: "avísame cuando desaparezca «Entradas agotadas»", rule: { kind: "says", words: "Entradas agotadas", not: true }, was: ["<h1>Concierto</h1>", "<p>Entradas agotadas</p>", "<p>Actualizado el 3 de enero</p>"], same: { "3 de enero": "4 de febrero" }, now: { "Entradas agotadas": "Comprar entradas" } },
  { lang: "it", ask: "avvisami se cambia qualcosa nella pagina", rule: { kind: "change" }, was: ["<h1>Avvisi</h1>", "<p>La biblioteca comunale resta aperta per tutta la settimana.</p>", "<p>Aggiornato il 3 gennaio alle 10:15</p>", "<p>1.204 visualizzazioni</p>"], same: { "3 gennaio alle 10:15": "4 febbraio alle 11:20", "1.204": "1.311" }, now: { "resta aperta per tutta la settimana": "chiude da lunedì per lavori di restauro" } },
  { lang: "hi", ask: "जब कीमत ₹१,००० से कम हो तो मुझे बताना", rule: { kind: "price", below: 1000, u: "INR" }, was: ["<h1>तांबे की केतली</h1>", "<p>एमआरपी <s>₹१,९९९</s></p>", "<p>कीमत ₹१,२९९</p>", "<button>कार्ट में डालें</button>"], same: { "₹१,२९९": "₹१,१९९" }, now: { "₹१,२९९": "₹९४९" } },
  { lang: "en", ask: "price 1000 se kam ho jaye to batao", rule: { kind: "price", below: 1000 }, was: ["<h1>Copper Kettle</h1>", "<p>Rs. 1,299</p>", "<button>Abhi kharidein</button>"], same: { "1,299": "1,199" }, now: { "1,299": "949" }, path: "/in/" },
  { lang: "en", ask: "tell me when the price is under ₹1.2 Cr", rule: { kind: "price", below: 12000000, u: "INR" }, was: ["<h1>Flat in Adyar</h1>", "<p>₹1.35 Cr</p>", "<button>Contact seller</button>"], same: { "₹1.35 Cr": "₹1 crore 25 lakh" }, now: { "₹1.35 Cr": "₹95 L" }, path: "/flat/" },
  { lang: "ta", ask: "மீண்டும் stockல வந்தா சொல்லு", rule: { kind: "stock" }, was: ["<h1>பித்தளை விளக்கு</h1>", "<p>விலை ₹1,899</p>", "<p>கையிருப்பில் இல்லை</p>"], same: { "₹1,899": "₹1,799" }, now: { "கையிருப்பில் இல்லை": "கையிருப்பில் உள்ளது", "</main>": "<button>கார்ட்டில் சேர்க்கவும்</button></main>" } },
  { lang: "te", ask: "ధర తగ్గితే చెప్పండి", rule: { kind: "price" }, was: ["<h1>చెక్క బొమ్మ</h1>", "<p>ధర ₹450</p>", "<button>కార్ట్‌కు జోడించండి</button>"], same: {}, now: { "₹450": "₹399" } },
  { lang: "bn-BD", ask: "দাম ৩,০০০ টাকার নিচে নামলে জানাবেন", rule: { kind: "price", below: 3000 }, was: ["<h1>জামদানি শাড়ি</h1>", "<p>আগের দাম ৪,৫০০ টাকা</p>", "<p>দাম ৩,২৫০ টাকা</p>", "<button>কার্টে যোগ করুন</button>"], same: { "৩,২৫০": "৩,১০০" }, now: { "৩,২৫০": "২,৯০০" } },
  { lang: "mr", ask: "गाडीची वेळ किंवा प्लॅटफॉर्म बदलला तर लगेच कळवा", rule: { kind: "details" }, was: ["<h1>पुणे ते मुंबई</h1>", "<p>प्लॅटफॉर्म ४</p>", "<p>सुटण्याची वेळ १०:१५</p>", "<p>अपडेट: १०:०१</p>"], same: { "अपडेट: १०:०१": "अपडेट: १०:०६" }, now: { "प्लॅटफॉर्म ४": "प्लॅटफॉर्म ७" } },
  { lang: "ur", ask: "جب یہ دوبارہ دستیاب ہو تو بتائیں", rule: { kind: "stock" }, was: ["<h1>چمڑے کا بٹوہ</h1>", "<p>قیمت ۲٬۴۵۰ روپے</p>", "<p>اسٹاک میں نہیں ہے</p>"], same: { "۲٬۴۵۰": "۲٬۳۰۰" }, now: { "اسٹاک میں نہیں ہے": "اسٹاک میں ہے" } },
];
/** A page with fewer than some twenty words is a shell to the watcher, so each has a few plain sentences too. */
const PLAIN = {
  de: "Eine kurze Beschreibung mit ein paar Sätzen, damit die Seite etwas zu lesen hat.", fr: "Une courte description de quelques phrases pour que la page ait de quoi lire.", es: "Una descripción breve de unas frases para que la página tenga algo que leer.", it: "Una breve descrizione di poche frasi perché la pagina abbia qualcosa da leggere.", en: "A short description of a few sentences so the page has something to read.",
  hi: "यह एक छोटा सा विवरण है ताकि पेज पर पढ़ने के लिए कुछ लिखा हो।", ta: "இது ஒரு சிறிய விளக்கம், பக்கத்தில் படிக்க ஏதாவது இருக்க வேண்டும் என்பதற்காக.", te: "ఇది ఒక చిన్న వివరణ, పేజీలో చదవడానికి ఏదైనా ఉండాలని రాసినది.", "bn-BD": "এটি একটি ছোট বিবরণ, যাতে পাতায় পড়ার মতো কিছু থাকে।", mr: "हे एक छोटेसे वर्णन आहे, म्हणजे पानावर वाचायला काहीतरी असेल.", ur: "یہ ایک مختصر تفصیل ہے تاکہ صفحے پر پڑھنے کے لیے کچھ ہو۔",
};
const pageOf = (t, swaps = {}) => { let h = `<!doctype html><html lang="${t.lang}"><head><meta charset="utf-8"><title>${/<h1>(.*?)<\/h1>/.exec(t.was[0])?.[1]}</title></head><body><main>${t.was.join("")}${`<p>${PLAIN[t.lang]}</p>`.repeat(4)}</main></body></html>`; for (const [a, b] of Object.entries(swaps)) { assert.ok(h.includes(a), `${t.lang}: ${a}`); h = h.replaceAll(a, b); } return h; };
const at = new Map(TRIES.map((t, i) => [`${t.path ?? "/"}${i}`, pageOf(t)]));
const site = http.createServer((q, r) => { const h = at.get(q.url); r.writeHead(h ? 200 : 404, { "content-type": "text/html; charset=utf-8" }); r.end(h ?? "none"); });

const dir = mkdtempSync(join(tmpdir(), "mini-languages-")), profile = join(dir, "profile");
const env = { ...process.env, MINI_HOME: profile, MINI_KEYSTORE: "keyfile", NO_PROXY: `${process.env.NO_PROXY ?? ""},${ip},127.0.0.1`, no_proxy: `${process.env.no_proxy ?? ""},${ip},127.0.0.1` };
let out = "", url, token;
const proc = spawn(BIN, ["serve", "--dev", "--profile", profile], { env, stdio: ["ignore", "pipe", "pipe"] });
proc.stdout.on("data", (d) => { out += d; }); proc.stderr.on("data", (d) => { out += d; });
const api = async (method, path, body) => { const r = await fetch(`${url}/api/v1${path}`, { method, headers: { Authorization: `Bearer ${token}`, "content-type": "application/json" }, body: body ? JSON.stringify(body) : undefined }); return { status: r.status, body: await r.json().catch(() => null) }; };
const call = async (op, input) => { const r = await api("POST", "/actions/invoke", { action: `browser.watch.${op}.v1`, input }); assert.equal(r.status, 200, `${op}: ${r.status} ${JSON.stringify(r.body)}`); return r.body.output; };
const looked = async (id) => { const c = (await call("check", { id })).check; return c.result === "again" ? (await call("check", { id })).check : c; };

try {
  await new Promise((r) => site.listen(Number(port), ip, r));
  for (let i = 0; !token; i++) {
    try { url = `http://127.0.0.1:${JSON.parse(readFileSync(join(profile, "runtime.json"), "utf8")).port}`; token = (await (await fetch(`${url}/api/v1/dev/shell-token`)).json()).token; } catch { /* not up yet */ }
    if (i > 200 || proc.exitCode !== null) throw new Error(`Mini did not start:\n${out.slice(-2000)}`);
    if (!token) await sleep(150);
  }
  const put = await api("POST", "/apps/install", { source: { kind: "file", path: resolve("packages/.local", `${APP}.minipkg`) } });
  if (put.body.status === "review") await api("POST", "/apps/install/confirm", { reviewId: put.body.review.id, grants: put.body.review.capabilities.map((c) => c.id) });
  for (const [i, t] of TRIES.entries()) await check(`${t.lang}: ${t.ask}`, async () => {
    const path = `${t.path ?? "/"}${i}`, w = await call("create", { url: `${SITE}${path}`, ask: t.ask, tell: "notice" }), id = w.watch.id;
    assert.deepEqual(w.watch.rule, t.rule); assert.equal(w.alreadyTrue, false, JSON.stringify(w)); assert.ok(["first", "no"].includes(w.check.result), JSON.stringify(w.check));
    at.set(path, pageOf(t, t.same));
    const no = await looked(id); assert.equal(no.result, "no", `not yet: ${JSON.stringify(no)}`);
    at.set(path, pageOf(t, t.now));
    const yes = await looked(id); assert.equal(yes.result, "match", `now: ${JSON.stringify(yes)}`);
    const told = (await call("events", {})).events.filter((e) => e.watch.id === id); assert.equal(told.filter((e) => e.kind === "match").length, 1, JSON.stringify(told));
    console.log(`      ${told[0].quote ?? told[0].added?.join(" / ")}`);
  });
  await check("a sentence with a word Mini doesn't know asks for an AI service, and sets up nothing", async () => {
    const r = await api("POST", "/actions/invoke", { action: "browser.watch.create.v1", input: { url: `${SITE}/0`, ask: "wenn der blaue Stuhl wieder verfügbar ist" } });
    assert.notEqual(r.status, 200); assert.match(JSON.stringify(r.body), /needs_model/);
  });
} catch (e) { failures++; console.log(`FAIL  ${e.message}`); }
finally { proc.kill("SIGTERM"); await sleep(500); site.close(); rmSync(dir, { recursive: true, force: true }); }
console.log(failures ? `${failures} failed` : "all passed");
process.exit(failures ? 1 : 0);
