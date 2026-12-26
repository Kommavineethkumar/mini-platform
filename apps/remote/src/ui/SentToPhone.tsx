// Send to my phone, on the computer: what an app's "Send to…" handed to Remote goes on its way to the paired phone at once (the
// person picked "Send to my phone" to get here), and this says plainly where it is, takes it back, and with no phone paired leads to
// pairing with the thing kept. The words and limits are ../tophone.ts; the shell holds the items (state/toPhoneStore.ts).
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "preact/hooks";
import { Banner, Button, Icon, useListMotion } from "@mini/kit";
import { parseIntentBack, type IntentDelivery, type Mini } from "@mini/sdk";
import type { RemoteAppDescriptor, RemoteCommandResult } from "../protocol";
import {
  newItemId, readShare, reachOf, siteOf, toPhoneCommand, whereItIs,
  type PhoneItem, type PhoneReach, type SendItem, type ToPhoneWire,
} from "../tophone";
import { phonesEnd, untilWords } from "../phones";
import { AppGlyph } from "./bits";
import type { RemoteCtl } from "./state";

/** With no word from the shell for this long after a send, it is an older Mini that does not know how to hold it. */
export const HELD_MS = 6000;

/** What this view was handed last. `sent` once the shell published it as held. */
export interface Arrival {
  id: string;
  item: SendItem | null;
  from: string;
  back: ReturnType<typeof parseIntentBack>;
  state: "sending" | "sent" | "failed" | "refused";
  reason?: string;
}

export interface SentToPhoneApi {
  arrival: Arrival | null;
  items: PhoneItem[];
  /** The arrival, once the phone's Done took it away: the phone's name. */
  doneOn: string | null;
  reach: PhoneReach;
  /** Until when the phones paired now stay paired, in words; undefined when nothing says so. */
  until?: string;
  nameOf(appId: string): string;
  /** The app of that name, when it has a mark to show (what is held says the name only). */
  appNamed(name: string): RemoteAppDescriptor | undefined;
  retry(): void;
  takeBack(id: string): void;
  dismiss(): void;
  goBack?: () => void;
}

type SentMini = Partial<Pick<Mini, "on" | "ui">>;

export function useSentToPhone(ctl: RemoteCtl, mini?: SentMini): SentToPhoneApi {
  const [arrival, setArrival] = useState<Arrival | null>(null);
  const digest = ctl.snapshot.tophone ?? null;
  const items = digest?.items ?? [];
  const arrivalRef = useRef(arrival);
  arrivalRef.current = arrival;
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const source = ctl.source;
  const send = useCallback((w: ToPhoneWire): Promise<RemoteCommandResult> => source.send(toPhoneCommand(w), null), [source]);
  const patch = (id: string, p: Partial<Arrival>) => setArrival((a) => (a && a.id === id ? { ...a, ...p } : a));

  const start = useCallback((item: SendItem) => {
    clearTimeout(timer.current);
    timer.current = setTimeout(() => {
      const a = arrivalRef.current;
      if (a?.id === item.id && a.state === "sending") patch(item.id, { state: "failed", reason: "This Mini did not take it. Update Mini, then try again." });
    }, HELD_MS);
    void send({ tophone: 1, kind: "send", item }).then((r) => {
      if (!r.ok) { clearTimeout(timer.current); patch(item.id, { state: "failed", reason: r.error?.message ?? "It could not be sent." }); }
    });
  }, [send]);

  useEffect(() => {
    if (!mini?.on) return;
    const off = mini.on("intent", (i: IntentDelivery) => {
      if (i.intent !== "share.url" && i.intent !== "share.text") return;
      const id = newItemId();
      const from = typeof i.from === "string" ? i.from : "";
      const back = parseIntentBack((i.data as { back?: unknown } | null)?.back);
      const read = readShare(i.intent, i.data, from, id);
      if (!read.ok) { clearTimeout(timer.current); setArrival({ id, item: null, from, back, state: "refused", reason: read.reason }); return; }
      setArrival({ id, item: read.item, from, back, state: "sending" });
      start(read.item);
    });
    return () => { off(); clearTimeout(timer.current); };
  }, [mini, start]);

  // The shell published it: it is held, and the phone gets it with everything else it reads.
  const held = !!arrival && (items.some((x) => x.id === arrival.id) || !!digest?.done.some((x) => x.id === arrival.id));
  useEffect(() => {
    if (held && arrival && arrival.state !== "sent") { clearTimeout(timer.current); patch(arrival.id, { state: "sent", reason: undefined }); }
  }, [held, arrival?.id, arrival?.state]);

  const takeBack = useCallback((id: string) => {
    ctl.haptic();
    void send({ tophone: 1, kind: "takeback", id }).then((r) => {
      if (!r.ok) { ctl.say(r.error?.message ?? "It could not be taken back.", "err"); return; }
      ctl.say("Taken back.", "ok");
      setArrival((a) => (a?.id === id ? null : a));
    });
  }, [ctl.haptic, ctl.say, send]);

  const goBack = arrival?.back && arrival.from && mini?.ui
    ? () => { const b = arrival.back; if (b) mini.ui?.openView({ app: arrival.from, view: b.view, params: b.params }); }
    : undefined;

  const end = phonesEnd(ctl.pairing, true);
  return {
    arrival, items, reach: reachOf(ctl.pairing), ...(end === null ? {} : { until: untilWords(end, Date.now()) }),
    doneOn: arrival ? (digest?.done.find((x) => x.id === arrival.id)?.phone ?? null) : null,
    nameOf: (appId) => ctl.snapshot.apps.find((a) => a.id === appId)?.name ?? "",
    appNamed: (name) => ctl.snapshot.apps.find((a) => a.name === name && (a.iconSvg || a.iconUrl)),
    retry: () => { const a = arrivalRef.current; if (a?.item) { patch(a.id, { state: "sending", reason: undefined }); start(a.item); } },
    takeBack, dismiss: () => setArrival(null), ...(goBack ? { goBack } : {}),
  };
}

