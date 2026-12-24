// The line over a table that follows a web page (docs/design/page-tables.md): which page, what the last change was, with a press that shows
// those rows, and why it is paused if it is. The Browser looks at the page and the worker writes the file (pageLink.ts); from here it is
// only gone on with, or stopped. The page is opened with an intent, so Tables never names the app that shows it.
import { mini } from "@mini/sdk";
import { Banner, Button, IconButton, MenuItem, Popover } from "@mini/kit";
import { useCallback, useEffect, useRef, useState } from "preact/hooks";
import type { Place } from "./api";
import { type Held, linkOfFile, PAGE_PREFIX, type PageLink, type Updated } from "./pageLink";

export interface Followed { link: PageLink; hidden: boolean; hide(): void; again(): Promise<void> }

/** The link of the file in front. What waited for the person to save goes in as soon as nothing is unsaved. */
export function useFollowed(path: string | null, place: Place, unsaved: boolean): Followed | null {
  const [now, setNow] = useState<{ place: Place; path: string; link: PageLink | null } | null>(null), [hidden, setHidden] = useState("");
  const turn = useRef(0);
  const again = useCallback(async () => {
    const mine = ++turn.current;
    if (!path) { setNow(null); return; }
    const link = await linkOfFile(place.links, path).catch(() => null);
    if (mine === turn.current) setNow({ place, path, link });
  }, [path, place]);
  useEffect(() => { void again(); return () => { turn.current++; }; }, [again]);
  // The worker writes it while the file is in front.
  useEffect(() => mini.on("storage.changed", (said) => { const e = said as { key?: string; workspace?: string }; if (e.key?.startsWith(PAGE_PREFIX) && (!e.workspace || e.workspace === place.workspace)) void again(); }), [again, place]);
  const link = now?.path === path && now.place === place ? now.link : null, waits = link?.held?.wait === true && !unsaved;
  // The draft on this device goes a moment after the save, so a first look may still find it.
  useEffect(() => {
    if (!waits || !link) return;
    let timer = 0, off = false;
    const go = (tries: number): void => void mini.call("tables.page.update.v1", { id: link.id }).then((r) => {
      if (off) return;
      if ((r as Partial<Held> | null)?.wait && tries < 4) timer = window.setTimeout(() => go(tries + 1), 400 * 2 ** tries);
      else void again();
    }, () => { /* the next look at the page brings it */ });
    go(0);
    return () => { off = true; window.clearTimeout(timer); };
  }, [waits, link?.id]);
  // Put away until there is something else to say.
  const says = link ? `${link.id} ${link.changedAt ?? ""} ${link.held?.words ?? ""}` : "";
  return link && { link, hidden: hidden === says, hide: () => setHidden(says), again };
}

/** What "Show them" looks for: the start of a mark. */
export const MOMENT = /^\d{4}-\d\d-\d\d \d\d:\d\d$/;

const day = (d: Date): string => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
/** "today at 16:58", "yesterday at 09:00", "3 December at 09:00". */
export function whenWords(stamp: string, now = Date.now()): string {
  const [date = "", time = ""] = stamp.split(" "), before = new Date(now);
  before.setDate(before.getDate() - 1);
  const said = date === day(new Date(now)) ? "today" : date === day(before) ? "yesterday" : new Date(`${date}T12:00:00`).toLocaleDateString(undefined, { day: "numeric", month: "long" });
  return `${said} at ${time}`;
}
const many = (n: number, one: string): string => `${n.toLocaleString("en-US")} ${n === 1 ? one : `${one}s`}`;
export function changedWords(l: Pick<PageLink, "said" | "changedAt" | "at" | "fresh">, now = Date.now()): string {
  const s = l.said, what = s ? [s.changed && `${many(s.changed, "row")} changed`, s.added && `${s.added.toLocaleString("en-US")} new`, s.gone && `${s.gone.toLocaleString("en-US")} not on the page any more`, s.back && `${s.back} back`, s.kept && `${many(s.kept, "cell")} left as you wrote ${s.kept === 1 ? "it" : "them"}`].filter(Boolean).join(", ") : "";
  const alike = s?.alike ? ` ${many(s.alike, "row")} can’t be told apart, so they stay as they are.` : "", fresh = l.fresh?.length ? ` The page also has ${l.fresh.length === 1 ? "a new column" : "new columns"}: ${l.fresh.slice(0, 3).join(", ")}.` : "";
  return `${what && l.changedAt ? `Changed ${whenWords(l.changedAt, now)}: ${what}.` : `Nothing changed up to ${whenWords(l.at, now)}.`}${alike}${fresh}`;
}
const site = (url: string): string => { try { return new URL(url).hostname.replace(/^www\./, ""); } catch { return url; } };

