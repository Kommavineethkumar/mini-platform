// What a page is, for the offer to watch it (core/watchOffer.ts): one thing or a list, something to read or to play, and whether it
// says that it is sold out or not open yet. The script only reads, and it answers with a few fixed words. The one thing it can say in
// the page's own words is which of the short phrases below it found ("sold out"), so that the watch can wait for it to go. No other
// text, title or price of the page leaves it.
//
// "Sold out" on a page can mean one size, or somebody else's product further down. So the page's own data goes first (schema.org,
// product tags). Words count only when they are all a box says, near the top, at most twice on the page, and with no button to buy.
// A thing that is gone for good gets no offer: nothing will change.
import { BUY_WORDS } from "../shop/core/stockWords";
import type { PageFacts, PageKind, Waiting } from "./watchOffer";

/** Whole labels, lower case and without marks at the ends. The page's own data works in every language; these are for pages without it. */
const SOLD = [
  "(?:currently |temporarily )?(?:sold out|out of stock)", "(?:currently|temporarily) unavailable", "not in stock", "fully booked", "no (?:tickets|seats|places) (?:left|available)",
  "(?:zurzeit |derzeit |leider )?(?:ausverkauft|ausgebucht|nicht (?:auf lager|lieferbar|verfügbar))", "(?:actuellement )?(?:épuisé|en rupture de stock|rupture de stock)", "actuellement indisponible",
  "complet", "(?:entradas |boletos )?agotad[oa]s?", "sin existencias", "(?:tutto |biglietti )?esaurit[oaie]", "(?:attualmente )?non disponibile", "(?:ingressos |bilhetes )?esgotad[oa]s?", "lotado", "(?:tijdelijk )?uitverkocht", "volgeboekt", "niet op voorraad",
  "(?:अभी )?स्टॉक में नहीं(?: है)?", "स्टॉक (?:खत्म|समाप्त)(?: हो गया(?: है)?)?", "(?:अभी )?उपलब्ध नहीं(?: है)?", "(?:टिकट )?बिक (?:चुका|चुके|चुकी|गए|गया) (?:है|हैं)", "सभी टिकट बिक (?:चुके|गए) हैं", "हाउसफुल", "सोल्ड आउट", "आउट ऑफ स्टॉक",
  "स्टॉक संपला(?: आहे)?", "स्टॉकमध्ये नाही", "(?:सध्या )?उपलब्ध नाही", "विक्री संपली", "স্টক শেষ", "স্টকে নেই", "(?:সব )?(?:টিকিট )?বিক্রি হয়ে গেছে", "সোল্ড আউট", "கையிருப்பில் இல்லை", "ஸ்டாக் இல்லை", "விற்றுத் தீர்ந்தது", "(?:தற்போது )?கிடைக்கவில்லை",
  "స్టాక్ లేదు", "అందుబాటులో లేదు", "అమ్ముడైపోయింది", "అమ్ముడైపోయాయి", "સ્ટોકમાં નથી", "ઉપલબ્ધ નથી", "સ્ટોક સમાપ્ત", "ಸ್ಟಾಕ್ ಇಲ್ಲ", "ಲಭ್ಯವಿಲ್ಲ", "സ്റ്റോക്കില്ല", "ലഭ്യമല്ല", "വിറ്റുതീർന്നു", "ਸਟਾਕ ਵਿੱਚ ਨਹੀਂ(?: ਹੈ)?", "ਉਪਲਬਧ ਨਹੀਂ(?: ਹੈ)?", "اسٹاک میں نہیں(?: ہے)?", "دستیاب نہیں(?: ہے)?", "فروخت ہو چکا ہے",
].map((s) => s.normalize("NFC")).join("|");
const WHAT = "(?:registrations?|applications?|bookings?|admissions?|enrol?lments?|tickets?|sales?)";
const SOON = [
  "coming soon", "launching soon", "on sale soon", `(?:${WHAT} (?:(?:is|are) )?)?(?:not (?:open|available|on sale) yet|not yet (?:open|available|on sale))`,
  `${WHAT} (?:(?:will )?(?:open|start)s?|(?:go|goes) on sale)`, "results? (?:not (?:yet )?(?:out|published|declared|announced)(?: yet)?|will be (?:published|declared|announced))",
  "demnächst(?: verfügbar)?", "bald verfügbar", "noch nicht (?:geöffnet|verfügbar)", "bientôt disponible", "pas encore (?:ouvert|disponible)", "próximamente", "aún no disponible", "prossimamente", "em breve", "binnenkort (?:beschikbaar|verkrijgbaar)", "nog niet (?:open|beschikbaar)", "binnenkort", "bientôt", "prochainement", "muy pronto", "in arrivo", "brevemente",
  "जल्द आ रहा है", "जल्द ही", "जल्द उपलब्ध", "लवकरच येत आहे", "लवकरच", "শীঘ্রই আসছে", "விரைவில் வருகிறது", "விரைவில்", "త్వరలో వస్తుంది", "త్వరలో", "ટૂંક સમયમાં", "ಶೀಘ್ರದಲ್ಲೇ ಬರಲಿದೆ", "ಶೀಘ್ರದಲ್ಲೇ", "ഉടൻ വരുന്നു", "ਜਲਦੀ ਆ ਰਿਹਾ ਹੈ", "جلد آ رہا ہے",
].map((s) => s.normalize("NFC")).join("|");
const BUY = `(?:${BUY_WORDS.normalize("NFC")}|tickets kaufen|réserver|comprar entradas|acquista|comprar ingressos|bestel(?: nu)?|add to (?:cart|bag|basket)|buy(?: it)? now|buy tickets?|get tickets?|book now|reserve|register(?: now)?|apply now|pre-?order(?: now)?|in den warenkorb|jetzt kaufen|ajouter au panier|acheter|añadir a(?:l carrito| la cesta)|comprar(?: ahora| agora)?|aggiungi al carrello|adicionar ao carrinho|in winkelwagen)`;
const OUT = "sign out|log ?out|abmelden|ausloggen|déconnexion|se déconnecter|cerrar sesión|esci|terminar sessão|sair|uitloggen|disconnetti|लॉग ?आउट|साइन आउट|लॉग ऑफ|লগ ?আউট|সাইন আউট|வெளியேறு|லாக் அவுட்|లాగ్ ?అవుట్|લૉગ ?આઉટ|સાઇન આઉટ|ಲಾಗ್ ?ಔಟ್|ലോഗ് ?ഔട്ട്|ਲੌਗ ਆਉਟ|لاگ آؤٹ";

