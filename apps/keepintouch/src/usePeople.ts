// The view's copy of the home screen. The worker keeps the records and does all the counting; this reads it again whenever it may
// have changed: another window or the Agent wrote, the pane came back into sight, or the day turned while it was open.
import { mini } from "@mini/sdk";
import { useCallback, useEffect, useRef, useState } from "preact/hooks";
import { localDay } from "./days";
import type { Actions, Home } from "./worker";

export const keep = mini.typed<Actions>();
export const explain = (e: unknown): string => (e as { message?: string } | null)?.message || "That did not work. Try again.";

const DAY_CHECK_MS = 30_000;
/** One change can write several records: they are read once. */
const GATHER_MS = 60;

interface State { home: Home | null; /** Goes up with every read, for what is read beside the list. */ version: number; error: string }

export function usePeople(): State & { reload: () => Promise<void> } {
  const [state, setState] = useState<State>({ home: null, version: 0, error: "" });
  const asked = useRef(0), day = useRef("");
  const reload = useCallback(async () => {
    const turn = ++asked.current;
    try {
      const home = await keep.call("keepintouch.home.v1", {});
      if (turn !== asked.current) return; // a later read is on its way
      day.current = home.today;
      setState((s) => ({ home, version: s.version + 1, error: "" }));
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
        const change = e as { appId?: string; workspace?: string };
        if (change.appId === mini.app.id && change.workspace === mini.context.workspace) soon();
      }),
      mini.on("events.lagged", soon),
      mini.on("context", () => { asked.current++; setState({ home: null, version: 0, error: "" }); soon(); }),
      mini.on("visibility", (visible) => { if (visible) soon(); }),
      mini.activeInterval(() => { if (day.current && localDay(Date.now()) !== day.current) void reload(); }, DAY_CHECK_MS, { resume: "always" }),
    ];
    return () => { clearTimeout(timer); for (const off of offs) off(); };
  }, [reload]);
  return { ...state, reload };
}

/** Whether the pane has room for a person beside the list. */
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

/** Those whose notes or gift ideas hold these words, by the worker, a moment after the person stops typing. */
export function useInside(query: string, version: number): ReadonlyMap<string, string> {
  const [found, setFound] = useState<ReadonlyMap<string, string>>(new Map());
  useEffect(() => {
    if (query.trim().length < 2) { setFound(new Map()); return; }
    let live = true;
    const timer = setTimeout(() => {
      keep.call("keepintouch.people.search.v1", { query, limit: 200 }).then((r) => { if (live) setFound(new Map(r.people.flatMap((p) => (p.found ? [[p.id, p.found] as const] : [])))); }, () => {});
    }, 180);
    return () => { live = false; clearTimeout(timer); };
  }, [query, version]);
  return found;
}

const EXPORTS = { vcf: "text/vcard;charset=utf-8", csv: "text/csv;charset=utf-8" } as const;
/** Hands the person a file to save. */
export function saveFile(kind: keyof typeof EXPORTS, day: string, text: string): string {
  const name = `keep-in-touch-${day}.${kind}`, url = URL.createObjectURL(new Blob([text], { type: EXPORTS[kind] })), a = document.createElement("a");
  a.href = url; a.download = name; a.style.display = "none";
  document.body.append(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
  return name;
}
