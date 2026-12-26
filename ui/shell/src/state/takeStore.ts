// `places.take` (CONTRACT § 5): an app asks to take something of its own to another place, the person chooses the place in the shell's
// dialog (frame/TakeDialog.tsx), and the shell opens the same app's view there. state/takeTo.ts has the rules. Nothing is written by
// this, in either place, and the app hears only that a place was chosen.
import { effect, signal } from "@preact/signals";
import { stampKinSource, type Context, type InstalledApp } from "@mini/types";
import type { TakeAnswer, TakeAsk } from "@mini/types/places";
import { req } from "../api/client";
import { handleCentrally, post, type FrameCtx } from "../frame/bridge";
import type { Place } from "./elsewhere";
import { visibleFrames } from "./frames";
import { stampSender } from "./intents";
import { onlyYou } from "./projectsStore";
import { appById, contexts, openView, toast } from "./store";
import { lastPlaces, mayGo, mayTakeFrom, notePlace, namesStayWords, nowhereWords, placeName, staysWords, takeParams, takePlaces, takeWords, type TakePlaces } from "./takeTo";

/** The dialog closes a little before the SDK stops waiting (15 minutes), so nothing opens after the app was told it did not. */
export const TAKE_OPEN_MS = 14.5 * 60_000;
/** How long the host may take to say whether the app is in the chosen place. */
export const TAKE_CHECK_MS = 8_000;

type Asker = Pick<FrameCtx, "appId" | "itemId" | "context">;
type Reason = Extract<TakeAnswer, { ok: false }>["reason"];
const no = (reason: Reason): TakeAnswer => ({ ok: false, reason });

/** What the dialog says of one thing that goes to another place. Its caller writes the words (`takeWords`, state/sendElsewhere.ts `placeWords`). */
export interface PlaceWords {
  title: string;
  /** What goes, in one line under the title. */
  goes: string;
  /** The first lines of it. */
  lines?: readonly string[];
  /** Said when the organisation's rule left places out. */
  stays?: string;
  /** Said when that left none. */
  nowhere?: string;
  /** The button that leaves without a place; "Cancel" when not given. */
  leave?: string;
}
export interface TakeCard { words: PlaceWords; places: Place[]; choose: (place: Place | null) => void }
/** The dialog on screen, one at a time in a window. */
export const takeCard = signal<TakeCard | null>(null);

/** Shows the dialog until the person chooses, closes it ("cancelled"), or someone else may be looking ("hidden"). */
export function choosePlace(words: PlaceWords, places: Place[]): Promise<Place | "cancelled" | "hidden"> {
  return new Promise((resolve) => {
    let open = true, stop = () => {};
    const end = (r: Place | "cancelled" | "hidden") => {
      if (!open) return;
      open = false;
      clearTimeout(timer);
      takeCard.value = null;
      stop();
      resolve(r);
    };
    const timer = setTimeout(() => end("cancelled"), TAKE_OPEN_MS);
    takeCard.value = { words, places, choose: (p) => end(p ?? "cancelled") };
    stop = effect(() => { if (!onlyYou.value) queueMicrotask(() => end("hidden")); });
  });
}

/** The apps of a place, on and off. Throws when the host does not say in time. */
export async function appsIn(c: Context): Promise<InstalledApp[]> {
  const q = new URLSearchParams({ workspace: c.workspace, ...(c.account ? { account: c.account } : {}), ...(c.org ? { org: c.org } : {}), ...(c.project ? { project: c.project } : {}) });
  return req<InstalledApp[]>("GET", `/api/v1/apps?${q}`, undefined, { signal: AbortSignal.timeout(TAKE_CHECK_MS) });
}

/** Whether `appId` can open `view` in `context`: installed there, on, and with that view. */
async function opensIn(appId: string, view: string, c: Context): Promise<boolean> {
  return (await appsIn(c)).some((a) => a.id === appId && a.enabled && a.manifest.views.some((v) => v.id === view));
}

let busy = false;

const orgName = (c: Context): string => contexts.peek()?.accounts.find((a) => a.id === c.account)?.orgs.find((o) => o.id === c.org)?.name ?? "this organisation";
/** Creative's words for the dialog. */
const wordsOf = ({ carries, withWords, what }: TakeAsk, { stays, places }: TakePlaces, here: Context): PlaceWords => ({
  title: "Take to another project", goes: takeWords(carries, what), ...(carries === "words" && what.lines ? { lines: what.lines } : {}),
  ...(stays ? { stays: staysWords(stays), nowhere: nowhereWords(stays) } : {}),
  ...(withWords && places.some((p) => !mayGo("words", here, p.context)) ? { stays: namesStayWords(orgName(here)) } : {}),
});

/**
 * The person chooses a place and the view opens there. `answer` is called once, before the window goes to the place: the frame that
 * asked may be gone after that.
 */
export async function takeElsewhere(from: Asker, ask: TakeAsk, answer: (a: TakeAnswer) => void): Promise<void> {
  if (!mayTakeFrom(from.appId)) return answer(no("refused"));
  if (!onlyYou.peek()) return answer(no("hidden"));
  const app = appById.peek().get(from.appId), here = from.context;
  if (!here || !visibleFrames.peek().has(from.itemId) || !app?.manifest.views.some((v) => v.id === ask.view)) return answer(no("failed"));
  if (busy || takeCard.peek()) return answer(no("cancelled")); // a second press: the dialog of the first one is up
  const found = takePlaces(contexts.peek(), here, ask.carries, lastPlaces());
  if (!found.places.length && !found.stays) return answer(no("nowhere"));
  busy = true;
  try {
    const place = await choosePlace(wordsOf(ask, found, here), found.places);
    if (typeof place === "string") return answer(no(place));
    const name = app.manifest.name;
    let there: boolean;
    try { there = await opensIn(from.appId, ask.view, place.context); } catch {
      toast(`Mini could not open ${name} in ${placeName(place)}. Try again.`, { icon: "warn" });
      return answer(no("failed"));
    }
    if (!there) {
      toast(`${name} is not on in ${placeName(place)}. Turn it on there first.`, { icon: "warn" });
      return answer(no("failed"));
    }
    if (!onlyYou.peek()) return answer(no("hidden"));
    notePlace(place.context);
    answer({ ok: true });
    openView({ appId: from.appId, viewId: ask.view, params: stampSender(stampKinSource(takeParams(ask, here, place.context), from.appId), from.appId), context: place.context });
  } finally { busy = false; }
}

handleCentrally("places.take", (ctx, { id, type: _type, ...ask }) => { void takeElsewhere(ctx, ask, (answer) => post(ctx, { type: "places.take.result", re: id, answer })); });