/** Where the arrival is, in a sentence. */
export function arrivalLine(s: SentToPhoneApi): string {
  const a = s.arrival;
  if (!a) return "";
  if (a.state === "refused" || a.state === "failed") return a.reason ?? "It was not sent.";
  if (a.state === "sending") return "Sending…";
  if (s.doneOn) return `Done on ${s.doneOn}.`;
  const x = s.items.find((i) => i.id === a.id);
  return x ? whereItIs(x, s.reach, s.until) : "It is no longer kept for your phone.";
}

const cutLine = "Only the first part fits, so the rest stays here.";
/** The mark of the app it came from, else what kind of thing it is. */
function Mark({ s, app, kind }: { s: SentToPhoneApi; app?: string; kind: string }) {
  const from = app ? s.appNamed(app) : undefined;
  return <span class="tp-ic">{from ? <AppGlyph app={from} size={20} via="mini" /> : <Icon name={kind === "link" ? "globe" : "doc"} size={16} />}</span>;
}

function FromLine({ s, from, name }: { s: SentToPhoneApi; from: string; name?: string }) {
  const app = name || s.nameOf(from);
  if (!app) return null;
  return s.goBack && s.arrival?.from === from
    ? <button type="button" class="tp-from" onClick={s.goBack}>From {app}</button>
    : <span class="tp-from muted">From {app}</span>;
}

/** The pair button that belongs to where the phone is: pair one, or see how it was paired. */
function PairStep({ reach, onPair, size }: { reach: PhoneReach; onPair?: () => void; size?: "strip" }) {
  if (!onPair || (reach !== "none" && reach !== "cannot")) return null;
  const label = reach === "none" ? "Connect a phone" : "Change what it may do";
  return size === "strip"
    ? <button type="button" class={`tb-btn tp-go${reach === "none" ? " on" : ""}`} onClick={onPair}><Icon name="qr" size={14} />{label}</button>
    : <Button size="sm" class="tp-go" kind={reach === "none" ? "primary" : undefined} icon="qr" onClick={onPair}>{label}</Button>;
}

/** Focus goes to what just arrived, and on to the button that is its next step once there is one, unless the person has moved on. */
function useArrivalFocus(ref: { current: HTMLElement | null }, a: Arrival | null) {
  const settled = !!a && a.state !== "sending";
  useLayoutEffect(() => {
    if (a?.id && document.hasFocus()) ref.current?.focus();
  }, [a?.id]);
  useLayoutEffect(() => {
    const now = document.activeElement;
    if (!settled || !document.hasFocus() || (now && now !== document.body && now !== ref.current)) return;
    ref.current?.querySelector<HTMLElement>(".tp-go")?.focus();
  }, [a?.id, settled]);
}

/** In the bar: what just arrived takes the bar's place until it is closed. */
export function SentStrip({ s, onPair }: { s: SentToPhoneApi; onPair?: () => void }) {
  const ref = useRef<HTMLElement>(null);
  const a = s.arrival;
  useArrivalFocus(ref, a);
  if (!a) return null;
  const here = s.items.some((x) => x.id === a.id);
  return (
    <section ref={ref} class="tb sub tp-strip" tabIndex={-1} aria-label="Send to my phone" onKeyDown={(e) => { if (e.key === "Escape") s.dismiss(); }}>
      <button type="button" class="tb-btn icon close" aria-label="Close" title="Close" onClick={s.dismiss}><Icon name="x" size={14} /></button>
      <span class="tp-ic"><Icon name={a.state === "refused" || a.state === "failed" ? "warn" : s.doneOn ? "check" : "send"} size={16} /></span>
      <span class="tp-words">
        <strong title={a.item?.title}>{a.item?.title ?? "Not sent"}</strong>
        <span class="tp-sub"><span role="status">{arrivalLine(s)}{a.item?.kind === "text" && a.item.cut && a.state === "sent" ? ` ${cutLine}` : ""}</span> <FromLine s={s} from={a.from} /></span>
      </span>
      <span class="tp-next">
        {a.state === "sent" && here && <PairStep reach={s.reach} onPair={onPair} size="strip" />}
        {a.state === "failed" && <button type="button" class="tb-btn tp-go on" onClick={s.retry}>Try again</button>}
        {a.state === "sent" && here && <button type="button" class="tb-btn" onClick={() => s.takeBack(a.id)}>Take it back</button>}
      </span>
    </section>
  );
}

