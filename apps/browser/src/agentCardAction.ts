// The agent suggests a live card: browser.card.suggest.v1 (Labs, `labs.sitecards`; docs/design/live-cards.md). It takes words the
// agent read on the page, finds where the page shows them, and opens the card's dialog filled in. It keeps nothing: only the
// person's Save does. The rules every agent action starts with hold here too: Stop, the person's yes to use a tab of their own
// (agentGuard.ts `pickTab`), and never a private tab. The answer says which of the agent's own words were found, and nothing else.
import { MiniApiError } from "@mini/sdk";
import { assertNotBlocked, assertNotStopped, ensureLive, pickTab } from "./agentGuard";
import { MAX_PARTS } from "./core/siteCards";
import { quietToast } from "./live";
import { suggestCardDraft, type Wanted } from "./siteCardEdit";
import { cardShown, mayHaveCard, siteCardsOn } from "./siteCards";
import { tabs } from "./state";

const wantedOf = (v: unknown): Wanted[] => (Array.isArray(v) ? v : []).flatMap((p: unknown) => {
  const o = p as { label?: unknown; text?: unknown; to?: unknown } | null;
  return o && typeof o === "object" && typeof o.text === "string" && o.text.trim() ? [{ label: typeof o.label === "string" ? o.label : "", text: o.text, ...(typeof o.to === "string" && o.to.trim() ? { to: o.to } : {}) }] : [];
});

export async function suggestCardAction(input: { tabId?: string; runId?: string; name?: unknown; parts?: unknown; look?: unknown }) {
  await assertNotStopped(input);
  if (!siteCardsOn.peek()) throw new MiniApiError("forbidden", "Live cards for websites is off. The person can turn it on in Settings › Advanced › Labs.");
  const wanted = wantedOf(input?.parts);
  if (!wanted.length || wanted.length > MAX_PARTS) throw new MiniApiError("invalid_input", `parts must list 1 to ${MAX_PARTS} parts, each with the exact words the page shows.`);
  if (!input.tabId) throw new MiniApiError("invalid_input", "tabId must be one of the person's own tabs, from browser.tabs.list.v1.");
  const t = await pickTab(input);
  if (!mayHaveCard(t)) throw new MiniApiError("forbidden", "A live card is for a website in one of the person's own tabs, not a private or an agent tab.");
  assertNotBlocked(t);
  await ensureLive(t);
  const out = await suggestCardDraft(t.id, typeof input.name === "string" ? input.name : "", wanted, {}, input.look === "facts" ? "facts" : "page");
  if (out.state === "busy") throw new MiniApiError("conflict", "The person is making a card right now. Try again when they are done.");
  if (out.state === "none") throw new MiniApiError("not_found", "None of those words are on the page, or each is there more than once. Read the page again and give the exact words it shows.");
  if (out.state !== "shown") throw new MiniApiError("conflict", "The page could not be read just now, or it moved to another address.");
  cardShown.value = true;
  if (tabs.peek().activeId !== t.id) quietToast("The agent suggested a live card. Open that tab to check it.");
  return { shown: true, saved: false, parts: wanted.map((w, i) => ({ label: w.label, found: out.found[i] === true })), note: "The person sees the card filled in and decides whether to save it." };
}
