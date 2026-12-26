// The public page of a booking: linking it, how it is doing, and what changed on it. What a page says is shown in quotes, as its own
// words, and nothing in the trip changes by it: the person opens the booking's form, checks it there and saves.
import { Button, BusyButton, Checkbox, Dialog, ErrorNote, Field, Icon, LinkButton } from "@mini/kit";
import { mini } from "@mini/sdk";
import { useCallback, useEffect, useRef, useState } from "preact/hooks";
import { everyText, holdsCode, isWatched, leavesAt, sinceText } from "./pages";
import type { PageOut } from "./pageStore";
import { dots, useSaving } from "./parts";
import { attempt, trips, type Desk } from "./shared";
import type { BookingOut, TripOut } from "./worker";

const AGAIN_MS = 60_000;

export interface Pages {
  /** Whether this Mini can watch a page. */
  can: boolean;
  of: (booking: string) => PageOut | undefined;
  /** `anyHour`: the tick for a notice at any hour. Left out, the page keeps what it had. */
  link: (booking: BookingOut, url: string, anyHour?: boolean) => Promise<void>;
  /** It is not looked at any more. The way back to it stays. */
  stop: (booking: BookingOut, url: string) => void;
  remove: (booking: BookingOut) => void;
  seen: (booking: string) => Promise<void>;
}

/** The pages of a trip's bookings, read again with the trip, when the pane comes back into sight, and each minute while it is there. */
export function usePages(data: TripOut, desk: Desk): Pages {
  const { trip, bookings } = data, [state, setState] = useState<{ can: boolean; pages: readonly PageOut[] }>({ can: false, pages: [] });
  const turn = useRef(0);
  const read = useCallback(async () => {
    const mine = ++turn.current;
    // Without an answer the trip is as useful as before, and it is asked again soon.
    const next = await trips.call("trips.pages.list.v1", { trip: trip.id }).catch(() => null);
    if (next && mine === turn.current) setState(next);
  }, [trip.id]);
  useEffect(() => { void read(); return () => { turn.current++; }; }, [read, bookings]);
  useEffect(() => {
    const again = () => void read(), offs = [mini.on("visibility", (visible) => { if (visible) again(); }), mini.activeInterval(again, AGAIN_MS)];
    return () => { for (const off of offs) off(); };
  }, [read]);
  return {
    can: state.can, of: (id) => state.pages.find((p) => p.item === id),
    link: async (b, url, anyHour) => { const { undo } = await trips.call("trips.page.set.v1", { trip: trip.id, item: b.id, url, ...(anyHour === undefined ? {} : { anyHour }) }); await read(); desk.tell(`Watching the page of ${b.title}`, undo); },
    stop: (b, url) => void attempt(desk, async () => { const { undo } = await trips.call("trips.page.set.v1", { trip: trip.id, item: b.id, url, watch: false }); await read(); desk.tell(`Stopped watching the page of ${b.title}`, undo); }),
    remove: (b) => void attempt(desk, async () => { const { undo } = await trips.call("trips.page.set.v1", { trip: trip.id, item: b.id, url: "" }); await read(); desk.tell(`Removed the link to the page of ${b.title}`, undo); }),
    seen: async (item) => { await trips.call("trips.page.seen.v1", { trip: trip.id, item }); await read(); },
  };
}

/** In the tab that shows it already, when there is one. */
export const openPage = (url: string): void => { void mini.intents.send({ intent: "open.url", data: { url, again: true } }); };
/** "Its page now says “Gate C2” and 1 more", for the booking's line on the plan and over its form. */
export function newsText(news: PageOut["news"]): string {
  const [first, ...more] = news?.lines ?? [];
  if (news && !first) return "Its page changed";
  return first ? `Its page ${first.now ? `now says “${first.now}”` : `no longer says “${first.was}”`}${more.length ? ` and ${more.length} more` : ""}` : "";
}

/** How the watch is doing, in one line. */
function stateText(p: PageOut): string {
  if (p.state === "signin") return `${p.site} asks for a sign-in, so Mini cannot read this page`;
  if (p.state === "failed") return `${p.site} did not open the last time, and Mini tries again`;
  return `Watching ${p.site}`;
}

