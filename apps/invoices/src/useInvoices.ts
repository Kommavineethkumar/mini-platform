// The view's copy of the list and the person's details. The worker keeps the records and does all the counting; this reads them
// again whenever they may have changed: another window or the Agent wrote, the pane came back into sight, or the day turned.
import { mini } from "@mini/sdk";
import { useCallback, useEffect, useRef, useState } from "preact/hooks";
import { guessCurrency } from "@mini/types/currencies";
import { dayOf } from "./days";
import { api, messageOf } from "./shared";
import type { ListOut, SetupOut } from "./worker";

const DAY_CHECK_MS = 30_000;
/** One change writes several records: they are read once. */
const GATHER_MS = 80;
/** Rows read at first, and with each "Show more". */
export const STEP = 100;

/** The currency to begin with, from the person's languages with their likely country ("ja" is "ja-Jpan-JP") and their time zone. */
function likelyCurrency(): string {
  const languages = (navigator.languages ?? [navigator.language]).map((l) => { try { return new Intl.Locale(l).maximize().toString(); } catch { return l; } });
  let zone: string | undefined;
  try { zone = Intl.DateTimeFormat().resolvedOptions().timeZone; } catch { /* the languages have to do */ }
  return guessCurrency(languages, zone);
}

export interface Shown { list: ListOut; setup: SetupOut; /** Goes up with every read, for what is read beside the list. */ version: number }

export function useInvoices(query: string, limit: number): { shown: Shown | null; error: string; reload: () => Promise<void> } {
  const [shown, setShown] = useState<Shown | null>(null), [error, setError] = useState("");
  const asked = useRef(0), day = useRef(""), want = useRef({ query, limit });
  want.current = { query, limit };
  const reload = useCallback(async () => {
    const turn = ++asked.current;
    try {
      let setup = await api.call("invoices.setup.v1", {});
      const likely = setup.currency.decided ? setup.currency.code : likelyCurrency();
      if (!setup.currency.decided) setup = (await api.call("invoices.setup.save.v1", { currency: likely })).setup;
      const list = await api.call("invoices.list.v1", { query: want.current.query, limit: want.current.limit });
      if (turn !== asked.current) return; // a later read is on its way
      day.current = list.today;
      setShown((s) => ({ list, setup, version: (s?.version ?? 0) + 1 }));
      setError("");
    } catch (e) { if (turn === asked.current) setError(messageOf(e)); }
  }, []);
  useEffect(() => { void reload(); }, [query, limit, reload]);
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const soon = (): void => { clearTimeout(timer); timer = setTimeout(() => void reload(), GATHER_MS); };
    const offs = [
      mini.on("storage.changed", (e) => { const c = e as { appId?: string; workspace?: string }; if (c.appId === mini.app.id && c.workspace === mini.context.workspace) soon(); }),
      mini.on("events.lagged", soon), mini.on("visibility", (visible) => { if (visible) soon(); }),
      mini.on("context", () => { asked.current++; setShown(null); soon(); }),
      mini.activeInterval(() => { if (day.current && dayOf(new Date()) !== day.current) void reload(); }, DAY_CHECK_MS, { resume: "always" }),
    ];
    return () => { clearTimeout(timer); for (const off of offs) off(); };
  }, [reload]);
  return { shown, error, reload };
}
