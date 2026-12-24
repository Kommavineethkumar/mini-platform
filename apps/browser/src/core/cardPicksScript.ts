// The page script behind a card Mini suggests (Labs, `labs.sitecards`; core/cardOffer.ts): which parts of this page are likely what
// somebody comes back to check. It looks for what stands out as an answer, a large number, a state, progress, and takes the panel
// around it. It only reads, and it answers with places, weights and a number that changes when the words do. The words themselves are in
// the answer only with `words`, for the agent to choose by when the person switched that on (core/cardOffer.ts `chooseAsk`).
import { PATH_FN, validSelector } from "../elementView";
import { COMMON } from "./siteCardScript";
import { ASK_PARTS, ASK_TEXT, type Pick } from "./cardOffer";
import { line } from "./siteCards";

export const MAX_PICKS = 12;

export function cardPicksScript(words = false): string {
  // The agent gets more to choose from, also what stands out less.
  const most = words ? ASK_PARTS : MAX_PICKS, least = words ? 2 : 3;
  return `(function(){
  try {${COMMON}
  ${PATH_FN}
  var pw = document.querySelectorAll("input[type=password]");
  for (var i = 0; i < pw.length && i < 10; i++) { var pr = pw[i].getBoundingClientRect(); if (pr.width > 0 && pr.height > 0) return { signIn: true, picks: [] }; }
  var root = document.querySelector("main,[role=main]") || document.body;
  // Menus, dialogs, ads and other pages are not what the page says.
  var AWAY = "nav,footer,dialog,form,[role=navigation],[role=banner],[role=contentinfo],[role=dialog],[role=menu],[role=tablist],[aria-hidden=true],[class*='cookie' i],[id*='cookie' i],[class*='advert' i],iframe";
  var STATE = /\\b(?:delivered|shipped|dispatched|arriv\\w+|on time|delayed|cancell?ed|boarding|landed|out for delivery|in transit|in stock|out of stock|sold out|available|unavailable|open|closed|merged|passed|failed|failing|running|queued|pending|approved|rejected|in progress|in review|resolved|online|offline|degraded|operational|live|paid|unpaid|overdue|due)\\b/i;
  var base = parseFloat(getComputedStyle(document.body).fontSize) || 16;
  var sum = function(s){ var h = 2166136261; for (var i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619) >>> 0; } return h; };
  var fits = function(el){ var r = el.getBoundingClientRect(); return r.width >= 60 && r.width <= 760 && r.height >= 14 && r.height <= 300; };
  var walk = document.createTreeWalker(root, 1), n, seen = 0, found = [];
  while ((n = walk.nextNode()) && seen++ < 8000) {
    var progress = n.localName === "progress" || n.getAttribute("role") === "progressbar", status = n.getAttribute("role") === "status";
    // The box that itself says something short: words of its own, and no more than a couple of children.
    var own = "";
    for (var c = n.firstChild; c; c = c.nextSibling) if (c.nodeType === 3) own += c.nodeValue;
    if (!progress && !status && (!own.trim() || n.children.length > 2)) continue;
    if (typed(n) || n.closest(AWAY + "," + HIDDEN) || n.closest("a,button") && !progress && !status) continue;
    var words = textOf(n, 80), number = /\\d/.test(words), state = STATE.test(words);
    if (!progress && (!words || words.length > 60) || !(progress || status || number || state)) continue;
    var r = n.getBoundingClientRect();
    if (!(r.width > 0 && r.height > 0)) continue;
    var st = getComputedStyle(n);
    if (st.visibility === "hidden" || st.opacity === "0") continue;
    var big = (parseFloat(st.fontSize) || base) / base;
    var score = (progress ? 5 : 0) + (status ? 3 : 0) + (state ? 3 : 0) + (number ? 2 : 0) + (big >= 1.8 ? 3 : big >= 1.25 ? 2 : 0) + (Number(st.fontWeight) >= 600 ? 1 : 0) + (words.length <= 24 ? 1 : 0);
    // High on the page weighs more: it is there without scrolling.
    if (r.top + window.scrollY < window.innerHeight) score += 1;
    if (score < ${least}) continue;
    // The panel around it, so that the card says what the number is: the first box up that reads as one thing, while it stays small.
    var part = n;
    for (var up = n.parentElement, k = 0; up && up !== root && up !== document.body && k < 5; up = up.parentElement, k++) {
      if (!fits(up) || textOf(up, 260).length > 240 || typed(up)) break;
      if (up.querySelector(TYPED)) break;
      part = up;
      var us = getComputedStyle(up);
      if (/^(section|article|li|dl|figure|table|tr)$/.test(up.localName) || up.querySelector(":scope > h1,:scope > h2,:scope > h3,:scope > h4") || parseFloat(us.borderTopWidth) > 0 && parseFloat(us.borderBottomWidth) > 0 || us.boxShadow && us.boxShadow !== "none") break;
    }
    if (!fits(part)) continue;
    found.push({ el: part, score: score, words: sum(progress ? words + "|" + (n.value || n.getAttribute("aria-valuenow") || "") : words) });
  }
  // One entry for each panel: its strongest part's weight, and all of its parts' words.
  var out = [];
  for (var f = 0; f < found.length; f++) {
    var same = null;
    for (var o = 0; o < out.length; o++) if (out[o].el === found[f].el) same = out[o];
    if (same) { same.score = Math.max(same.score, found[f].score); same.words = (same.words * 31 + found[f].words) >>> 0; }
    else if (out.length < 200) out.push({ el: found[f].el, score: found[f].score, words: found[f].words });
  }
  out.sort(function(a, b){ return b.score - a.score; });
  // A panel in another one, or around it, is not a second thing to show: the heavier one stays.
  out = out.filter(function(p, i){ for (var j = 0; j < i; j++) if (out[j].el.contains(p.el) || p.el.contains(out[j].el)) return false; return true; });
  return { signIn: false, picks: out.slice(0, ${most}).map(function(p){ return { path: path(p.el), words: p.words, score: p.score${words ? `, text: textOf(p.el, ${ASK_TEXT * 2})` : ""} }; }) };
  } catch (e) { return null; }
})()`;
}

/** The page's answer, checked: a page can change anything the script touches. Null for no answer, or a page that asks to sign in. */
export function parsePicks(raw: unknown): Pick[] | null {
  const r = raw as { signIn?: unknown; picks?: unknown } | null;
  if (!r || typeof r !== "object" || r.signIn !== false || !Array.isArray(r.picks)) return null;
  const num = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v) && v >= 0;
  return r.picks.slice(0, ASK_PARTS).flatMap((p: unknown): Pick[] => {
    const x = p as Partial<Pick> | null;
    return x && typeof x === "object" && validSelector(x.path) && num(x.words) && num(x.score) ? [{ path: x.path, words: x.words, score: Math.min(x.score, 20), ...(line(x.text, ASK_TEXT) ? { text: line(x.text, ASK_TEXT) } : {}) }] : [];
  });
}
