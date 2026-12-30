// The journal of the trip on screen, and every change to it with its way back. Pictures are read when they are drawn, several at once.
import { mini } from "@mini/sdk";
import { useCallback, useEffect, useRef, useState } from "preact/hooks";
import { clip, problem, plural } from "./core";
import { DAY_PHOTOS, type DayPage, type DayWords, type Journal, type PhotoRef, photosOf, sortByDay, TRIP_PHOTOS, withCaption, withWords, wordsBack } from "./journal";
import { addPicture, changeBook, changePage, dropPictures, isJournalKey, type Kv, readJournal, readPictures, tidy } from "./journalStore";
import { dayTitle } from "./days";
import { readShot, takenOn } from "./photo";
import { attempt, type Desk } from "./shared";
import { newId } from "./store";

const kv: Kv = { cap: (capability, op, args) => mini.cap(capability, op, args) };
/** One change writes several values: they are read once. */
const GATHER_MS = 60;

// ---------------------------------------------------------------- pictures

/** Pictures that were read, the latest last. The large ones are heavy, so only a few pages of them stay. */
const read = { small: new Map<string, string>(), large: new Map<string, string>() }, KEEP = { small: 400, large: 40 }, AT_ONCE = 6;
type Size = keyof typeof read;
const wanted = { small: new Map<string, ((url: string) => void)[]>(), large: new Map<string, ((url: string) => void)[]>() };
let soon = false;
function keep(size: Size, key: string, url: string): void {
  const all = read[size];
  all.delete(key); all.set(key, url);
  if (all.size > KEEP[size]) all.delete(all.keys().next().value as string);
}
async function fetchWanted(): Promise<void> {
  soon = false;
  for (const size of ["small", "large"] as const) {
    const asked = [...wanted[size]];
    wanted[size].clear();
    const trips = new Map<string, string[]>();
    for (const [key] of asked) { const [trip = "", id = ""] = key.split("/"); trips.set(trip, [...(trips.get(trip) ?? []), id]); }
    for (const [trip, ids] of trips) for (let i = 0; i < ids.length; i += AT_ONCE) {
      const part = ids.slice(i, i + AT_ONCE), got = await readPictures(kv, trip, part, size === "large").catch(() => new Map<string, string>());
      for (const id of part) { const key = `${trip}/${id}`, url = got.get(id) ?? ""; if (url) keep(size, key, url); for (const tell of asked.find(([k]) => k === key)?.[1] ?? []) tell(url); }
    }
  }
}
export function pictureOf(trip: string, id: string, size: Size): Promise<string> {
  const key = `${trip}/${id}`, there = read[size].get(key);
  if (there) return Promise.resolve(there);
  return new Promise((ok) => {
    wanted[size].set(key, [...(wanted[size].get(key) ?? []), ok]);
    if (!soon) { soon = true; queueMicrotask(() => void fetchWanted()); }
  });
}
/** The address of a picture: undefined while it is read, "" when it is not there. The small one stands in for the large one meanwhile. */
export function usePicture(trip: string, id: string | undefined, large = false): string | undefined {
  const key = `${trip}/${id}`, now = () => (large ? read.large.get(key) : undefined) ?? read.small.get(key);
  const [got, setGot] = useState<{ key: string; url: string } | null>(null);
  useEffect(() => {
    if (!id) return;
    let on = true;
    const put = (url: string) => { if (on) setGot((was) => (url || was?.key !== key ? { key, url } : was)); };
    if (!read.large.has(key)) void pictureOf(trip, id, "small").then(put);
    if (large) void pictureOf(trip, id, "large").then((url) => { if (url) put(url); });
    return () => { on = false; };
  }, [key, large]);
  return now() ?? (got?.key === key ? got.url : undefined);
}

// ---------------------------------------------------------------- the journal

export interface JournalDesk {
  /** Null until it was read. */
  journal: Journal | null; error: string;
  /** What is being added: "Adding 3 of 12 photos". */
  busy: string;
  /** Writes the fields that are given. */
  words: (day: string, f: Partial<DayWords>) => Promise<void>;
  /** Puts the files on `day`, or without one each on the day it was taken. */
  add: (files: readonly File[], day?: string) => Promise<void>;
  caption: (day: string, id: string, caption: string) => Promise<void>;
  remove: (day: string, id: string) => Promise<void>;
  cover: (id: string) => Promise<void>;
  whole: (words: string) => Promise<void>;
}

