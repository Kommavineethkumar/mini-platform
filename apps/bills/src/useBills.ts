// The view's copy of the list. The worker keeps the records and does all the counting; this reads it again whenever it may have
// changed: another window or the Agent wrote, the pane came back into sight, or the day turned while it was open.
import { mini } from "@mini/sdk";
import { useCallback, useEffect, useRef, useState } from "preact/hooks";
import { guessCurrency } from "./currencies";
import { localDay } from "./days";
import type { Overview } from "./outlook";
import type { Actions } from "./worker";

export const bills = mini.typed<Actions>();
export const explain = (e: unknown): string => (e as { message?: string } | null)?.message || "That did not work. Try again.";

const DAY_CHECK_MS = 30_000;
/** One change can write several records: they are read once. */
const GATHER_MS = 60;

/** The currency to begin with, from the person's languages with their likely country ("ja" is "ja-Jpan-JP") and their time zone. */
function likelyCurrency(): string {
  const languages = (navigator.languages ?? [navigator.language]).map((l) => { try { return new Intl.Locale(l).maximize().toString(); } catch { return l; } });
  let zone: string | undefined;
  try { zone = Intl.DateTimeFormat().resolvedOptions().timeZone; } catch { /* the languages have to do */ }
  return guessCurrency(languages, zone);
}

interface State { list: Overview | null; /** Goes up with every read, for what is read beside the list. */ version: number; error: string }
const EMPTY: State = { list: null, version: 0, error: "" };

export function useBills(): State & { reload: () => Promise<void> } {
  const [state, setState] = useState<State>(EMPTY);
  const asked = useRef(0), day = useRef("");
  const reload = useCallback(async () => {
    const turn = ++asked.current;
    try {
      let list: Overview = await bills.call("bills.list.v1", {});
      const likely = list.currency.decided ? list.currency.code : likelyCurrency();
      if (likely !== list.currency.code) {
        await bills.call("bills.currency.set.v1", { currency: likely });
        list = await bills.call("bills.list.v1", {});
      }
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
        if (change.appId === mini.app.id && change.workspace === mini.context.workspace && (change.key === "book" || change.key?.startsWith("bill:"))) soon();
      }),
      mini.on("events.lagged", soon),
      mini.on("context", () => { asked.current++; setState(EMPTY); soon(); }),
      mini.on("visibility", (visible) => { if (visible) soon(); }),
      mini.activeInterval(() => { if (day.current && localDay(Date.now()) !== day.current) void reload(); }, DAY_CHECK_MS, { resume: "always" }),
    ];
    return () => { clearTimeout(timer); for (const off of offs) off(); };
  }, [reload]);
  return { ...state, reload };
}

/** Whether the pane has room for a bill beside the list. */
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