/** With room: everything held for the phone, what just arrived first and marked. Nothing at all while there is nothing. */
export function SentToPhone({ s, onPair }: { s: SentToPhoneApi; onPair?: () => void }) {
  const ref = useRef<HTMLElement>(null);
  const a = s.arrival;
  useArrivalFocus(ref, a);
  const sending = a?.state === "sending" && a.item && !s.items.some((x) => x.id === a.id) ? a : null;
  const done = a?.state === "sent" && s.doneOn && a.item ? a : null;
  const list = useRef<HTMLUListElement>(null);
  // One that is taken back leaves. The one just sent keeps its row while the computer takes it in.
  useListMotion(list, [...(sending ? [sending.id] : []), ...(done ? [done.id] : []), ...s.items.map((x) => x.id)]);
  const trouble = a && (a.state === "refused" || a.state === "failed") ? a : null;
  if (!s.items.length && !sending && !done && !trouble) return null;
  return (
    <section ref={ref} class="deck-sec tp" tabIndex={-1} aria-labelledby="tophone-h">
      <header class="sec-head"><Icon name="send" size={14} /><h2 id="tophone-h">For your phone</h2></header>
      {trouble && (
        <Banner tone="warn" title={trouble.item ? `“${trouble.item.title}” was not sent.` : "Not sent."} onDismiss={s.dismiss}
          action={trouble.state === "failed" ? <Button size="sm" class="tp-go" onClick={s.retry}>Try again</Button> : undefined}>{trouble.reason}</Banner>
      )}
      {s.items.length > 0 && s.reach === "none" && (
        <div class="tp-pair tp-next">
          <span class="tp-say">No phone is connected now. What you sent stays on this computer for up to three days, and goes to the next phone you connect.</span>
          <PairStep reach={s.reach} onPair={onPair} />
        </div>
      )}
      {s.items.length > 0 && s.reach === "cannot" && (
        <div class="tp-pair tp-next">
          <span class="tp-say">Your phone was connected for less than full access, so it does not show what you send. Stop sharing, then connect it again with full access.</span>
          <PairStep reach={s.reach} onPair={onPair} />
        </div>
      )}
      {s.reach === "yes" && s.until && s.items.some((x) => !x.seen) && (
        <p>Your phone is connected until {s.until}. What it has not shown by then waits here for the next phone you connect.</p>
      )}
      <ul ref={list} class="tp-list">
        {sending?.item && (
          <li key={sending.id} data-flip-key={sending.id} class="tp-row new"><Mark s={s} app={s.nameOf(sending.from)} kind={sending.item.kind} />
            <span class="tp-words"><strong>{sending.item.title}</strong><span class="tp-sub" role="status">Sending…</span></span></li>
        )}
        {done?.item && (
          <li key={done.id} data-flip-key={done.id} class="tp-row"><span class="tp-ic"><Icon name="check" size={16} /></span>
            <span class="tp-words"><strong>{done.item.title}</strong><span class="tp-sub" role="status">Done on {s.doneOn}.</span></span></li>
        )}
        {s.items.map((x) => {
          const mine = a?.id === x.id;
          return (
            <li key={x.id} data-flip-key={x.id} class={`tp-row${mine ? " new" : ""}`}>
              <Mark s={s} app={x.from} kind={x.kind} />
              <span class="tp-words">
                <strong title={x.title}>{x.title}</strong>
                <span class="tp-sub" role={mine ? "status" : undefined}>{s.reach === "none" || s.reach === "cannot" ? (x.seen ? `Seen on ${x.seen.phone}.` : "Kept here.") : whereItIs(x, s.reach)}{x.kind === "text" && x.cut ? ` ${cutLine}` : ""}</span>
                <span class="tp-meta">{mine && a ? <FromLine s={s} from={a.from} name={x.from} /> : x.from ? <span class="tp-from muted">From {x.from}</span> : null}{x.kind === "link" && siteOf(x.url) !== x.title && <span class="tp-sub">{x.from ? "· " : ""}{siteOf(x.url)}</span>}</span>
              </span>
              <button type="button" class="tb-btn sm" aria-label={`Take back “${x.title}”`} onClick={() => s.takeBack(x.id)}>Take it back</button>
            </li>
          );
        })}
      </ul>
    </section>
  );
}