export function useJournal(trip: string, today: string, days: readonly string[], desk: Desk): JournalDesk {
  const [state, setState] = useState<{ trip: string; journal: Journal | null; error: string }>({ trip, journal: null, error: "" }), [busy, setBusy] = useState("");
  const turn = useRef(0), adding = useRef(false), live = useRef(desk), shown = useRef<Journal | null>(null), tidied = useRef("");
  live.current = desk;
  const load = useCallback(async () => {
    const mine = ++turn.current;
    try {
      const journal = await readJournal(kv, trip);
      if (mine !== turn.current) return;
      shown.current = journal;
      setState({ trip, journal, error: "" });
      if (tidied.current !== trip) { tidied.current = trip; void tidy(kv, trip, journal, Date.now()).catch(() => {}); }
    } catch { if (mine === turn.current) setState((s) => ({ ...s, trip, error: "The journal could not be read. Try again in a moment." })); }
  }, [trip]);
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    void load();
    const off = mini.on("storage.changed", (e) => {
      const change = e as { appId?: string; workspace?: string; key?: string };
      if (change.appId !== mini.app.id || change.workspace !== mini.context.workspace || (change.key && !isJournalKey(change.key))) return;
      clearTimeout(timer);
      timer = setTimeout(() => void load(), GATHER_MS);
    });
    return () => { turn.current++; clearTimeout(timer); off(); };
  }, [load]);

  const tell: Desk["tell"] = (...a) => live.current.tell(...a);
  /** A change, what is said of it, and its way back. */
  const undoing = (work: () => Promise<unknown>) => async () => { await work(); await load(); return undefined; };
  const page = (day: string, work: (p: DayPage) => DayPage) => changePage(kv, trip, day, work);
  /** Photos off a page: their pictures wait for an Undo. */
  const takeOff = async (day: string, ids: readonly string[]) => {
    const now = Date.now(), r = await page(day, (p) => ({ ...p, photos: p.photos.filter((x) => !ids.includes(x.id)) }));
    await changeBook(kv, trip, (b) => ({ ...b, cuts: [...(b.cuts ?? []), ...ids.map((id) => ({ id, at: now }))] }));
    return r;
  };

  return {
    journal: state.trip === trip ? state.journal : null, error: state.error, busy,
    words: async (day, f) => {
      const { before, after } = await page(day, (p) => withWords(p, f));
      await load();
      if (JSON.stringify(before) !== JSON.stringify(after)) tell(`Saved: ${dayTitle(day)}`, undoing(() => page(day, (p) => withWords(p, wordsBack(before, after, p)))));
    },
    add: (files, day) => attempt(live.current, async () => {
      if (!files.length) return;
      if (adding.current) throw problem("Photos are still being added. Wait a moment.");
      adding.current = true;
      const made = new Map<string, PhotoRef[]>(), cannot: string[] = [];
      let over = 0, lost = 0;
      try {
        const { of, left } = day ? { of: new Map([[day, [...files]]]), left: [] as File[] } : sortByDay(await Promise.all(files.map(async (file) => ({ file, day: await takenOn(file, today).catch(() => null) }))), days);
        lost = left.length;
        let n = 0, all = shown.current ? photosOf(shown.current).length : 0;
        const total = files.length - lost;
        for (const [d, some] of of) {
          let room = DAY_PHOTOS - (shown.current?.pages.get(d)?.photos.length ?? 0);
          for (const file of some) {
            setBusy(total === 1 ? "Adding the photo…" : `Adding ${++n} of ${total} photos…`);
            if (room <= 0 || all >= TRIP_PHOTOS) { over++; continue; }
            const shot = await readShot(file);
            if (!shot) { cannot.push(file.name); continue; }
            const id = newId();
            await addPicture(kv, trip, id, shot);
            made.set(d, [...(made.get(d) ?? []), { id, ratio: shot.ratio }]);
            room--; all++;
          }
          const here = made.get(d);
          if (here) await page(d, (p) => ({ ...p, photos: [...p.photos, ...here] }));
        }
      } finally { adding.current = false; setBusy(""); await load(); }
      const count = [...made.values()].reduce((sum, x) => sum + x.length, 0), on = [...made.keys()];
      const left = [
        lost && `${plural(lost, "photo")} ${lost === 1 ? "was" : "were"} not taken on a day of this trip. Add ${lost === 1 ? "it" : "them"} from the day ${lost === 1 ? "it belongs" : "they belong"} to.`,
        cannot.length && `${cannot.length === 1 ? `“${(cannot[0] ?? "").slice(0, 40)}”` : plural(cannot.length, "file")} cannot be opened here. Try a JPEG or PNG.`,
        over && `${plural(over, "photo")} left out: a day holds ${DAY_PHOTOS}, and a trip ${TRIP_PHOTOS}.`,
      ].filter(Boolean).join(" ");
      if (!count) { if (left) live.current.fail(new Error(left)); return; }
      tell(`Added ${plural(count, "photo")} to ${on.length === 1 ? dayTitle(on[0] as string) : plural(on.length, "day")}`, undoing(async () => {
        for (const [d, refs] of made) { const ids = refs.map((r) => r.id); await page(d, (p) => ({ ...p, photos: p.photos.filter((x) => !ids.includes(x.id)) })); await dropPictures(kv, trip, ids); }
      }), left || undefined);
    }),
    caption: (day, id, words) => attempt(live.current, async () => { await page(day, (p) => withCaption(p, id, words)); await load(); }),
    remove: (day, id) => attempt(live.current, async () => {
      const { before } = await takeOff(day, [id]), at = before.photos.findIndex((x) => x.id === id), was = before.photos[at];
      await load();
      if (was) tell("Removed the photo", undoing(async () => {
        await page(day, (p) => (p.photos.some((x) => x.id === id) ? p : { ...p, photos: [...p.photos.slice(0, at), was, ...p.photos.slice(at)] }));
        await changeBook(kv, trip, (b) => ({ ...b, cuts: (b.cuts ?? []).filter((c) => c.id !== id) }));
      }));
    }),
    cover: (id) => attempt(live.current, async () => {
      const { before } = await changeBook(kv, trip, (b) => ({ ...b, cover: id }));
      await load();
      tell("This photo is the cover now", undoing(() => changeBook(kv, trip, (now) => { if (now.cover !== id) return now; const { cover: _c, ...b } = now; return { ...b, ...(before.cover ? { cover: before.cover } : {}) }; })));
    }),
    whole: async (words) => {
      const put = (w: string | undefined, over?: { words?: string }) => changeBook(kv, trip, (now) => { if (over && now.words !== over.words) return now; const { words: _w, ...b } = now; return { ...b, ...(w ? { words: w } : {}) }; });
      const { before, after } = await put(clip(words.trim(), 2000) || undefined);
      await load();
      if ((before.words ?? "") !== words.trim()) tell("Saved what you say of the trip", undoing(() => put(before.words, after)));
    },
  };
}