/** Under a booking: what changed on its page, or how the watch is doing. */
export function PageLine({ b, page: p, shared, desk, pages, onEdit }: { b: BookingOut; page: PageOut; shared: boolean; desk: Desk; pages: Pages; /** Left out where the bookings can only be read. */ onEdit?: () => void }) {
  const now = Date.now(), { news } = p, time = news?.fromTime ?? news?.toTime;
  if (news) return (
    <section class="tr-found tr-page" aria-label={`What changed on the page of ${b.title}`}>
      <Icon name="bell" size={16} />
      <div>
        {news.lines.map((l) => <p key={`${l.was} ${l.now}`}>{l.now ? <strong>{`“${l.now}”`}</strong> : <strong>No longer there</strong>}{l.was && <span class="muted">{`, was “${l.was}”`}</span>}</p>)}
        {news.more && <p>{news.lines.length ? "Something else on the page changed too" : "Something on the page changed"}</p>}
        <p class="muted tr-small">{dots(`From ${p.site}`, news.times > 1 && `changed ${news.times} times`, sinceText(news.at, now), shared && "only you see this")}</p>
        <div class="tr-page-do">
          {onEdit && <Button size="sm" haspopup="dialog" onClick={onEdit}>{time ? `Change the time to ${time}…` : "Change the booking…"}</Button>}
          <Button size="sm" kind="ghost" label={`Mark as seen: ${b.title}`} onClick={() => void attempt(desk, () => pages.seen(b.id))}>Mark as seen</Button>
        </div>
      </div>
    </section>
  );
  if (p.state === "link") return <p class="muted tr-small tr-shared"><Icon name="globe" size={13} /><span>{"From "}<LinkButton size="inline" label={`Open the page of ${b.title} on ${p.site}`} onClick={() => openPage(p.url)}>{p.site}</LinkButton></span></p>;
  if (p.state === "ended") return <p class="muted tr-small tr-shared"><Icon name="eye" size={13} /><span>{`${p.site} is not watched any more`}</span>{pages.can && !b.over && <Button size="sm" kind="ghost" label={`Watch it again: ${b.title}`} onClick={() => void attempt(desk, () => pages.link(b, p.url))}>Watch it again</Button>}</p>;
  if (!p.every) return null;
  return <p class="muted tr-small tr-shared"><Icon name={p.state === "signin" || p.state === "failed" ? "warn" : "eye"} size={13} /><span>{dots(stateText(p), p.state !== "signin" && everyText(p.every), p.state !== "signin" && !!p.anyHour && "can sound at night", !!p.checked && `checked ${sinceText(p.checked, now)}`)}</span></p>;
}

export function LinkPage({ b, page, shared, pages, onClose }: { b: BookingOut; /** The one it has, to change. */ page?: PageOut; shared: boolean; pages: Pages; onClose: () => void }) {
  const [url, setUrl] = useState(page?.url ?? ""), [anyHour, setAnyHour] = useState(!!page?.anyHour), leaves = leavesAt(b) !== null, on = !!page && isWatched(page);
  const { busy, error, errorId, wrong, save } = useSaving(async () => { await pages.link(b, url, leaves ? anyHour : undefined); onClose(); });
  return (
    <Dialog title="Watch its page" sub={b.title} width={420} typed={[url, anyHour]} onClose={onClose} footer={<><Button onClick={onClose}>Cancel</Button><BusyButton kind="primary" busy={busy} busyLabel={on ? "Saving…" : "Adding…"} onClick={save}>{on ? "Save" : "Watch page"}</BusyButton></>}>
      <div class="tr-form">
        <Field label="Address of the page" type="url" {...wrong(url)} value={url} onInput={setUrl} onEnter={save} placeholder="https://" autoFocus hint="A page everyone can open, like the flight’s status or the venue’s page. Mini shows you here what changes." />
        {holdsCode(url, b) && <p class="tr-page-code"><Icon name="warn" size={16} /><span>This address has your booking code in it. A page without the code is safer.</span></p>}
        {leaves && <Checkbox checked={anyHour} onChange={setAnyHour} label="Tell me at any hour in the last 4 hours before it leaves" sub="It can sound at night, even with Do Not Disturb on. Without this, a change at night waits until your quiet hours end." />}
        {shared && <p class="hint">Nobody else on this trip sees the page or what it says.</p>}
        <ErrorNote id={errorId} error={error} />
      </div>
    </Dialog>
  );
}
