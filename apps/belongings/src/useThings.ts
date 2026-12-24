// The view's copy of the list, and the pictures it shows. The worker keeps the records and does all the counting; this reads them
// again whenever they may have changed: another window or the Agent wrote, the pane came back into sight, or the day turned.
import { mini } from "@mini/sdk";
import { useCallback, useEffect, useRef, useState } from "preact/hooks";
import { belongings, explain } from "./api";
import { guessCurrency } from "@mini/types/currencies";
import { localDay } from "./days";
import { COVER, photoKey, type Cover, type Photo } from "./photos";
import { readThing } from "./thing";
import type { ThingList } from "./worker";

const DAY_CHECK_MS = 30_000;
/** One change can write several records: they are read once. */
const GATHER_MS = 60;
/** Keys in one read: the host takes up to 500. */
const READ_KEYS = 200;

export interface Loaded { list: ThingList | null; /** Goes up with every read, for what is read beside the list. */ version: number; error: string; reload: () => Promise<void> }

/** The browser knows the person's country better than the worker does, so its guess stands until they choose. */
const myCurrency = (l: ThingList): string => {
  if (l.decided) return l.currency;
  try { return guessCurrency(navigator.languages, new Intl.DateTimeFormat().resolvedOptions().timeZone); } catch { return l.currency; }
};

export function useThings(): Loaded {
  const [state, setState] = useState<{ list: ThingList | null; version: number; error: string }>({ list: null, version: 0, error: "" });
  const asked = useRef(0), day = useRef("");
  const reload = useCallback(async () => {
    const turn = ++asked.current;
    try {
      let list = await belongings.call("belongings.list.v1", {});
      const currency = myCurrency(list);
      // Kept once, so prices the Agent or the launcher adds are read in the same currency.
      if (!list.decided) { await belongings.call("belongings.currency.set.v1", { currency }); list = { ...list, currency, decided: true }; }
      if (turn !== asked.current) return; // a later read is on its way
      day.current = list.today;
      setState((s) => ({ list, version: s.version + 1, error: "" }));
    } catch (e) {
      if (turn === asked.current) setState((s) => ({ ...s, error: explain(e) }));
    }
  }, []);
  useEffect(() => {
    void reload();
    let timer: ReturnType<typeof setTimeout> | undefined;
    const soon = () => { clearTimeout(timer); timer = setTimeout(() => void reload(), GATHER_MS); };
    const offs = [
      mini.on("storage.changed", (e) => {
        const change = e as { appId?: string; workspace?: string; key?: string };
        if (change.appId === mini.app.id && change.workspace === mini.context.workspace && /^(thing:|money$|bin:|cut:)/.test(change.key ?? "")) soon();
      }),
      mini.on("events.lagged", soon),
      mini.on("context", () => { asked.current++; setState({ list: null, version: 0, error: "" }); soon(); }),
      mini.on("visibility", (visible) => { if (visible) soon(); }),
      mini.activeInterval(() => { if (day.current && localDay(Date.now()) !== day.current) void reload(); }, DAY_CHECK_MS, { resume: "always" }),
    ];
    return () => { clearTimeout(timer); for (const off of offs) off(); };
  }, [reload]);
  return { ...state, reload };
}

type Asked = { key: string; answer: (value: unknown) => void; fail: (e: unknown) => void };
let asked: Asked[] = [];
/**
 * Reads a value of this app's own storage as it is now. What is asked for in one moment is read in one call. `mini.kv` is passed by on
 * purpose: it remembers answers for two seconds, which is from before the last change, and would hold on to every photo looked at.
 */
function read<T>(key: string): Promise<T | undefined> {
  return new Promise<unknown>((answer, fail) => {
    asked.push({ key, answer, fail });
    if (asked.length > 1) return;
    queueMicrotask(() => {
      const all = asked;
      asked = [];
      for (let i = 0; i < all.length; i += READ_KEYS) {
        const some = all.slice(i, i + READ_KEYS);
        mini.cap<{ values: Record<string, unknown> }>("storage.kv", "getMany", { keys: some.map((a) => a.key) })
          .then(({ values }) => { for (const a of some) a.answer(values[a.key]); }, (e) => { for (const a of some) a.fail(e); });
      }
    });
  }) as Promise<T | undefined>;
}

/** The small picture of one thing. */
export function useCover(id: string, photos: number, version: number): string {
  const [url, setUrl] = useState("");
  useEffect(() => {
    if (!photos) { setUrl(""); return; }
    let live = true;
    read<Cover>(COVER + id).then((c) => { if (live) setUrl(c?.url ?? ""); }, () => { /* the letter stays */ });
    return () => { live = false; };
  }, [id, photos, version]);
  return photos ? url : "";
}

export interface Shown { id: string; url: string }
/** The photos of one thing, read from this app's own storage only while its page is open. `photos` is null until then; `lost`: some could not be read. */
export function usePhotos(thing: string, count: number, version: number): { photos: Shown[] | null; lost: boolean } {
  const [state, setState] = useState<{ photos: Shown[] | null; lost: boolean }>({ photos: count ? null : [], lost: false });
  useEffect(() => {
    if (!count) { setState({ photos: [], lost: false }); return; }
    let live = true;
    void (async () => {
      try {
        const ids = readThing(await read(`thing:${thing}`))?.photos ?? [];
        const all = await Promise.all(ids.map((id) => read<Photo>(photoKey(thing, id))));
        const photos = ids.flatMap((id, i) => { const url = all[i]?.url; return url ? [{ id, url }] : []; });
        if (live) setState({ photos, lost: photos.length < ids.length });
      } catch { if (live) setState((s) => ({ photos: s.photos ?? [], lost: true })); }
    })();
    return () => { live = false; };
  }, [thing, count, version]);
  return state;
}

/** Whether the pane has room for a thing beside the list. */
export function useWide(): boolean {
  const query = "(min-width: 860px)";
  const [wide, setWide] = useState(() => matchMedia(query).matches);
  useEffect(() => {
    const m = matchMedia(query), on = () => setWide(m.matches);
    m.addEventListener("change", on);
    return () => m.removeEventListener("change", on);
  }, []);
  return wide;
}
