// OfferLine: one quiet line that offers to have a chore done by itself, right where it was just done by hand ("Do this every
// week?"). A Banner without its wash, so it never reads as news or a warning: the words, one button, and an x that says "Not now".
// Escape in it is "Not now" too, and the keyboard's place goes on to what follows. When to show it is the app's to say, once:
// `takeOffer` in @mini/sdk/recipe-offer.
import type { ComponentChildren } from "preact";
import { Button } from "../components";
import type { IconName } from "../icons";
import { Banner } from "./banner";
import "./offerLine.css";

export function OfferLine({ children, icon, action = "Set it up…", onAct, onNotNow, returnFocus }: {
  children: ComponentChildren; icon?: IconName; action?: string; onAct: () => void; onNotNow: () => void;
  /** Where the keyboard goes when "Not now" was pressed in here; what follows the line when left out. */ returnFocus?: () => HTMLElement | null;
}) {
  return (
    <Banner class="mini-offer" layout="bleed" role="status" icon={icon ?? "clock"} dismissLabel="Not now" onDismiss={onNotNow} returnFocus={returnFocus}
      action={<Button size="sm" onClick={onAct}>{action}</Button>}>{children}</Banner>
  );
}