export const watchPageScript = `(function(){
  try {
  var SOLD = new RegExp(${JSON.stringify(`^(?:${SOLD})$`)}), SOON = new RegExp(${JSON.stringify(`^(${SOON})(?: .{1,40})?$`)}), BUY = new RegExp(${JSON.stringify(`^${BUY}$`)}), OUT = new RegExp(${JSON.stringify(`^(?:${OUT})$`)});
  var all = function(sel, most){ return Array.prototype.slice.call(document.querySelectorAll(sel), 0, most || 200); };
  var clean = function(s){ return String(s || "").slice(0, 200).normalize("NFC").replace(/\\s+/g, " ").trim().replace(/^[\\s.!:…·•*-]+|[\\s.!:…·•*।۔-]+$/g, "").toLowerCase(); };
  var label = function(el){ return clean(el.localName === "input" ? el.value : el.textContent) || clean(el.getAttribute("aria-label")); };
  var shown = function(el){ var r = el.getBoundingClientRect(); return r.width > 1 && r.height > 1 && getComputedStyle(el).visibility !== "hidden"; };
  var meta = function(names){ for (var i = 0; i < names.length; i++) { var m = document.querySelector('meta[property="' + names[i] + '"],meta[name="' + names[i] + '"]'); if (m) return clean(m.getAttribute("content")); } return ""; };

  var signIn = all("input[type=password]", 10).some(shown);
  // A menu that is closed holds it too, so it need not be in sight.
  var signedIn = all("a[href],button", 1500).some(function(el){ return /(?:log|sign)[-_]?out(?:$|[/?#.])/i.test(el.getAttribute("href") || "") || OUT.test(label(el)); });
  var on = document.activeElement;
  var typing = !!on && (on.isContentEditable || /^(?:input|textarea|select)$/.test(on.localName) && !/^(?:button|submit|checkbox|radio)$/.test(on.type) && !!on.value);
  var busy = typing || !!document.fullscreenElement || document.visibilityState === "hidden" || all("video,audio", 30).some(function(m){ return !m.paused && !m.muted; });

  // The page's own data: the things it says it is about, and not what is listed inside them.
  var nodes = [];
  all('script[type="application/ld+json"]', 20).forEach(function(s){
    if (s.textContent.length > 300000) return;
    try {
      var d = JSON.parse(s.textContent);
      (Array.isArray(d) ? d : [d]).forEach(function(n){ if (n && typeof n === "object") nodes = nodes.concat(Array.isArray(n["@graph"]) ? n["@graph"] : [n]); });
    } catch (e) {}
  });
  var types = function(n){ var t = n && n["@type"]; return (Array.isArray(t) ? t : [t]).map(function(x){ return String(x || "").replace(/^.*[/:#]/, ""); }); };
  var having = function(re){ return nodes.slice(0, 200).filter(function(n){ return types(n).some(function(t){ return re.test(t); }); }); };
  var things = having(/^(?:Product|ProductGroup|IndividualProduct|ProductModel|JobPosting|ParcelDelivery|Flight|Vehicle|Car|Apartment|House|RealEstateListing|Course|[A-Za-z]*Event)$/);
  var og = meta(["og:type"]);

  var seen = { out: 0, open: 0, later: 0, gone: 0 };
  var state = function(v){
    var s = String(v || "").replace(/^.*[/:#]/, "").replace(/[\\s_-]+/g, "").toLowerCase();
    if (/^(?:outofstock|soldout|oos)$/.test(s)) seen.out++;
    else if (/^(?:instock|limitedavailability|onlineonly|instoreonly|preorder|backorder|madetoorder|availablefororder)$/.test(s)) seen.open++;
    else if (/^discontinued$/.test(s)) seen.gone++;
  };
  var offers = function(n, deep){
    [].concat(n.offers || []).slice(0, 100).forEach(function(o){
      if (!o || typeof o !== "object") return;
      if (o.offers) offers(o, deep + 1);
      var from = Date.parse(o.validFrom || o.availabilityStarts || "");
      if (from > Date.now() && !/OutOfStock|SoldOut|PreOrder/i.test(String(o.availability || ""))) seen.later++;
      else state(o.availability);
    });
    if (deep < 2) [].concat(n.hasVariant || []).slice(0, 100).forEach(function(v){ if (v && typeof v === "object") offers(v, deep + 1); });
  };
  if (things.length === 1) offers(things[0], 0);
  if (things.length < 2) {
    var tag = meta(["product:availability", "og:availability"]);
    if (tag) state(tag);
    var marks = all('[itemprop="availability"]', 40);
    if (all('[itemtype$="/Product"],[itemtype$="/Event"]', 3).length === 1) marks.forEach(function(m){ state(m.getAttribute("href") || m.getAttribute("content") || m.textContent); });
  }

  var tall = window.innerHeight || 800, wide = window.innerWidth || 1200;
  var bigPlay = all("video,canvas", 30).some(function(v){ var r = v.getBoundingClientRect(); return r.width * r.height > tall * wide * 0.3; });
  var about = things.length === 1 || /^product/.test(og) || all('[itemtype$="/Product"]', 2).length === 1;
  var kind = about ? "thing"
    : things.length > 1 || having(/^(?:CollectionPage|Blog|SearchResultsPage|DiscussionForumPosting)$/).length || document.querySelector("[role=feed]") || all("article", 12).length >= 6 ? "feed"
    : /^(?:video|music|game)/.test(og) || bigPlay || having(/^(?:VideoObject|Movie|TVSeries|TVEpisode|VideoGame|Game|MusicRecording|MusicAlbum|PodcastEpisode|PodcastSeries)$/).length ? "play"
    : /^article/.test(og) || having(/(?:Article|BlogPosting|LiveBlogPosting|Recipe)$/).length ? "reading" : "plain";

  var waiting = null, words = "";
  if (seen.out || seen.open || seen.later || seen.gone) waiting = seen.open || seen.gone ? null : seen.later ? "notyet" : "soldout";
  var known = waiting || seen.open || seen.gone;
  if (waiting || !known && (kind === "thing" || kind === "plain")) {
    var root = document.querySelector("main,[role=main]") || document.body;
    // A list, a menu, a choice of sizes and the page's foot speak of something else.
    var AWAY = "nav,footer,aside,header nav,li,label,option,table,dialog,[role=dialog],[role=navigation],[role=contentinfo],[aria-hidden=true],[hidden]";
    var base = parseFloat(getComputedStyle(document.body).fontSize) || 16, sold = 0, soon = 0, said = { soldout: "", notyet: "" };
    var canBuy = all("button,[role=button],input[type=submit],a", 1500).some(function(b){ return BUY.test(label(b)) && !b.disabled && b.getAttribute("aria-disabled") !== "true" && !b.closest(AWAY) && shown(b); });
    var walk = document.createTreeWalker(root, 1), n, steps = 0;
    while (!canBuy && (n = walk.nextNode()) && steps++ < 8000) {
      // The smallest box around the words, so one label is counted once.
      if (n.children.length || n.closest(AWAY)) continue;
      var says = label(n);
      if (!says || says.length > 90) continue;
      var isSold = SOLD.test(says), isSoon = !isSold && SOON.test(says);
      if (!isSold && !isSoon || !shown(n)) continue;
      if (n.getBoundingClientRect().top + window.scrollY > tall * 1.5) continue;
      if (isSold) { sold++; said.soldout = says; continue; }
      // "Coming soon" is a small badge on many pages. Only one that leads the page speaks for it.
      var st = getComputedStyle(n);
      if (n.closest("h1,h2,h3,button,[role=button]") || (parseFloat(st.fontSize) || base) >= base * 1.2 || Number(st.fontWeight) >= 600) { soon++; said.notyet = SOON.exec(says)[1]; }
    }
    if (known) {}
    else if (sold && sold <= 2) waiting = "soldout";
    else if (!sold && soon && soon <= 2) waiting = "notyet";
    // A watch looks at the whole page, hidden parts too. Words that also stand elsewhere would still be there when this one goes.
    words = waiting ? said[waiting] : "";
    if (words) {
      var text = document.createTreeWalker(document.body, 4), t, found = 0;
      while ((t = text.nextNode()) && found < 2) if (!/^(?:script|style|noscript|template)$/.test(t.parentNode.localName)) found += t.nodeValue.normalize("NFC").replace(/\\s+/g, " ").toLowerCase().split(words).length - 1;
      if (found !== 1) words = "";
    }
  }
  return { kind: kind, waiting: waiting, words: words, signIn: signIn, signedIn: signedIn, busy: busy };
  } catch (e) { return null; }
})()`;

const KINDS: readonly PageKind[] = ["thing", "feed", "reading", "play", "plain"];
const PHRASE = new RegExp(`^(?:${SOLD}|${SOON})$`);
const WAITS: readonly Waiting[] = ["soldout", "notyet"];
/** The page's answer, checked: a page can change anything the script touches. Null when it is not one, and then nothing is offered. */
export function parseWatchPage(raw: unknown): PageFacts | null {
  const r = raw as Partial<Record<keyof PageFacts, unknown>> | null;
  if (!r || typeof r !== "object") return null;
  const kind = KINDS.find((k) => k === r.kind), waiting = WAITS.find((w) => w === r.waiting);
  if (!kind || typeof r.signIn !== "boolean" || typeof r.signedIn !== "boolean" || typeof r.busy !== "boolean") return null;
  // Only one of the phrases above, whatever the page put there.
  const words = waiting && typeof r.words === "string" && PHRASE.test(r.words) ? r.words : undefined;
  return { kind, ...(waiting ? { waiting } : {}), ...(words ? { words } : {}), signIn: r.signIn, signedIn: r.signedIn, busy: r.busy };
}