export function FollowLine({ followed, marked, shown, onShow, undo }: { followed: Followed; /** The column with the marks is in the file. */ marked: boolean; /** Only the rows of the last change are shown. */ shown: boolean; onShow(stamp: string): void; undo: Place["undo"] }) {
  const { link, again, hide } = followed, held: Held | undefined = link.held;
  const [busy, setBusy] = useState(false), [menu, setMenu] = useState<{ x: number; y: number } | null>(null), opener = useRef<HTMLSpanElement>(null);
  const wrong = () => mini.ui.toastError("That didn’t work. Try again.");
  const page = () => { void Promise.resolve().then(() => mini.intents.send({ intent: "open.url", data: { url: link.url } })).catch(() => mini.ui.toastError("The page could not be opened. Try again.")); };
  const goOn = async () => {
    setBusy(true);
    try { const r = (await mini.call("tables.page.update.v1", { id: link.id, ...(held?.anyway ? { anyway: true } : {}) })) as Updated; if ("why" in r && r.why === "none") mini.ui.toast(r.words); } catch { wrong(); }
    await again();
    setBusy(false);
  };
  const close = () => { setMenu(null); opener.current?.querySelector("button")?.focus({ preventScroll: true }); };
  const stop = async () => {
    try { await mini.call("tables.page.stop.v1", { id: link.id }); } catch { wrong(); return; }
    undo("This table no longer follows the page", () => { void Promise.resolve(mini.call("tables.page.stop.v1", { id: link.id, back: true })).then(again, wrong); });
    await again();
  };
  const from = `“${link.name || link.title}” on ${site(link.url)}`, news = !held && marked && !!link.changedAt;
  const more = <span ref={opener}><IconButton icon="more" label="More about the page" haspopup="menu" expanded={!!menu} onClick={() => { const r = opener.current?.getBoundingClientRect(); if (r) setMenu({ x: Math.max(8, r.right - 220), y: r.bottom + 4 }); }} /></span>;
  return (
    <>
      {held && !held.wait
        ? <Banner layout="bleed" tone="warn" title="This table is paused." action={<><Button size="sm" onClick={page}>Open the page</Button><Button size="sm" disabled={busy} onClick={() => void goOn()}>{held.anyway ? "Go on with the page as it is now" : "Try again"}</Button>{more}</>}>{`${held.words} It follows ${from}, and nothing was written since ${whenWords(link.at)}.`}</Banner>
        : <Banner layout="bleed" tone="info" role="note" icon="refresh" onDismiss={hide} action={<>{news && <Button size="sm" onClick={() => onShow(shown ? "" : link.changedAt ?? "")}>{shown ? "Show every row" : "Show them"}</Button>}{more}</>}>{`Follows ${from}. ${held ? held.words : changedWords(link)}`}</Banner>}
      {menu && <Popover x={menu.x} y={menu.y} width={220} label="The page of this table" onClose={close}>
        <MenuItem icon="popout" onClick={() => { close(); page(); }}>Open the page</MenuItem>
        <MenuItem icon="stop" sub="The file stays as it is" onClick={() => { close(); void stop(); }}>Stop following</MenuItem>
      </Popover>}
    </>
  );
}
