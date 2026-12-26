// The page that is kept of a trip: its cover, how long and where, the best moments, and every day with its words and photos. It is made
// of the plan, the stays and the journal, and can be saved as one file that opens in any browser.
import { BusyButton, Button, Dialog, ErrorNote, Icon, IconButton, Skeleton, TextArea } from "@mini/kit";
import { saveFile } from "@mini/bring/save";
import { useEffect, useRef, useState } from "preact/hooks";
import { plural } from "./core";
import { dateText, dayName } from "./days";
import { coverOf, photosOf, storyOf } from "./journal";
import { dots, useSaving } from "./parts";
import { Mosaic, Pic, PhotoView } from "./Photos";
import type { Desk } from "./shared";
import { storyFile } from "./storyFile";
import { type JournalDesk, pictureOf } from "./useJournal";
import type { TripOut } from "./worker";

function WholeForm({ was, onSave, onClose }: { was: string; onSave: (words: string) => Promise<void>; onClose: () => void }) {
  const [words, setWords] = useState(was), { busy, error, errorId, save } = useSaving(async () => { await onSave(words); onClose(); });
  return (
    <Dialog title="The whole trip" width={500} typed={words} onClose={onClose} footer={<><Button onClick={onClose}>Cancel</Button><BusyButton kind="primary" busy={busy} busyLabel="Saving…" onClick={save}>Save</BusyButton></>}>
      <div class="tr-form"><TextArea label="What do you want to remember?" rows={5} maxLength={2000} value={words} onInput={setWords} placeholder="Five of us, one small car, and rain on every day but the last" /><ErrorNote id={errorId} error={error} /></div>
    </Dialog>
  );
}

export function StoryPage({ data, desk, book, onBack }: { data: TripOut; desk: Desk; book: JournalDesk; onBack: () => void }) {
  const { trip, today } = data, { journal } = book, [open, setOpen] = useState<string | null>(null), [telling, setTelling] = useState(false), [saving, setSaving] = useState(false);
  const title = useRef<HTMLHeadingElement>(null);
  useEffect(() => { title.current?.closest("[data-page-scroll]")?.scrollTo?.(0, 0); title.current?.focus({ preventScroll: true }); }, [!journal]);
  // Escape goes back to the journal. A window or a menu that is open takes it first.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape" && !e.defaultPrevented && !e.isComposing && !e.repeat && !(e.target as HTMLElement | null)?.closest?.("input, textarea, select, [role=dialog]")) { e.preventDefault(); e.stopImmediatePropagation(); onBack(); } };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [onBack]);
  if (!journal) return book.error ? <ErrorNote error={book.error} /> : <Skeleton height={320} />;
  const s = storyOf(data, journal), photos = photosOf(journal);
  async function save() {
    setSaving(true);
    try {
      const pictures = new Map<string, string>();
      for (const p of photos) pictures.set(p.id, await pictureOf(trip.id, p.id, "large"));
      const file = `${s.name}.html`.replace(/[\\/:*?"<>|]/g, "-");
      if (!saveFile(file, storyFile(s, pictures), "text/html;charset=utf-8")) throw new Error("The page could not be saved from this window.");
      desk.tell(`Saving “${file}” to your downloads`, undefined, "One file with all its photos. It opens in any browser, and prints.");
    } catch (e) { desk.fail(e); }
    setSaving(false);
  }
  return (
    <article class="tr-story">
      <div class="tr-story-bar">
        <Button size="sm" icon="left" onClick={onBack}>Journal</Button><span class="tr-grow" />
        <BusyButton size="sm" busy={saving} busyLabel="Saving…" onClick={() => void save()}>Save as a file</BusyButton>
      </div>
      <header class="tr-cover" data-pic={s.cover ? "" : undefined}>
        {s.cover && <Pic trip={trip.id} photo={s.cover} large alt="" class="tr-cover-pic" />}
        <div class="tr-cover-says"><h1 ref={title} tabIndex={-1}>{s.name}</h1><p>{dots(s.dates, s.places)}</p></div>
      </header>
      <dl class="tr-facts">{s.facts.map((f) => <div key={f.what}><dd class="num">{f.count}</dd><dt>{f.what}</dt></div>)}</dl>
      {s.words ? <blockquote class="tr-words"><p>{s.words}</p><IconButton icon="edit" label="Edit what you say of the whole trip" haspopup="dialog" onClick={() => setTelling(true)} /></blockquote>
        : <p class="tr-words-add"><Button size="sm" icon="edit" haspopup="dialog" onClick={() => setTelling(true)}>Say something about the whole trip</Button></p>}
      {(s.best.length > 0 || s.stops.length > 0) && <div class="tr-story-two">
        {s.best.length > 0 && <section aria-label="Best moments"><h2>Best moments</h2>
          {/* biome-ignore lint/a11y/noRedundantRoles: WebKit drops list semantics from a list styled list-style: none */}
          <ul role="list" class="tr-story-best">{s.best.map((b) => <li key={b.day}><Icon name="star" size={16} /><span>{b.text}<small>{b.name}</small></span></li>)}</ul></section>}
        {s.stops.length > 0 && <section aria-label="Where you slept"><h2>Where you slept</h2>
          {/* biome-ignore lint/a11y/noRedundantRoles: WebKit drops list semantics from a list styled list-style: none */}
          <ol role="list" class="tr-story-stops">{s.stops.map((n) => <li key={n.from} data-way={n.way ? "" : undefined}><span>{n.title}<small>{dots(dateText(n.from, today), n.way ? "On the way" : plural(n.nights, "night"))}</small></span></li>)}</ol></section>}
      </div>}
      {s.days.map((d) => (
        <section key={d.day} class="tr-tell" aria-label={dayName(d.day)} data-short={d.page ? undefined : ""}>
          <header><p class="tr-tell-day">{dots(dayName(d.day), d.number > 0 && `Day ${d.number}`)}</p>{d.page?.title && <h2>{d.page.title}</h2>}</header>
          {d.page?.text && <p class="tr-tell-text">{d.page.text}</p>}
          {d.page && <Mosaic trip={trip.id} photos={d.page.photos} of={dayName(d.day)} large captions onOpen={setOpen} />}
          {d.did.length > 0 && <p class="tr-tell-did"><span class="sr-only">That day: </span>{dots(...d.did)}</p>}
        </section>
      ))}
      {telling && <WholeForm was={s.words ?? ""} onSave={book.whole} onClose={() => setTelling(false)} />}
      {open && <PhotoView trip={trip.id} name={trip.name} photos={photos} start={open} cover={coverOf(journal)?.id} book={book} desk={desk} onClose={() => setOpen(null)} />}
    </article>
  );
}
