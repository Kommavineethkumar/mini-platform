// Labs, Ask from where it asked (browse.html#ask-where): the marks answers leave in the address. Its own file so the address
// field does not load the prompts. The rules are in core/askAnchor.ts and core/askBefore.ts; the answers in askWhere.ts and live.ts.
import { useEffect, useState } from "preact/hooks";
import { Icon } from "@mini/kit";
import { agentNoesOf, answeredAsBefore, askWhereOn, popupFromOf, taskAnswersOf } from "../askWhere";
import { markLabel, markNoun, markPermissions, noMarkLabel, permissionIcon } from "../core/askAnchor";
import { agentNoLabel } from "../core/agentNo";
import { popupMarkLabel, popupMarkShort, popupMarkShows } from "../core/askPopup";
import { AS_BEFORE_MS, asBeforeFresh, asBeforeLine, asBeforeShort, siteMarkLabel, siteMarks } from "../core/askBefore";
import { permissionSiteKey, sitePerms } from "../live";

/** What the site mark needs of the tab the address shows. */
export interface MarkTab { id: string; url: string; private?: boolean; agent?: boolean; profile?: string }

/**
 * Labs, Ask from where it asked: the mark a task's yes leaves in the address, one small icon per permission it allows (at most
 * three). It opens site information, where each can be stopped. Nothing with the switch off or when the task allows nothing.
 * Round twenty-three: with `tab`, also the mark the site's lasting answers leave (SiteMarks).
 */
export function TaskMarks({ tabId, tab, onOpen }: { tabId: string; tab?: MarkTab; onOpen(el: HTMLElement): void }) {
  if (!askWhereOn.value) return null;
  const perms = markPermissions(taskAnswersOf(tabId).filter((r) => r.decision === "allow").map((r) => r.permission));
  const label = perms.length ? markLabel(perms) : "";
  return (
    <>
      {perms.length > 0 && (
        <button type="button" class="ask-mark" aria-label={label} title={label} onMouseDown={(e) => e.preventDefault()} onClick={(e) => onOpen(e.currentTarget as HTMLElement)}>
          {perms.map((p) => <Icon key={p} name={permissionIcon(p)} size={12} />)}
        </button>
      )}
      <OwnNoMarks tabId={tabId} onOpen={onOpen} />
      {tab && <SiteMarks tab={tab} onOpen={onOpen} />}
      <AgentNoMarks tabId={tabId} onOpen={onOpen} />
      {tab && <PopupMark tab={tab} onOpen={onOpen} />}
    </>
  );
}

/**
 * Round fifty: what the person said Don't allow to on this tab, as one struck icon per permission (at most three), so a button that
 * does nothing after a no has a visible reason in the address too. It opens site information, where the answer is listed as "Not this
 * time" with where it asked from, and where Always block makes it lasting. It lasts as long as that row: until the task ends (the
 * tab closes or leaves the site, the run lets go) or the person answers the same request again. It only shows: the no was already
 * sent, and the page asks again next time.
 */
function OwnNoMarks({ tabId, onOpen }: { tabId: string; onOpen(el: HTMLElement): void }) {
  const perms = markPermissions(taskAnswersOf(tabId).filter((r) => r.decision === "deny").map((r) => r.permission));
  if (perms.length === 0) return null;
  const label = noMarkLabel(perms);
  return (
    <button type="button" class="ask-mark ask-mark-own" data-own-no="" aria-label={label} title={label} onMouseDown={(e) => e.preventDefault()} onClick={(e) => onOpen(e.currentTarget as HTMLElement)}>
      {perms.map((p) => <span key={p} class="ask-mark-p no"><Icon name={permissionIcon(p)} size={12} /></span>)}
    </button>
  );
}

/**
 * Round forty-one (core/agentNo.ts): what the agent said no to on this page, as one struck icon per permission (at most three) in
 * the address, so a button that did nothing has a visible reason. It opens site information, which says where each one asked
 * from. It only shows: the agent's no was already sent, and the page asks again next time.
 */
