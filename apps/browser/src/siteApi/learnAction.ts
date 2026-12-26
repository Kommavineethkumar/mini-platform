// browser.siteapi.learn.v1: the Agent turns a page in its own tab into an API, the way a person does it with the panel (ui/ApiPanel.tsx).
// It starts to listen, uses the page with its other actions, and looks at what was heard. What it saves it names by number
// (`browser.siteapi.save.v1`), so no address and no blank is ever written by a model.
import { MiniApiError } from "@mini/sdk";
import { scanAll, untrustedEnvelope } from "../core/injection";
import { onNeverList } from "../core/neverList";
import { trackerFor } from "../pagecalls/live";
import { evalIn, onPageClosed } from "../pages";
import { blockedByOrg, neverKept } from "../neverKept";
import { keepLearned, learnedCalls, whereOf } from "../websiteApi";
import type { TabInput } from "../agentGuard";
import { shapeLine } from "./core/answer";
import { Listener } from "./listen";

type Do = "start" | "look" | "stop";
export interface LearnTab { id: string; url: string; agent?: unknown; profile?: string }
const EVERY_MS = 600, FOR_MS = 15 * 60_000, SHOWN = 25;
interface Ear { ear: Listener; timer?: ReturnType<typeof setTimeout>; until: number }
const ears = new Map<string, Ear>();

export function stopLearning(tabId: string): boolean {
  const had = ears.get(tabId);
  if (!had) return false;
  ears.delete(tabId); clearTimeout(had.timer); void had.ear.stop();
  return true;
}
onPageClosed((tabId) => { stopLearning(tabId); });

export async function learnOn(tab: LearnTab, input: (TabInput & { do?: unknown }) | undefined): Promise<Record<string, unknown>> {
  const what = (input?.do ?? "look") as Do;
  if (what !== "start" && what !== "look" && what !== "stop") throw new MiniApiError("invalid_input", "do must be start, look or stop.");
  if (what === "stop") return { listening: false, stopped: stopLearning(tab.id) };
  // An API outlives the task. The person's own tabs are lent for one task, so what is learned there is for them to save.
  if (!tab.agent) throw new MiniApiError("forbidden", "Mini learns from your own tabs only. Open the site in a tab of yours, or tell the person that they can do it themselves: Turn this page into an API, in the More menu of the Browser.", undefined, { reason: "their_tab" });
  if (onNeverList(tab.url, await neverKept()) || blockedByOrg(tab.url)) throw new MiniApiError("forbidden", "Mini makes no API of mail, bank and sign-in sites, or of sites on the person's own list of sites it never keeps.", undefined, { reason: "blocked" });
  if (what === "start") {
    stopLearning(tab.id);
    const one: Ear = { ear: new Listener((script) => evalIn(tab.id, script), trackerFor, async (url) => !onNeverList(url, await neverKept()) && !blockedByOrg(url)), until: Date.now() + FOR_MS };
    ears.set(tab.id, one);
    const go = async (): Promise<void> => {
      if (ears.get(tab.id) !== one) return;
      if (Date.now() > one.until) { stopLearning(tab.id); return; }
      await one.ear.listen().catch(() => false);
      if (ears.get(tab.id) === one) one.timer = setTimeout(() => void go(), EVERY_MS);
    };
    if (!(await one.ear.listen())) { stopLearning(tab.id); throw new MiniApiError("unsupported_role", "Mini can’t listen to this page. Load it again, or use another engine."); }
    one.timer = setTimeout(() => void go(), EVERY_MS);
    return { listening: true, hint: "Use the page now with your other browser actions: do each thing the person wants once, with real values, and only what they asked for. A read is best done twice with different values. Then call this with do: look." };
  }
  const one = ears.get(tab.id);
  if (!one) throw new MiniApiError("conflict", "Nothing is being listened to in this tab. Call this with do: start, use the page, and look again.", undefined, { reason: "not_listening" });
  await one.ear.listen();
  const heard = one.ear.heard(), calls = (heard?.calls ?? []).slice(0, SHOWN);
  if (!heard || !calls.length) return { listening: true, calls: [], hint: "The page has asked its site for nothing yet. Use it, and look again." };
  const learned = await keepLearned({ by: "agent", origin: heard.origin, title: heard.title, ...whereOf(tab), calls: learnedCalls(calls) });
  const shown = calls.map((c, n) => ({
    n, title: c.call.title, effect: c.call.effect,
    inputs: c.call.inputs.map((i) => ({ id: i.id, name: i.name, example: i.example.slice(0, 80), filled: c.on.includes(i.id) })),
    ...(c.call.answer.shape ? { answers: shapeLine(c.call.answer.shape) } : {}), ...(c.cannot ? { cannot: c.cannot } : {}),
  }));
  const injection = scanAll(shown.flatMap((c) => [c.title, c.answers ?? "", ...c.inputs.flatMap((i) => [i.name, i.example])]));
  return { listening: true, learned, site: new URL(heard.origin).host, calls: shown, injection, untrusted: untrustedEnvelope(new URL(heard.origin).host, ["calls"], injection), hint: "Save the ones the person asked for with browser.siteapi.save.v1: learned, and the call’s n as call. Do it within the hour." };
}
