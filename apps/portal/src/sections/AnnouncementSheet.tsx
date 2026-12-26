// One announcement, to read: who wrote it, for whom, the whole text, and the button that says it was read. Those who may post there
// also see how far it got, who has not confirmed, and can correct it, remind people or take it down.
import { useEffect, useRef, useState } from "preact/hooks";
import { BusyButton, Button, Icon, Pill, Segmented, Sheet, agoInline } from "@mini/kit";
import { announcement, announcementDown, announcementReaders, changeAnnouncement, deleteAnnouncement, markAnnouncementSeen, remindReaders, tellAnnouncements, useAnnouncementNews, useAnnouncements } from "../announcementsApi";
import { byWords, dayWords, fileName, isPinned, momentWords, placeWords, readersCsvRows, type Announcement, type Reader, type Readers } from "../announcements";
import { toCsv } from "../csv";
import { toPortalError } from "../host";
import { Async, Avatar, EmptyState, MoreMenu, confirmDialog, copyText, downloadText, run, toast, useBusy, useNow, useResource, type PageHeadMoreItem } from "../kitx";
import { PageText } from "../pageText";
import { useSession } from "../session";
import { bare, fmtTime, plural } from "../util";
import { AnnouncementForm } from "./AnnouncementForm";
import { Bar, By, useConfirm } from "./announcementParts";

export function AnnouncementSheet({ id, first, onClose }: { id: string; /** What the list already has of it, shown while it is read. */ first?: Announcement; onClose: () => void }) {
  const s = useSession(), org = bare(s.org.id), now = useNow(60_000), { mayPost } = useAnnouncements();
  const res = useResource(() => announcement(s.account, org, id), [s.account, org, id], false, []);
  const [editing, setEditing] = useState(false);
  const [busy, wrap] = useBusy();
  const [saving, confirm] = useConfirm(() => void res.reload());
  useAnnouncementNews((what) => { if (what === "changed") void res.reload(); });
  // What it said when it was opened stays while a newer copy is read; one that is gone says so.
  const gone = res.error?.status === 404, a = gone ? undefined : res.data ?? first;

  // Opening it is seeing it. Said once, after the text is on the screen.
  const seen = useRef("");
  useEffect(() => {
    const at = res.data;
    if (!at || !at.forMe || at.mine || at.seenAt || at.state !== "live" || seen.current === at.id) return;
    seen.current = at.id;
    void markAnnouncementSeen(s.account, org, at.id).then(() => tellAnnouncements("confirmed"), () => { seen.current = ""; });
  }, [res.data]);

  const change = (words: string, fn: () => Promise<Announcement>, undo?: { label: string; run: () => unknown }) => wrap(() => run({ done: words, undo }, async () => { res.set(await fn()); tellAnnouncements(); }));
  const setDown = (down: boolean, undo = true): Promise<unknown> => change(down ? "Taken down. Nobody can read it now." : "It is back for everyone.", () => announcementDown(s.account, org, id, down),
    undo ? { label: "Undo", run: () => setDown(!down, false) } : undefined);
  const remove = async () => {
    if (!a || !await confirmDialog({ title: `Delete “${a.title}”?`, body: a.state === "down" ? "The text and the list of who read it are deleted for good." : "It is not posted, and its text is deleted for good.", confirmLabel: "Delete announcement" })) return;
    if (await wrap(() => run({ done: "Announcement deleted" }, () => deleteAnnouncement(s.account, org, id), () => tellAnnouncements()))) onClose();
  };
  const copy = async () => { if (a) toast(await copyText(a.body ? `${a.title}\n\n${a.body}` : a.title) ? "Copied" : "Could not copy. Select the text and copy it by hand."); };

  if (editing && a) return <AnnouncementForm mayPost={mayPost} was={a} onClose={() => setEditing(false)} onDone={(next) => { res.set(next); setEditing(false); }} />;

  const more: PageHeadMoreItem[] = !a ? [] : [
    { label: "Copy the text", icon: "copy", onClick: () => void copy() },
    ...(a.canManage && isPinned(a, now) ? [{ label: "Unpin from Home", icon: "pin", onClick: () => void change("Unpinned", () => changeAnnouncement(s.account, org, id, { revision: a.revision, pinnedUntil: null })) }] : []),
    ...(a.canManage && a.state === "live" ? [{ label: "Take down", icon: "eyeoff", sep: true, danger: true, onClick: () => void setDown(true) }] : []),
    ...(a.canManage && a.state !== "live" ? [{ label: "Delete…", icon: "trash", sep: true, danger: true, onClick: () => void remove() }] : []),
  ];
  const due = a?.toConfirm ? byWords(a.confirmBy, now) : null;
  const footer = !a ? <Button onClick={onClose}>Close</Button> : <>
    <MoreMenu items={more} label="More for this announcement" up />
    <div class="ann-sheet-foot">
      {a.toConfirm && res.data && <span class="ann-foot-note">{due && <><span class={due.late ? "ann-late" : undefined}>{due.text}.</span> </>}The people who post here see that you confirmed.</span>}
      {a.canManage && a.state !== "down" && <Button disabled={busy || !res.data} onClick={() => setEditing(true)}>Edit</Button>}
      {a.canManage && a.state === "down" && <BusyButton kind="primary" busy={busy} onClick={() => void setDown(false)}>Put back</BusyButton>}
      {a.canManage && (a.state === "planned" || a.state === "held") && <BusyButton kind="primary" busy={busy} disabled={!res.data} onClick={() => void change("Posted", () => changeAnnouncement(s.account, org, id, { revision: a.revision, publishNow: true }))}>Post now</BusyButton>}
      {/* Only the words the portal has now can be confirmed, so it waits for them. */}
      {a.toConfirm ? <BusyButton kind="primary" icon="check" busy={saving === a.id} busyLabel="Saving…" disabled={!res.data || res.loading} onClick={() => void confirm(a).then((done) => { if (done) res.set(done); })}>I have read this</BusyButton>
        : !a.canManage && <Button onClick={onClose}>Close</Button>}
    </div>
  </>;
  return (
    <Sheet title={a?.title ?? "Announcement"} width={600} start="footer" onClose={onClose} footer={footer}
      sub={a && <span class="ann-eyebrow">{placeWords(a, s.org.name)}{a.guests && a.canManage && <span>· guests too</span>}{isPinned(a, now) && a.pinnedUntil && <Pill kind="neutral" icon="pin">{`Pinned until ${dayWords(a.pinnedUntil, now)}`}</Pill>}</span>}>
      {gone ? <EmptyState icon="megaphone" title="This announcement is not there any more" sub="It was taken down, or it is no longer meant for you." />
        : <Async res={{ ...res, data: a }} rows={5}>{(it) => <div class="ann-read">
          <div class="ann-read-head"><By a={it} now={now} size={32} /></div>
          <State a={it} now={now} />
          {it.body ? <PageText text={it.body} title={it.title} /> : <p class="muted" style={{ margin: 0 }}>There is no more to it than the title.</p>}
          {it.confirmedAt && !it.toConfirm && it.askConfirm && <div class="ann-said" role="status"><Icon name="check" size={16} /><span>You confirmed that you read this, {fmtTime(it.confirmedAt)}.</span></div>}
          {it.canManage && it.state === "live" && <WhoRead a={it} now={now} />}
        </div>}</Async>}
    </Sheet>
  );
}