function AgentNoMarks({ tabId, onOpen }: { tabId: string; onOpen(el: HTMLElement): void }) {
  const perms = markPermissions(agentNoesOf(tabId).map((r) => r.permission));
  if (perms.length === 0) return null;
  const label = agentNoLabel(perms.map(markNoun));
  return (
    <button type="button" class="ask-mark ask-mark-agent" data-agent-no="" aria-label={label} title={label} onMouseDown={(e) => e.preventDefault()} onClick={(e) => onOpen(e.currentTarget as HTMLElement)}>
      {perms.map((p) => <span key={p} class="ask-mark-p no"><Icon name={permissionIcon(p)} size={12} /></span>)}
    </button>
  );
}

/**
 * Round fifty-four (core/askPopup.ts): a tab a page opened as a pop-up says so in its own address, a pop-out glyph and "from
 * news.example", the hub's "Pop-ups from scripts with no element fall back to the address". It opens site information, which says
 * from which control, or that Mini couldn't tell. Only while the tab is still on the site the pop-up opened; never a private tab
 * (nothing is kept for one). It only shows: nothing is answered, held or blocked.
 */
function PopupMark({ tab, onOpen }: { tab: MarkTab; onOpen(el: HTMLElement): void }) {
  const p = tab.private ? undefined : popupFromOf(tab.id);
  if (!p || !popupMarkShows(p, tab.url)) return null;
  const label = popupMarkLabel(p);
  return (
    <button type="button" class="ask-mark ask-mark-popup" data-popup-mark="" aria-label={label} title={label} onMouseDown={(e) => e.preventDefault()} onClick={(e) => onOpen(e.currentTarget as HTMLElement)}>
      <Icon name="popout" size={12} />
      <span class="ask-mark-note ask-mark-from">{popupMarkShort(p)}</span>
    </button>
  );
}

const originOf = (url: string) => { try { const u = new URL(url); return u.protocol === "http:" || u.protocol === "https:" ? u.origin : ""; } catch { return ""; } };
const hostOf = (origin: string) => { try { return new URL(origin).host; } catch { return origin; } };

/**
 * Round twenty-three, "your answer is remembered per site and left behind as a small mark": the page's own origin's lasting
 * answers (Always allow, Always block, a remembered Allow or Block) as one quiet mark in the address, a struck icon for each
 * one not allowed. It opens site information, where Ask again and Forget this site change them. When one of those answers
 * settled a request just now, without a card, the mark says "Allowed as before" (or "Not allowed as before") for a few seconds
 * and tells screen readers once. Only the person's own tabs, never private or agent tabs, where lasting answers never apply.
 * It only shows: it answers nothing and changes no answer.
 */
export function SiteMarks({ tab, onOpen }: { tab: MarkTab; onOpen(el: HTMLElement): void }) {
  const [now, setNow] = useState(() => Date.now());
  const origin = originOf(tab.url);
  const own = askWhereOn.value && !tab.private && !tab.agent && !!origin;
  const marks = own ? siteMarks(sitePerms.value[permissionSiteKey(origin, tab.profile)]) : [];
  const raw = own ? answeredAsBefore.value[tab.id] : undefined;
  const hit = raw && raw.origin === origin && marks.length > 0 && asBeforeFresh(raw, now) ? raw : null;
  const hitAt = raw?.at ?? 0;
  // A new settle redraws at once; the words go when their time is up.
  useEffect(() => {
    if (!hitAt) return;
    const t0 = Date.now();
    setNow(t0);
    const left = hitAt + AS_BEFORE_MS - t0;
    if (left <= 0) return;
    const t = setTimeout(() => setNow(Date.now()), left + 20);
    return () => clearTimeout(t);
  }, [hitAt]);
  if (!own) return null;
  const host = hostOf(origin);
  const label = marks.length ? siteMarkLabel(marks, host) : "";
  return (
    <>
      {marks.length > 0 && (
        <button type="button" class={`ask-mark ask-mark-site${hit ? " as-before" : ""}`} aria-label={label} title={label} onMouseDown={(e) => e.preventDefault()} onClick={(e) => onOpen(e.currentTarget as HTMLElement)}>
          {marks.map((m) => <span key={m.permission} class={`ask-mark-p${m.decision === "deny" ? " no" : ""}`}><Icon name={permissionIcon(m.permission)} size={12} /></span>)}
          {hit && <span class="ask-mark-note">{asBeforeShort(hit.decision)}</span>}
        </button>
      )}
      <span class="sr-only" role="status" aria-live="polite">{hit ? asBeforeLine(hit, host) : ""}</span>
    </>
  );
}
