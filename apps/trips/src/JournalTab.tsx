// The journal: one page for each day of the trip so far, with a few words, the best moment and photos. While the trip is on, today comes
// first. Photos can be added all at once: each goes to the day it was taken.
import { BusyButton, Button, Dialog, ErrorNote, Field, Icon, Skeleton, TextArea } from "@mini/kit";
import { TypedBack, useKeptForm } from "@mini/kit/src/keptForm";
import { mini } from "@mini/sdk";
import { useEffect, useRef, useState } from "preact/hooks";
import { clip, plural } from "./core";
import { dayName } from "./days";
import { BEST_MAX, coverOf, daysToTell, type DayWords, type JournalDay, photosOf, TEXT_MAX, TITLE_MAX } from "./journal";
import { editedIn } from "./edits";
import { ACCEPT, pastedPictures } from "./photo";
import { dots, enterSaves, useSaving } from "./parts";
import { Mosaic, Pic, PhotoView } from "./Photos";
import type { Desk } from "./shared";
import type { JournalDesk } from "./useJournal";
import type { TripOut } from "./worker";

/** Opens the window's own file dialog, or takes files that are dropped on `drop`. */
export function AddPhotos({ label, spoken, primary, disabled, onFiles }: { label: string; spoken?: string; primary?: boolean; disabled?: boolean; onFiles: (files: File[]) => void }) {
  const input = useRef<HTMLInputElement>(null);
  return <>
    <input ref={input} type="file" accept={ACCEPT} multiple hidden tabIndex={-1} aria-hidden="true" onChange={(e) => { const el = e.currentTarget; onFiles([...(el.files ?? [])]); el.value = ""; }} />
    <Button size="sm" icon="image" kind={primary ? "primary" : undefined} label={spoken} disabled={disabled} onClick={() => input.current?.click()}>{label}</Button>
  </>;
}
const carries = (e: DragEvent): boolean => [...(e.dataTransfer?.types ?? [])].includes("Files");
const imagesIn = (e: DragEvent): File[] => [...(e.dataTransfer?.files ?? [])].filter((f) => !f.type || f.type.startsWith("image/"));

const listed = (names: readonly string[], most: number): string => (names.length > most ? `${names.slice(0, most).join(", ")} and ${names.length - most} more` : names.join(", "));

function DayForm({ trip, day, book, onClose }: { trip: string; day: JournalDay; book: JournalDesk; onClose: () => void }) {
  const { page } = day, /** As the form was opened. */ [opened] = useState<Partial<DayWords>>(page ?? {}), [title, setTitle] = useState(page?.title ?? ""), [text, setText] = useState(page?.text ?? ""), [best, setBest] = useState(page?.best ?? "");
  const kept = useKeptForm(mini, `journal:${trip}:${day.day}`, day.name, { title, text, best }, (v) => { setTitle(v.title); setText(v.text); setBest(v.best); });
  const { busy, error, errorId, save } = useSaving(async () => { await book.words(day.day, editedIn({ title: opened.title, text: opened.text, best: opened.best }, { title, text, best })); onClose(); });
  return (
    <Dialog title={dayName(day.day)} sub={day.number ? `Day ${day.number}` : undefined} width={560} first="textarea" typed={[title, text, best]} onClose={onClose} footer={<><Button onClick={onClose}>Cancel</Button><BusyButton kind="primary" busy={busy} busyLabel="Saving…" onClick={save}>Save</BusyButton></>}>
      {/* biome-ignore lint/a11y/noStaticElementInteractions: Enter is about the boxes inside */}
      <div class="tr-form" onKeyDown={(e) => { enterSaves(save)(e); if (e.key === "Enter" && (e.ctrlKey || e.metaKey) && !e.repeat) { e.preventDefault(); save(); } }}>
        <TypedBack kept={kept} />
        <TextArea label="How was the day?" rows={7} value={text} onInput={setText} maxLength={TEXT_MAX} placeholder="Where you went, who you met, what you ate" hint={day.did.length ? `On the plan: ${listed(day.did, 5)}` : undefined} />
        <Field label="Best moment (optional)" value={best} onInput={(v) => setBest(clip(v, BEST_MAX))} onEnter={save} placeholder="The view from the tower at sunset" />
        <Field label="A name for the day (optional)" value={title} onInput={(v) => setTitle(clip(v, TITLE_MAX))} onEnter={save} placeholder={day.did[0] ?? "Getting lost in the old town"} />
        <ErrorNote id={errorId} error={error} />
      </div>
    </Dialog>
  );
}

