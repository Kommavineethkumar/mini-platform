// What the announcement screens share: the line of a list, who wrote it, how many read it, and the press that confirms.
import { useState } from "preact/hooks";
import { Icon, Pill, agoInline } from "@mini/kit";
import { confirmAnnouncement, changedMeanwhile, tellAnnouncements } from "../announcementsApi";
import { byWords, excerpt, isNew, isPinned, momentWords, placeWords, progressWords, share, type Announcement } from "../announcements";
import { toPortalError } from "../host";
import { Avatar, toast } from "../kitx";
import { answered } from "../moves";
import { useSession } from "../session";
import { bare, fmtTime } from "../util";
import "./announcements.css";

/** The picture of an announcement. `quiet` for one that asks nothing. */
export function Mark({ small, quiet, icon = "megaphone" }: { small?: boolean; quiet?: boolean; icon?: "megaphone" | "clock" | "pin" | "warn" }) {
  return <span class="ann-mark" aria-hidden="true" data-small={small ? "" : undefined} data-quiet={quiet ? "" : undefined}><Icon name={icon} size={small ? 17 : 22} /></span>;
}

export function By({ a, now, size = 20 }: { a: Announcement; now: number; size?: number }) {
  return (
    <span class="ann-by">
      <Avatar name={a.author.name} size={size} />
      <span><b>{a.mine ? "You" : a.author.name}</b>{a.publishedAt ? <> · <span title={fmtTime(a.publishedAt)}>{agoInline(a.publishedAt, now)}</span></> : null}{a.editedAt ? <> · <span title={`${a.editedBy ?? "Somebody"}, ${fmtTime(a.editedAt)}`}>edited</span></> : null}</span>
    </span>
  );
}

/** "8 of 12 confirmed" over its bar. */
export function Meter({ a }: { a: Announcement }) {
  const c = a.counts, words = progressWords(a);
  if (!c || !words) return null;
  const part = a.askConfirm ? c.confirmed : c.seen;
  return <span class="ann-meter"><span>{words}</span>{c.audience > 0 && <Bar part={part} whole={c.audience} />}</span>;
}
export function Bar({ part, whole }: { part: number; whole: number }) {
  return <span class="ann-bar" aria-hidden="true" data-full={whole > 0 && part >= whole ? "" : undefined}><i style={{ transform: `scaleX(${share(part, whole) / 100})` }} /></span>;
}

/** What it asks of this person or says about itself, at the end of its line. One pill: the one that matters most. */
export function Standing({ a, now }: { a: Announcement; now: number }) {
  if (a.state === "down") return <Pill kind="neutral">Taken down</Pill>;
  if (a.state === "held") return <Pill kind="warn">Not posted</Pill>;
  if (a.state === "planned") return a.publishAt ? <Pill kind="progress" icon="clock">{`Goes out ${momentWords(a.publishAt, now)}`}</Pill> : null;
  if (a.toConfirm) return <Pill kind="warn">{a.askedAgain ? "Confirm again" : "Please confirm"}</Pill>;
  if (a.askConfirm && a.confirmedAt) return <Pill kind="ok" icon="check">Confirmed</Pill>;
  return isPinned(a, now) ? <Pill kind="neutral" icon="pin">Pinned</Pill> : null;
}

/** One announcement as a line that opens it. `slim`: a title and who wrote it, under the card on Home. */
export function AnnouncementRow({ a, now, slim, onOpen }: { a: Announcement; now: number; slim?: boolean; onOpen: () => void }) {
  const s = useSession(), fresh = isNew(a), due = a.toConfirm ? byWords(a.confirmBy, now) : null, more = slim ? "" : excerpt(a.body, 220).text;
  return (
    <button type="button" class="ann-row" data-new={fresh ? "" : undefined} data-slim={slim ? "" : undefined} data-announcement={a.id} onClick={onOpen}>
      <Mark small quiet={!fresh && !a.toConfirm} icon={a.state === "planned" ? "clock" : a.state === "held" ? "warn" : "megaphone"} />
      <span class="ann-row-main">
        <span class="ann-row-title">{a.title}{fresh && <span class="sr-only"> (new)</span>}</span>
        {more && <span class="ann-row-text">{more}</span>}
        <span class="ann-row-meta">
          <span>{a.mine ? "You" : a.author.name}</span>
          <span>{placeWords(a, s.org.name)}</span>
          {a.publishedAt && <span title={fmtTime(a.publishedAt)}>{agoInline(a.publishedAt, now)}</span>}
          {due && <span class={due.late ? "ann-late" : undefined}>{due.text}</span>}
        </span>
      </span>
      <span class="ann-row-end">
        <Standing a={a} now={now} />
        {!slim && a.state === "live" && <Meter a={a} />}
      </span>
    </button>
  );
}

/** Confirms that this person read the words they have in front of them. Resolves to the announcement as it is then, or null. */
export function useConfirm(onChanged: (newest: "read-again") => void): [busy: string | null, confirm: (a: Announcement) => Promise<Announcement | null>] {
  const s = useSession(), [busy, setBusy] = useState<string | null>(null);
  const confirm = async (a: Announcement) => {
    if (busy) return null;
    setBusy(a.id);
    try {
      const done = await confirmAnnouncement(s.account, bare(s.org.id), a);
      toast("Thanks. You confirmed that you read it.");
      answered();
      tellAnnouncements();
      return done;
    } catch (e) {
      toast(changedMeanwhile(e) ? "It was changed just now. Read it again, then confirm." : toPortalError(e).message, "error");
      if (changedMeanwhile(e)) onChanged("read-again");
      return null;
    } finally { setBusy(null); }
  };
  return [busy, confirm];
}
