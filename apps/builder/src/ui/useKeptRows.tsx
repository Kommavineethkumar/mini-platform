// The rows of the spreadsheet an app was made from, while Builder is open (core/keptRows.ts): the ones of the app on screen, for its
// preview, and their way into the app once the person has added it to Mini. docs/design/builder-from-sheet.md
import { ToastStack, type StackToast } from "@mini/kit";
import type { ComponentChildren } from "preact";
import { useCallback, useEffect, useMemo, useRef, useState } from "preact/hooks";
import type { HeldRows, RowsKv } from "../core/keptRows";
import { ROWS_KEY } from "../core/persist";
import { uniqueId } from "../core/visual";
import type { Draft } from "../core/types";
import type { InstalledApp } from "./PublishMenu";

export interface RowsHost {
  kv: RowsKv;
  /** Calls an action of another app. */
  call: (action: string, input: unknown) => Promise<unknown>;
}

const mod = () => import("../core/keptRows");
/** An app that was added a moment ago may not answer yet. */
const TRIES_MS = [0, 800, 2500];
/** A screen as big as a stamp shows no more than its first rows. */
const PICTURED = 60;
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

export function useKeptRows(host: { rows?: RowsHost; installed?: () => Promise<InstalledApp[]>; onShown?: (f: () => void) => () => void; load: (project: string) => Promise<Draft> }, draft: Draft) {
  const project = draft.projectId;
  const [held, setHeld] = useState<{ project: string; rows: HeldRows } | null>(null);
  const [preview, setPreview] = useState<typeof import("../core/keptRows").previewRows | null>(null);
  const [toast, setToast] = useState<StackToast | null>(null);
  const rowsHost = host.rows;
  const now = useRef({ host, project });
  now.current = { host, project };
  /** Projects whose rows are on their way, and the ones that were deleted meanwhile. */
  const going = useRef(new Set<string>());
  const gone = useRef(new Set<string>());

  useEffect(() => {
    if (!rowsHost || !project || held?.project === project) return;
    let live = true;
    void rowsHost.kv.get(ROWS_KEY + project).then(async (kept) => {
      if (!kept) return;
      const m = await mod();
      const rows = await new m.RowsStore(rowsHost.kv).read(project);
      if (live && rows) { setPreview(() => m.previewRows); setHeld({ project, rows }); }
    }).catch(() => { /* the app is shown without them */ });
    return () => { live = false; };
  }, [rowsHost, project]);

  /** Brings the rows of `d` into the installed app, when it is there and has not had them. */
  const bring = useCallback(async (d: Draft) => {
    const id = d.projectId;
    const { rows: at } = now.current.host;
    if (!at || !id || !d.app || going.current.has(id)) return;
    going.current.add(id);
    const name = d.name.trim() || d.app.header.name;
    try {
      const m = await mod();
      const store = new m.RowsStore(at.kv);
      const rows = await store.read(id);
      if (!rows) return;
      const say = (t: Omit<StackToast, "id">) => setToast({ id: `rows-${id}`, ...t });
      say({ icon: "columns", text: `Bringing your ${rows.kept.count.toLocaleString()} ${rows.kept.records ? "records" : "rows"} into ${name}`, dismissible: false });
      let brought: Awaited<ReturnType<typeof m.bringRows>> | undefined;
      let wrong: unknown;
      for (const ms of TRIES_MS) {
        await wait(ms);
        try { brought = await m.bringRows(d, rows, at.call, undefined, () => gone.current.has(id)); break; } catch (e) { wrong = e; if (e instanceof m.RowsStop) break; }
      }
      if (gone.current.has(id)) { setToast(null); return; }
      if (!brought) {
        say({ kind: "warn", icon: "warn", text: `Your ${rows.kept.records ? "records" : "rows"} are not all in ${name} yet`, sub: `${wrong instanceof Error ? wrong.message : String(wrong)} They are still kept here.`, actions: [{ label: "Try again", run: () => { void bring(d); } }] });
        return;
      }
      await store.drop(id);
      const { text, sub } = m.broughtWords(brought, rows.kept, name);
      say({ kind: brought.left.length ? "warn" : "ok", icon: brought.left.length ? "info" : "check", text, ...(sub ? { sub } : { duration: 8000 }) });
    } catch { /* storage is away: looked at again the next time Builder shows */ } finally { going.current.delete(id); }
  }, []);

  /** Looks for apps that were added while Builder was closed, or whose rows broke off. */
  useEffect(() => {
    if (!rowsHost || !host.installed) return;
    let live = true;
    const look = async () => {
      try {
        const waiting = ((await rowsHost.kv.list?.(ROWS_KEY)) ?? []).map((k) => k.slice(ROWS_KEY.length)).filter((k) => k && !k.includes(":"));
        if (!waiting.length || !live) return;
        const apps = (await now.current.host.installed?.()) ?? [];
        for (const id of waiting) {
          const d = await now.current.host.load(id).catch(() => null);
          if (live && d && apps.some((a) => a.id === d.id)) await bring(d);
        }
      } catch { /* the next look */ }
    };
    void look();
    const stop = host.onShown?.(() => void look());
    return () => { live = false; stop?.(); };
  }, [rowsHost]);

  const html = draft.app?.html;
  const rows = held && held.project === project ? held.rows : null;
  const sample = useMemo(() => (rows && html && preview ? preview(html, rows) as Record<string, string> : undefined), [rows, html, preview]);
  const few = useMemo(() => (rows && html && preview && sample ? preview(html, rows, PICTURED) as Record<string, string> : undefined), [sample]);
  return {
    /** Some of them, for the small pictures of its screens. */
    few,
    /** They came along with a copy of an app, and are no rows of a spreadsheet. */
    records: rows?.kept.records === true,
    /** The records of the app on screen, for its preview. Absent: it was not made from a spreadsheet, or they are in the app. */
    sample: sample && Object.keys(sample).length > 0 ? sample : undefined,
    /** Keeps the rows of an app that was just made. */
    keep: async (id: string, next: HeldRows): Promise<void> => {
      if (rowsHost) await new (await mod()).RowsStore(rowsHost.kv).keep(id, next);
      const m = await mod();
      setPreview(() => m.previewRows);
      setHeld({ project: id, rows: next });
    },
    bring,
    /** The app is deleted: its rows go with it. What it had, so that Undo can put them back. */
    drop: async (id: string): Promise<HeldRows | null> => {
      if (!rowsHost) return null;
      gone.current.add(id);
      const store = new (await mod()).RowsStore(rowsHost.kv);
      const had = await store.read(id).catch(() => null);
      await store.drop(id).catch(() => {});
      return had;
    },
    /** A duplicate has the rows too, under a name of their own, so that both apps can take them. Records keep theirs: their links are made of it,
     *  and each app keeps for itself what it took in. */
    copy: async (from: string, to: string): Promise<void> => {
      if (!rowsHost) return;
      const store = new (await mod()).RowsStore(rowsHost.kv);
      const had = await store.read(from);
      if (had) await store.keep(to, { ...had, kept: { ...had.kept, ...(had.kept.records ? {} : { once: `sheet-${uniqueId()}` }) } });
    },
    putBack: async (id: string, had: HeldRows): Promise<void> => {
      gone.current.delete(id);
      if (rowsHost) await new (await mod()).RowsStore(rowsHost.kv).keep(id, had);
    },
    view: (toast ? <ToastStack label="Your rows" center items={[toast]} onDismiss={() => setToast(null)} pauseOnHover /> : null) as ComponentChildren,
  };
}
