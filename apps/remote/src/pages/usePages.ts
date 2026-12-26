// The person's pages as Remote holds them: read from the app's storage inside Mini, or from the computer on a paired phone, which page is
// on show, and the changes made to them with the one that can still be taken back.
import { useCallback, useEffect, useMemo, useRef, useState } from "preact/hooks";
import { displayedActionContext } from "../client";
import { actionProvided } from "../model";
import { REMOTE_APP_ID } from "../protocol";
import type { RemoteCtl } from "../ui/state";
import { PAGES_ACTION, emptyDoc, pageOnShow, readPages, tiedPage, type ButtonPage, type Change, type PagesDoc, type Picked } from "./model";
import { useRuns, type Runs } from "./runs";
import type { PagesStore } from "./store";

const HOME_KEY = "mini.remote.page";
const readHome = (): string | null => { try { return globalThis.localStorage?.getItem(HOME_KEY) ?? null; } catch { return null; } };
const writeHome = (id: string) => { try { globalThis.localStorage?.setItem(HOME_KEY, id); } catch { /* blocked */ } };

/** A phone asks again this often while the pages are on show: nothing tells it that one was changed on the computer. */
export const PHONE_REFRESH_MS = 20_000;
/** How long a delete can be taken back from its line. */
export const UNDO_MS = 12_000;

export interface Undo { said: string; back: Change; page?: string }

export interface Pages {
  doc: PagesDoc;
  /** The pages have been read once. */
  ready: boolean;
  canEdit: boolean;
  /** The page on show. */
  page: ButtonPage | null;
  /** The page of the app in front, which the bar shows. */
  tied: ButtonPage | null;
  pick(id: string): void;
  /** Resolves true once it is kept; says why not otherwise. */
  change(fn: Change, undo?: Undo): Promise<boolean>;
  undo: Undo | null;
  takeBack(): void;
  /** While the pages are being arranged, the app in front does not change which one is on show. */
  editing: boolean;
  setEditing(on: boolean): void;
  /** They are on screen: a phone keeps them fresh. */
  watch(on: boolean): void;
  runs: Runs;
}

export function usePages(ctl: RemoteCtl, store: PagesStore | undefined): Pages {
  const [doc, setDoc] = useState<PagesDoc>(emptyDoc);
  const [ready, setReady] = useState(false);
  const [picked, setPicked] = useState<Picked>(() => ({ home: readHome() }));
  const [undo, setUndo] = useState<Undo | null>(null);
  const [editing, setEditingNow] = useState(false);
  const [held, setHeld] = useState<string | null>(null);
  const [watching, watch] = useState(false);
  const runs = useRuns(ctl);
  const now = useRef(ctl);
  now.current = ctl;
  const canEdit = !!store;

  // Inside Mini. Another Remote on this computer (the bar beside a window) may have changed them while this one was out of sight.
  useEffect(() => {
    if (!store || !ctl.visible) return;
    let live = true;
    store.load().then((d) => { if (live) { setDoc(d); setReady(true); } }, () => { if (live) setReady(true); });
    return () => { live = false; };
  }, [store, ctl.visible]);

  // On a phone. One that may not run actions is refused, and then shows no pages: there would be nothing on them it could press.
  const phone = !store && ctl.via !== "mini";
  const can = phone && ctl.conn === "live" && ctl.loaded && ctl.visible && ctl.snapshot.apps.some((a) => a.id === REMOTE_APP_ID) && actionProvided(ctl.snapshot, PAGES_ACTION);
  const refused = useRef(false);
  const context = JSON.stringify(displayedActionContext(ctl.snapshot));
  useEffect(() => {
    if (!can) return;
    let live = true;
    refused.current = false;
    const read = async () => {
      if (refused.current) return;
      const c = now.current, r = await c.source.send({ op: "invoke_action", action: PAGES_ACTION, input: {} }, displayedActionContext(c.snapshot));
      if (!live) return;
      if (r.ok && r.status !== "pending") { setDoc(readPages(r.output)); setReady(true); }
      else if (r.error?.code === "forbidden" || r.error?.code === "not_found") { refused.current = true; setDoc(emptyDoc()); }
    };
    void read();
    const t = watching ? setInterval(() => void read(), PHONE_REFRESH_MS) : undefined;
    return () => { live = false; if (t) clearInterval(t); };
  }, [can, watching, context]);

  const appId = ctl.target.app?.id ?? null;
  const page = (editing && doc.pages.find((p) => p.id === held)) || pageOnShow(doc, appId, picked);
  const pageRef = useRef(page);
  pageRef.current = page;

  const pick = useCallback((id: string) => {
    setPicked({ home: id, now: { id, appId: now.current.target.app?.id ?? null } });
    setHeld(id);
    writeHome(id);
  }, []);
  const setEditing = useCallback((on: boolean) => { setHeld(on ? pageRef.current?.id ?? null : null); setEditingNow(on); }, []);

  useEffect(() => {
    if (!undo) return;
    const t = setTimeout(() => setUndo(null), UNDO_MS);
    return () => clearTimeout(t);
  }, [undo]);

  const change = useCallback(async (fn: Change, back?: Undo): Promise<boolean> => {
    if (!store) return false;
    try {
      // Shown at once and then as it was kept, so a dropped button does not jump back for a moment.
      setDoc((d) => { try { return fn(d); } catch { return d; } });
      setDoc(await store.change(fn));
      setUndo(back ?? null);
      return true;
    } catch (e) {
      now.current.say(e instanceof Error ? e.message : String(e), "err");
      await store.load().then(setDoc, () => {});
      return false;
    }
  }, [store]);
  const takeBack = useCallback(() => {
    if (!undo) return;
    const u = undo;
    setUndo(null);
    void change(u.back).then((ok) => { if (ok && u.page) pick(u.page); });
  }, [undo, change, pick]);

  const tied = tiedPage(doc, appId);
  return useMemo(() => ({ doc, ready, canEdit, page, tied, pick, change, undo, takeBack, editing, setEditing, watch, runs }),
    [doc, ready, canEdit, page, tied, pick, change, undo, takeBack, editing, setEditing, runs]);
}
