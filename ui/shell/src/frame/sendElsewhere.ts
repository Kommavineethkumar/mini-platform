// "Another project…" at the foot of the "Send to…" window (Labs: labs.sendplace; CONTRACT § 3.8 "To another project"): the person chooses
// one of their other places (the dialog of "Take to another project"), then one of the apps there, and the window goes to that place with
// the app's own sheet filled in. state/sendElsewhere.ts has the rules. Nothing is written by this, nothing of it is delivered by the host
// or remembered beside the place itself, and the sending app hears no more than after any other send.
import { effect } from "@preact/signals";
import type { Context, IntentHandler } from "@mini/types";
import type { Place } from "../state/elsewhere";
import { ranked, type Offered } from "../state/intents";
import { labSendPlace } from "../state/labSignals";
import { onlyYou } from "../state/projectsStore";
import { elsewhereData, handlersThere, noAppThere, placeWords } from "../state/sendElsewhere";
import { contexts, openView, toast } from "../state/store";
import { appsIn, choosePlace, takeCard } from "../state/takeStore";
import { lastPlaces, notePlace, placeName, takePlaces } from "../state/takeTo";
import { focusAppView } from "./focusReturn";
import { type Ask, intentAsk, nextAsk } from "./intentAsk";

/** The window goes to another place first, which takes longer than opening a view here. */
const FOCUS_MS = 6000;
/** Lets a window that went away give the keyboard back before the next one takes it. */
const closed = () => new Promise<void>((next) => setTimeout(next));

export interface WayElsewhere {
  /** The press on "Another project…". */
  start: () => void;
  /** An app was asked for in another place: what is picked now is one of that place. */
  chosen: () => boolean;
  /** Opens it there. False when someone else may be looking by now, and nothing is opened. */
  open: (h: IntentHandler, started: Element | null) => boolean;
}

/** The way to another place for this send, when there is one. `here` is the place of the pane that sent it, not the window's. */
export function wayElsewhere(appId: string, intent: string, sent: Record<string, unknown>, here: Context | undefined, ready: (handlers: IntentHandler[]) => Promise<Offered[]>): WayElsewhere | undefined {
  if (!labSendPlace.peek() || !here || !onlyYou.peek()) return undefined;
  const data = elsewhereData(intent, sent);
  if (!data) return undefined;
  const found = takePlaces(contexts.peek(), here, "words", lastPlaces());
  if (!found.places.length) return undefined;
  let place: Place | undefined;

  const start = async () => {
    const first = intentAsk.peek();
    if (!first || takeCard.peek()) return;
    const mine = () => intentAsk.peek()?.sequence === first.sequence;
    const show = (a: Ask) => { if (mine()) intentAsk.value = a; };
    const end = () => { if (mine()) { first.done(null); nextAsk(); } };
    show({ ...first, aside: true });
    await closed();
    const at = await choosePlace(placeWords(intent, data, first.from, found.stays), found.places);
    await closed();
    if (at === "hidden") return end();
    if (at === "cancelled") return show(first);
    let handlers: Offered[];
    try { handlers = await ready(handlersThere(await appsIn(at.context), intent, data, appId)); } catch {
      toast(`Mini could not look in ${placeName(at)}. Try again.`, { icon: "warn" });
      return show(first);
    }
    if (!onlyYou.peek()) return end();
    if (!handlers.length) { toast(noAppThere(intent, at), { icon: "warn" }); return show(first); }
    place = at;
    const { elsewhere: _once, last: _last, ...ask } = first;
    let watching = true;
    // The window names a place, so it goes away as the place chooser does when someone else may be looking.
    const stop = effect(() => { if (!onlyYou.value) queueMicrotask(() => { if (watching) end(); }); });
    show({ ...ask, ...ranked(handlers, undefined), data, there: placeName(at), done: (c) => { watching = false; stop(); first.done(c); } });
  };

  return {
    start: () => void start(),
    chosen: () => !!place,
    open: (h, started) => {
      if (!place || !onlyYou.peek()) return false;
      const { context } = place;
      notePlace(context);
      // After the sending app has its answer: its frame may be gone once the window is in the other place.
      setTimeout(() => {
        openView({ appId: h.appId, viewId: h.view, params: { intent, data, from: appId }, context });
        focusAppView(h.appId, FOCUS_MS, started);
      });
      return true;
    },
  };
}
