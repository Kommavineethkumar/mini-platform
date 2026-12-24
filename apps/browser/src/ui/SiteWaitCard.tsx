// Sites that wait while you focus (Labs): the card in place of a page. Focus's own ring, as full as the block is, with the site in it:
// the same picture in both apps says the two belong together. It says when the site opens again and what the block is for, gives one
// way back, and always one press to open it anyway. It counts nothing and asks nothing.
import { useEffect, useLayoutEffect, useRef } from "preact/hooks";
import { Button, LinkButton, SETTLE_SM, settle } from "@mini/kit";
import { ANYWAY_MIN, type Wait } from "../core/sitesWait";
import { displayHost } from "../core/url";
import type { Tab } from "../core/types";
import { owners } from "../pages";
import { tabs } from "../state";
import { sitesClock } from "../sitesWait";
import { isKept, openNow, wayBack } from "../sitesWaitLive";
import { SiteTile } from "./common";
import "./siteWaitCard.css";

const timeOf = (ms: number) => new Date(ms).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
const R = 38, C = 2 * Math.PI * R;

/** The ring keeps to the minute: it moves when the card is drawn again, never by the second. */
function Ring({ wait, url }: { wait: Wait; url: string }) {
  const left = Math.min(1, Math.max(0, (wait.until - sitesClock.value) / Math.max(1, wait.until - wait.startedAt)));
  return <div class="sw-ring" aria-hidden="true">
    <svg viewBox="0 0 84 84" aria-hidden="true" focusable="false">
      <circle class="sw-track" cx="42" cy="42" r={R} />
      <circle class="sw-left" cx="42" cy="42" r={R} stroke-dasharray={`${C} ${C}`} stroke-dashoffset={C * (1 - left)} transform="rotate(-90 42 42)" />
    </svg>
    <span class="sw-site"><SiteTile url={url} size={28} /></span>
  </div>;
}

export function SiteWaitCard({ tab, wait, onError }: { tab: Tab; wait: Wait; onError(e: unknown): void }) {
  // The way back follows the other tabs, also one that another pane showed until a moment ago (its hold on it runs out after a while).
  void tabs.value; void owners.value; void sitesClock.value;
  const box = useRef<HTMLElement>(null);
  useLayoutEffect(() => { if (box.current) settle(box.current, SETTLE_SM); }, []);
  // A page left the keyboard with it when it was covered. The card takes it, and no button does, so a key pressed for the page opens nothing.
  useEffect(() => { if (document.hasFocus() && (!document.activeElement || document.activeElement === document.body)) box.current?.focus({ preventScroll: true }); }, []);
  const back = wayBack(tab), host = displayHost(tab.url).replace(/^www\./, ""), at = timeOf(wait.until);
  return <div class="int sw">
    <section class="sw-card" ref={box} tabIndex={-1} aria-labelledby="sw-h" aria-describedby="sw-say">
      <Ring wait={wait} url={tab.url} />
      <div class="sw-words">
        <h2 id="sw-h">{host}</h2>
        <p id="sw-say" role="status">Waiting until <time dateTime={new Date(wait.until).toISOString()}>{at}</time>, when your focus block ends.</p>
        {wait.title && <p class="sw-title">You are focusing on <strong>{wait.title}</strong></p>}
      </div>
      <div class="sw-acts">
        <Button kind="primary" title={back.title} onClick={() => void back.run().catch(onError)}><span class="sw-back">Back to {back.label}</span></Button>
        <LinkButton tone="muted" onClick={() => openNow(wait)}>Open it anyway for {ANYWAY_MIN} minutes</LinkButton>
      </div>
      <p class="sw-kept">{tab.private ? "Not kept, because this tab is private." : isKept.value ? "Kept for you. Focus lists it when the block ends." : ""}</p>
    </section>
  </div>;
}