function DayCard({ trip, day, book, onWrite, onPhoto }: { trip: string; day: JournalDay; book: JournalDesk; onWrite: () => void; onPhoto: (id: string) => void }) {
  const { page, did } = day, [over, setOver] = useState(false), number = Number(day.day.slice(8));
  const drop = {
    onDragOver: (e: DragEvent) => { if (!carries(e)) return; e.preventDefault(); e.stopPropagation(); if (e.dataTransfer) e.dataTransfer.dropEffect = "copy"; setOver(true); },
    onDragLeave: (e: DragEvent) => { if (!(e.currentTarget as HTMLElement).contains(e.relatedTarget as Node | null)) setOver(false); },
    onDrop: (e: DragEvent) => { if (!carries(e)) return; e.preventDefault(); e.stopPropagation(); setOver(false); void book.add(imagesIn(e), day.day); },
  };
  const written = page?.title || page?.text || page?.best;
  return (
    <section class="tr-day mini-home-card" aria-label={dayName(day.day)} data-over={over ? "" : undefined} data-today={day.today ? "" : undefined} data-day={day.day} {...drop}>
      <header class="tr-day-head">
        <span class="tr-day-date" aria-hidden="true"><small>{day.name.replace(/[\d,]/g, "").trim().split(/\s+/)[0]}</small><b class="num">{number}</b></span>
        <div class="tr-grow">
          <h2>{page?.title ?? (day.today ? "Today" : dayName(day.day))}</h2>
          <p class="muted tr-small">{dots(page?.title && (day.today ? "Today" : dayName(day.day)), day.number > 0 ? `Day ${day.number}` : "Outside the trip’s dates now", !page?.title && did.length > 0 && listed(did, 3))}</p>
        </div>
        <span class="tr-day-do">
          <AddPhotos label="Photos" spoken={`Add photos to ${dayName(day.day)}`} disabled={!!book.busy} onFiles={(f) => void book.add(f, day.day)} />
          <Button size="sm" icon="edit" kind={day.today && !written ? "primary" : undefined} haspopup="dialog" label={`${written ? "Edit" : "Write about"} ${dayName(day.day)}`} onClick={onWrite}>{written ? "Edit" : "Write"}</Button>
        </span>
      </header>
      {page?.text && <p class="tr-day-text">{page.text}</p>}
      {page?.best && <p class="tr-best-line"><Icon name="star" size={14} /><span><span class="sr-only">Best moment: </span>{page.best}</span></p>}
      {page && <Mosaic trip={trip} photos={page.photos} of={dayName(day.day)} onOpen={onPhoto} />}
    </section>
  );
}

export function JournalTab({ data, desk, book, onStory }: { data: TripOut; desk: Desk; book: JournalDesk; /** Opens the page that is kept of the trip. */ onStory: () => void }) {
  const { trip } = data, { journal } = book, [writing, setWriting] = useState<string | null>(null), [open, setOpen] = useState<string | null>(null);
  const add = useRef(book.add);
  add.current = book.add;
  // A pasted picture goes to the day it was taken, or to today.
  useEffect(() => {
    const paste = (e: ClipboardEvent) => {
      const files = pastedPictures(e);
      if (!files.length || document.querySelector('[role="dialog"]') || (e.target as HTMLElement).matches?.("input, textarea")) return;
      e.preventDefault();
      void add.current(files);
    };
    document.addEventListener("paste", paste);
    return () => document.removeEventListener("paste", paste);
  }, []);
  if (!journal) return book.error ? <ErrorNote error={book.error} /> : <div class="tr-parts" aria-busy="true"><Skeleton height={120} /><Skeleton height={72} /><Skeleton height={72} /></div>;
  const days = daysToTell(data, journal), on = trip.status === "now", photos = photosOf(journal), cover = coverOf(journal), told = days.filter((d) => d.page).length;
  // While the trip is on, what was today comes first and the days before it follow, the latest first.
  const order = on ? [...days].reverse() : days, day = days.find((d) => d.day === writing);
  return (
    // biome-ignore lint/a11y/noStaticElementInteractions: every drop has a button that does the same
    <div class="tr-parts tr-journal" onDragOver={(e) => { if (carries(e)) e.preventDefault(); }} onDrop={(e) => { if (!carries(e)) return; e.preventDefault(); void book.add(imagesIn(e)); }}>
      <section class="tr-journal-top mini-home-card" aria-label="The journal so far" data-pic={cover ? "" : undefined}>
        {cover && <Pic trip={trip.id} photo={cover} large alt="" class="tr-journal-pic" />}
        <div class="tr-journal-says">
          <h2>{told ? (on ? "Your trip so far" : "Your trip, to keep") : on ? "Start the journal" : "How was it?"}</h2>
          <p>{told ? dots(`${told} of ${plural(days.length, "day")} told`, photos.length > 0 && plural(photos.length, "photo")) : "A few words or photos for each day make a page of the trip to keep."}</p>
          <div class="tr-journal-do">
            {told > 0 && <Button size="sm" kind="primary" icon="book" onClick={onStory}>Open the trip’s page</Button>}
            <AddPhotos label="Add photos" primary={!told && !on} disabled={!!book.busy} onFiles={(f) => void book.add(f)} />
          </div>
        </div>
      </section>
      <p class="muted tr-small tr-journal-note" role="status">{book.busy || (told ? "" : `Each photo goes to the day it was taken. ${trip.shared ? "Only you see your journal: it is not shared with the trip." : "Your journal stays on this computer."}`)}</p>
      {order.map((d) => <DayCard key={d.day} trip={trip.id} day={d} book={book} onWrite={() => setWriting(d.day)} onPhoto={setOpen} />)}
      {day && <DayForm trip={trip.id} day={day} book={book} onClose={() => setWriting(null)} />}
      {open && <PhotoView trip={trip.id} name={trip.name} photos={photos} start={open} cover={cover?.id} book={book} desk={desk} onClose={() => setOpen(null)} />}
    </div>
  );
}