/** What is unusual about it, in one line over the text. */
function State({ a, now }: { a: Announcement; now: number }) {
  const line = a.state === "down" ? { icon: "eyeoff", tone: "warn", text: `Taken down${a.takenDownBy ? ` by ${a.takenDownBy}` : ""}${a.takenDownAt ? `, ${agoInline(a.takenDownAt, now)}` : ""}. Only the people who post here see it.` }
    : a.state === "planned" && a.publishAt ? { icon: "clock", tone: "info", text: `Goes out ${momentWords(a.publishAt, now)}. Until then only the people who post here see it.` }
    : a.state === "held" ? { icon: "warn", tone: "warn", text: `${a.author.name} could no longer post here when its time came, so it was not posted. Post it now, or delete it.` }
    : a.askedAgain ? { icon: "info", tone: "info", text: "It changed since you confirmed it. Please read it once more." } : null;
  return line && <div class="ann-said" data-tone={line.tone}><Icon name={line.icon} size={16} /><span>{line.text}</span></div>;
}

const FIRST = 24;

/** How far it got. Names only for a confirmation: who merely opened it is a number. */
function WhoRead({ a, now }: { a: Announcement; now: number }) {
  const s = useSession(), org = bare(s.org.id);
  const res = useResource(() => announcementReaders(s.account, org, a.id), [s.account, org, a.id, a.revision], false, []);
  const [tab, setTab] = useState<"waiting" | "confirmed">("waiting");
  const [all, setAll] = useState(false);
  const [busy, wrap] = useBusy();
  useAnnouncementNews(() => void res.reload());
  const remind = async (n: number) => {
    if (!await confirmDialog({ title: `Remind ${plural(n, "person", "people")}?`, body: "It comes to the top of their inbox once more.", confirmLabel: `Remind ${plural(n, "person", "people")}`, danger: false })) return;
    await wrap(() => run({ done: (k: number) => `${plural(k, "person", "people")} reminded` }, () => remindReaders(s.account, org, a.id), () => res.reload()));
  };
  return (
    <section class="ann-who" aria-label="Who read it">
      <Async res={res} rows={2}>{(r: Readers) => {
        const part = r.askConfirm ? r.confirmed.length : r.seen, tabNow = r.waiting.length === 0 ? "confirmed" : r.confirmed.length === 0 ? "waiting" : tab;
        const people = tabNow === "confirmed" ? r.confirmed : r.waiting, wait = r.remindFrom !== null && r.remindFrom > now ? r.remindFrom : null;
        const names = () => people.map((p) => p.name).join("\n");
        return <>
          <div class="ann-who-head">
            <div>
              <div class="ann-who-n">{part}<small> of {r.audience} {r.askConfirm ? "confirmed" : "saw it"}</small></div>
              {r.askConfirm && <div class="pt-meta" style={{ marginTop: "var(--sp-1)" }}>{`${plural(r.seen, "person", "people")} opened it${a.confirmBy ? ` · ${byWords(a.confirmBy, now)?.text.toLowerCase()}` : ""}`}</div>}
            </div>
            {r.askConfirm && r.audience > 0 && <div style={{ display: "flex", gap: "var(--sp-1)" }}>
              {r.waiting.length > 0 && <BusyButton size="sm" icon="bell" busy={busy} disabled={wait !== null} title={wait === null ? undefined : `They were asked less than an hour ago. You can remind them from ${fmtTime(wait)}.`} onClick={() => void remind(r.waiting.length)}>{`Remind ${r.waiting.length}`}</BusyButton>}
              <MoreMenu label="More for the list of readers" items={[
                { label: "Copy these names", icon: "copy", onClick: () => void copyText(names()).then((ok) => toast(ok ? "Names copied" : "Could not copy the names.", ok ? "ok" : "error")) },
                { label: "Save as a spreadsheet", icon: "download", onClick: () => { if (!downloadText(fileName(a.title), toCsv(["Name", "Status", "Confirmed at"], readersCsvRows(r)))) toast("Could not save the file here.", "error"); } },
              ]} />
            </div>}
          </div>
          {r.audience > 0 ? <Bar part={part} whole={r.audience} /> : <p class="muted" style={{ margin: 0 }}>Nobody else is there to read it yet.</p>}
          {wait !== null && r.waiting.length > 0 && <div class="pt-meta">{`Asked ${agoInline(a.remindedAt ?? now, now)}. You can remind them again from ${fmtTime(wait)}.`}</div>}
          {r.askConfirm && r.audience > 0 && <>
            {r.waiting.length > 0 && r.confirmed.length > 0 && <Segmented<"waiting" | "confirmed"> label="Who read it" value={tabNow} onChange={(t) => { setTab(t); setAll(false); }} items={[{ value: "waiting", label: `Not yet (${r.waiting.length})` }, { value: "confirmed", label: `Confirmed (${r.confirmed.length})` }]} />}
            <ul class="ann-people" aria-label={tabNow === "confirmed" ? "Confirmed" : "Not confirmed yet"} tabIndex={people.length > 8 ? 0 : undefined}>
              {(all ? people : people.slice(0, FIRST)).map((p: Reader) => <li key={p.id}><Avatar name={p.name} size={24} /><span>{p.name}{p.at !== null && <small>{tabNow === "confirmed" ? agoInline(p.at, now) : "Confirmed the earlier words"}</small>}</span></li>)}
            </ul>
            {people.length > FIRST && !all && <div><Button size="sm" kind="ghost" onClick={() => setAll(true)}>{`Show all (${people.length})`}</Button></div>}
          </>}
        </>;
      }}</Async>
    </section>
  );
}
/** For callers that only need to know whether a failed read means that it is gone. */
export const isGone = (e: unknown): boolean => toPortalError(e).status === 404;
