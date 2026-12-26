// Home, right under the greeting: what admins told the organisation or a workspace and this person has not dealt with. One card
// for the one that matters most (to confirm, then pinned, then new), and a line for each of the others. Nothing is drawn when there is none.
import { useState } from "preact/hooks";
import { BusyButton, Button, IconButton, LinkButton, Pill, Section } from "@mini/kit";
import { markAnnouncementSeen, tellAnnouncements, useAnnouncements } from "../announcementsApi";
import { byWords, excerpt, isNew, isPinned, isWhole, mayPostAnywhere, placeWords, type Announcement } from "../announcements";
import { toPortalError } from "../host";
import { Failed, toast, useNow } from "../kitx";
import { Rows } from "../moves";
import { useSession } from "../session";
import { bare } from "../util";
import { AnnouncementForm } from "./AnnouncementForm";
import { AnnouncementSheet } from "./AnnouncementSheet";
import { AnnouncementRow, By, Mark, useConfirm } from "./announcementParts";

/** Lines under the card before "Show all". */
const LINES = 2;

function Hero({ a, now, onOpen }: { a: Announcement; now: number; onOpen: () => void }) {
  const s = useSession(), { reload } = useAnnouncements(), [busy, confirm] = useConfirm(() => { void reload(); onOpen(); });
  const { text, cut } = excerpt(a.body), whole = isWhole(a.body), due = a.toConfirm ? byWords(a.confirmBy, now) : null, title = `ann-t-${a.id}`;
  const read = async () => {
    try { await markAnnouncementSeen(s.account, bare(s.org.id), a.id); tellAnnouncements(); }
    catch (e) { toast(toPortalError(e).message, "error"); }
  };
  // Only what is on the card in full can be confirmed from it.
  const here = a.toConfirm && whole;
  return (
    <article class="ann-hero" aria-labelledby={title}>
      <Mark />
      <div class="ann-hero-main">
        <div class="ann-eyebrow">
          <span>{placeWords(a, s.org.name)}</span>
          {a.toConfirm ? <Pill kind="warn">{a.askedAgain ? "Changed, please confirm again" : "Please confirm"}</Pill> : isPinned(a, now) ? <Pill kind="neutral" icon="pin">Pinned</Pill> : isNew(a) ? <Pill kind="progress">New</Pill> : null}
          {due && <span class={due.late ? "ann-late" : undefined}>{due.text}</span>}
        </div>
        <h3 id={title}>{a.title}</h3>
        {text && <p class="ann-hero-text">{whole ? a.body.trim() : text}</p>}
        <div class="ann-foot">
          <By a={a} now={now} />
          <div class="ann-foot-acts">
            {here && <BusyButton kind="primary" size="sm" icon="check" busy={busy === a.id} busyLabel="Saving…" onClick={() => void confirm(a)}>I have read this</BusyButton>}
            <Button size="sm" kind={here ? "ghost" : a.toConfirm ? "primary" : ""} label={`Read: ${a.title}`} onClick={onOpen}>{cut || a.toConfirm && !here ? "Read all of it" : "Open"}</Button>
          </div>
        </div>
      </div>
      {isNew(a) && !a.toConfirm && !isPinned(a, now) && <IconButton icon="x" label="Mark as read" onClick={() => void read()} />}
    </article>
  );
}

export function AnnouncementsHome() {
  const s = useSession(), { list, ready, error, reload } = useAnnouncements();
  const [open, setOpen] = useState<string | null>(null);
  const sheet = open && <AnnouncementSheet id={open} first={list.find((a) => a.id === open)} onClose={() => setOpen(null)} />;
  if (!list.length) return <>
    {/* Never read, and not because there is no connection: Home says that over the page. */}
    {error && !ready && !s.offline && <Failed error="Could not check for announcements."><Button size="sm" onClick={() => void reload()}>Try again</Button></Failed>}
    {sheet}
  </>;
  return <div data-testid="announcements"><Waiting list={list} onOpen={setOpen} />{sheet}</div>;
}

/** The card and its lines. Its clock runs only while there is something to show. */
function Waiting({ list, onOpen }: { list: readonly Announcement[]; onOpen: (id: string) => void }) {
  const s = useSession(), now = useNow(60_000), [all, setAll] = useState(false);
  const [first, ...rest] = list, lines = all ? rest : rest.slice(0, LINES);
  return (
    <Section title="Announcements" sub={list.length > 1 ? `${list.length}` : undefined} right={<Button size="sm" kind="ghost" onClick={() => s.go("announcements")}>See all</Button>}>
      <Hero key={first.id} a={first} now={now} onOpen={() => onOpen(first.id)} />
      {lines.length > 0 && <Rows class="ann-list" keys={lines.map((a) => a.id)} aria-label="More announcements">
        {lines.map((a) => <li key={a.id}><AnnouncementRow a={a} now={now} slim onOpen={() => onOpen(a.id)} /></li>)}
      </Rows>}
      {rest.length > LINES && <div><LinkButton tone="muted" expanded={all} onClick={() => setAll(!all)}>{all ? "Show fewer" : `Show all (${list.length})`}</LinkButton></div>}
    </Section>
  );
}

/** "New announcement" beside the greeting, for whoever may post somewhere. */
export function AnnounceButton() {
  const { mayPost } = useAnnouncements(), [writing, setWriting] = useState(false), [open, setOpen] = useState<string | null>(null);
  if (!mayPostAnywhere(mayPost)) return null;
  return <>
    <Button icon="megaphone" onClick={() => setWriting(true)}>New announcement</Button>
    {writing && <AnnouncementForm mayPost={mayPost} onClose={() => setWriting(false)} onDone={(a) => { setWriting(false); if (a.state !== "live") setOpen(a.id); }} />}
    {open && <AnnouncementSheet id={open} onClose={() => setOpen(null)} />}
  </>;
}
