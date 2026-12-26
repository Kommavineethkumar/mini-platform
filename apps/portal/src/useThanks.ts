// Thanks the reader may see, page by page: read when they are looked at, and again when one comes, goes or changes.
import { useCallback, useEffect, useRef, useState } from "preact/hooks";
import { mini, toPortalError } from "./host";
import type { Thanked } from "./thanks";
import * as api from "./thanksApi";
import { bare } from "./util";

export interface ThanksList {
  /** Nothing before the first answer; `null` on a portal without them. */
  page?: api.ThanksPage | null;
  error: string; busy: boolean;
  reload: () => Promise<void>; more: () => Promise<void>;
  /** The row as it is now, or gone. */
  set: (id: string, now: Thanked | null) => void;
}

const FIRST = 20, MOST = 50;
export function useThanks(account: string, org: string, filter: api.ThanksFilter, on = true, first = FIRST): ThanksList {
  const [page, setPage] = useState<api.ThanksPage | null | undefined>(), [error, setError] = useState(""), [busy, setBusy] = useState(false);
  const held = useRef(page), turn = useRef(0), key = JSON.stringify([account, org, filter.user, filter.workspace]);
  const put = (next: typeof page) => { held.current = next; setPage(next); };
  const read = useCallback(async (before?: string) => {
    const mine = ++turn.current, had = held.current?.rows ?? [];
    setBusy(true); setError("");
    try {
      const got = await api.thanks(account, org, { ...filter, ...(before ? { before } : {}), limit: before ? FIRST : Math.min(MOST, Math.max(first, had.length)) });
      if (mine !== turn.current) return;
      // Reading the newest again leaves what was paged in below them.
      const older = before || !got?.more ? [] : had.filter((t) => !got.rows.some((x) => x.id === t.id) && t.at <= (got.rows.at(-1)?.at ?? 0));
      put(got && (before ? { ...got, rows: [...had, ...got.rows.filter((t) => !had.some((x) => x.id === t.id))] } : { ...got, rows: [...got.rows, ...older], more: older.length ? held.current?.more ?? got.more : got.more }));
    } catch (e) { if (mine === turn.current) setError(toPortalError(e).message); }
    finally { if (mine === turn.current) setBusy(false); }
  }, [key]);
  useEffect(() => {
    put(undefined); setError("");
    if (!on) return;
    void read();
    let soon: ReturnType<typeof setTimeout> | undefined;
    const again = () => { soon ??= setTimeout(() => { soon = undefined; void read(); }, 300); };
    const offs: ((() => void) | undefined)[] = [];
    try {
      offs.push(mini.on?.("portal.event", (e) => { if (e?.action === "thanks.changed" && e.account === account && bare(String(e.orgId ?? "")) === org) again(); }));
      offs.push(mini.on?.("portal.resync", (e) => { if (!e?.account || e.account === account) again(); }));
    } catch { /* no host events: it is read again when it is opened again */ }
    return () => { turn.current++; clearTimeout(soon); for (const off of offs) off?.(); };
  }, [read, on]);
  return { ...(page !== undefined ? { page } : {}), error, busy, reload: () => read(), more: async () => { const last = held.current?.rows.at(-1); if (last) await read(last.id); },
    set: (id, now) => { const p = held.current; if (p) put({ ...p, rows: now ? p.rows.map((t) => (t.id === id ? now : t)) : p.rows.filter((t) => t.id !== id) }); } };
}
