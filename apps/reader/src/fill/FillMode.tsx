// Filling in a PDF, from the press of "Fill in…" until it is stopped: reads the form, brings back what was kept, lays the boxes over
// the pages (through `onApi`) and saves the copy. Fetched the first time somebody fills something in.
import { useCallback, useEffect, useMemo, useRef, useState } from "preact/hooks";
import { mini } from "@mini/sdk";
import { Button, Spinner } from "@mini/kit";
import type { Rotation } from "../core";
import type { ReaderSession } from "../session";
import type { PageScrollerHandle } from "../view/PageScroller";
import type { PageBox } from "../view/layout";
import { copyHeld } from "../accessTaken";
import { copyName, saveCopy } from "../view/save";
import { CopySourceError } from "../session";
import { alongWords, fitWords, toScreen, widgetPlace, type PageMap } from "./layout";
import { canFill, filledName, isEmpty, labelOf, type Field, type Item } from "./model";
import { FillPage, focusBox, placeAt, type FillView } from "./FillPage";
import { FillPanel } from "./FillPanel";
import { SaveDialog, type Saved, type SaveFacts } from "./SaveDialog";
import { drawWords, measureOnScreen } from "./picture";
import { readForm, type FormRead } from "./readForm";
import { FillStore, type KeepAt, type Tool } from "./store";
import type { FillLayer } from "./useFill";
import "./fill.css";

export interface FillModeProps {
  session: ReaderSession;
  s: { generation: number; name: string; rotation: Rotation };
  keep: KeepAt | null;
  narrow: boolean;
  /** Not drawn meanwhile (a presentation), though nothing typed is lost. */
  quiet: boolean;
  pages: { current: PageScrollerHandle | null };
  label(page: number): string;
  observe(page: number): void;
  focusPage(): void;
  say(text: string): void;
  tell(text: string): void;
  onApi(api: FillLayer | null): void;
  onStop(why?: string): void;
}

interface Ready { store: FillStore; form: FormRead; signed: boolean }

export function FillMode(p: FillModeProps) {
  const [ready, setReady] = useState<Ready | null>(null), [refused, setRefused] = useState(""), [saving, setSaving] = useState(false);
  const last = useRef(p);
  last.current = p;
  const copy = useRef<{ bytes: Uint8Array; name: string } | null>(null);
  const { session, keep } = p, generation = p.s.generation;

  useEffect(() => {
    let live = true, made: FillStore | null = null;
    const here = () => live && session.state.generation === generation;
    void (async () => {
      const doc = session.doc;
      if (!doc) return;
      const form = await readForm(doc, here);
      if (!form || !here()) return;
      if ("why" in form) { setRefused(form.why); return; }
      const store = new FillStore(form.fields, doc.fingerprints[0] ?? "", keep);
      made = store;
      // The file is looked at as the saving will read it before anybody types, so one that cannot be written says so now.
      const [write, bytes] = await Promise.all([import("./write"), session.bytes()]);
      const [looked] = await Promise.all([write.lookInto(bytes), store.read().catch((e) => { console.warn("reader: what was typed before could not be read", e); store.unkept = true; })]);
      if (!here()) return;
      store.dress(looked, (n) => form.turns.get(n) ?? 0);
      setReady({ store, form, signed: looked.signed });
      const { filled, total } = store.progress();
      last.current.say(total ? `Fill in. ${filled} of ${total} filled.` : "Fill in. This PDF has no boxes to type in.");
    })().catch((e: unknown) => { if (here()) setRefused(whyOf(e, "Reader could not get this PDF ready to fill in.")); });
    return () => { live = false; void made?.flush(); };
  }, [generation]);

  const store = ready?.store ?? null;
  // What was typed is written when Mini goes to the background or is closed, not only a moment after the last key.
  useEffect(() => {
    if (!store) return;
    const flush = () => { if (document.hidden) void store.flush(); }, now = () => void store.flush();
    document.addEventListener("visibilitychange", flush);
    window.addEventListener("pagehide", now);
    const off = mini.on("lifecycle", ({ state }) => { if (state !== "active") now(); });
    return () => { document.removeEventListener("visibilitychange", flush); window.removeEventListener("pagehide", now); if (typeof off === "function") off(); };
  }, [store]);

  const stage = () => document.querySelector<HTMLElement>(".reader .stage");
  const view = useRef<FillView | null>(null);
  /** Scrolls to a place on a page that is not on screen, so what stands there is drawn and can take the keyboard. */
  const bring = useCallback(async (page: number, spot: (m: PageMap) => number) => {
    const at = view.current?.pages.get(page), el = stage();
    if (at && el) { const r = at.el.getBoundingClientRect(), s = el.getBoundingClientRect(); if (r.bottom > s.top && r.top < s.bottom) return; }
    const { session: from, s, pages, observe } = last.current, drawn = await from.doc?.getPage(page).catch(() => null);
    if (!drawn || from.state.generation !== generation) return;
    const m = drawn.getViewport({ scale: 1, rotation: (drawn.rotate + s.rotation) % 360 }) as unknown as PageMap;
    pages.current?.scrollToPage(page, { y: Math.max(0, Math.min(1, spot(m) / m.height - 0.12)) });
    observe(page);
  }, [generation]);
  const goWidget = useCallback((id: string) => {
    const w = store?.fieldOf(id)?.widgets.find((x) => x.id === id);
    if (!store || !w) return;
    const drawn = [...(view.current?.pages.get(w.page)?.el.querySelectorAll<HTMLElement>("[data-box]") ?? [])].find((e) => e.dataset.box === id);
    if (drawn) { focusBox(drawn); return; }
    store.want(id);
    void bring(w.page, (m) => widgetPlace(m, w).y);
  }, [store, bring]);
  const goField = useCallback((f: Field) => {
    if (!store) return;
    const v = store.value(f), w = f.widgets.find((x) => x.on !== undefined && x.on === v) ?? f.widgets[0];
    if (!w) return;
    if (canFill(f)) goWidget(w.id); else { store.visit(f.key); void bring(w.page, (m) => widgetPlace(m, w).y); }
  }, [store, goWidget, bring]);
  const goItem = (it: Item) => { store?.select(it.id); void bring(it.page, (m) => toScreen(m, it.x, it.y).y); };

  view.current = useMemo<FillView | null>(() => (store ? { store, goTo: goWidget, leave: () => last.current.focusPage(), say: (t) => last.current.say(t), pages: new Map() } : null), [store, goWidget]);
  useEffect(() => {
    const v = view.current;
    if (!v) return;
    last.current.onApi({
      over: (box: PageBox, rotation: Rotation, label: string) => { const { doc } = last.current.session; return doc && <FillPage key={`fill-${box.page}`} view={v} doc={doc} box={box} rotation={rotation} label={label} />; },
      escape: () => { if (v.store.tool) { v.store.arm(null); return true; } if (v.store.selected) { v.store.select(null); return true; } return false; },
      typed: () => v.store.holds(),
    });
    return () => last.current.onApi(null);
  }, [store]);

  const onTool = (tool: Tool, byKey: boolean) => {
    const v = view.current, el = stage();
    if (!v || !store) return;
    if (!byKey) { store.arm(store.tool === tool ? null : tool); return; }
    // From the keyboard it goes to the middle of what is on screen, and the arrow keys take it from there.
    const s = el?.getBoundingClientRect(), mid = s ? { x: s.left + s.width / 2, y: s.top + s.height / 2 } : { x: 0, y: 0 };
    const near = [...v.pages.entries()].map(([n, at]) => { const r = at.el.getBoundingClientRect(); return { n, at, r, far: Math.max(r.top - mid.y, mid.y - r.bottom, 0) }; }).sort((a, b) => a.far - b.far)[0];
    if (!near) return;
    placeAt(v, tool, near.n, near.at.map, Math.min(near.r.width * 0.9, Math.max(near.r.width * 0.1, mid.x - near.r.left)), Math.min(near.r.height * 0.95, Math.max(near.r.height * 0.05, mid.y - near.r.top)));
    store.arm(null);
  };

  const facts = (): SaveFacts => {
    const fields = store?.fields ?? [], real = fields.filter(canFill), value = (f: Field) => store?.value(f) ?? "";
    const words = [...real.filter((f) => f.kind === "text" || f.kind === "select").filter((f) => store?.changed(f)).map((f) => labelOf(f, String(value(f)))), ...(store?.items() ?? []).flatMap((i) => (i.kind === "words" ? [i.text] : []))];
    return {
      name: copyName(filledName(p.s.name)), boxes: real.length > 0, needed: store?.progress().needed ?? [], sign: fields.some((f) => f.kind === "sign"), signed: !!ready?.signed, adobe: !!ready?.form.adobe,
      tooLong: real.filter((f) => f.kind === "text" && !f.comb && !isEmpty(value(f)) && f.widgets.some((w) => !fitWords(String(value(f)), { ...alongWords(w.rect, w.turn), border: w.border, want: w.size, multi: f.multi }, measureOnScreen).fits)),
      drawn: words.some((t) => !BUILT_IN.test(t.normalize("NFC"))),
    };
  };
  const save = async (flatten: boolean): Promise<Saved> => {
    if (!store) return { ok: false, why: "" };
    try {
      void store.flush();
      const [{ writeFilled }, bytes] = await Promise.all([import("./write"), session.bytes()]);
      const out = await writeFilled({ bytes, fields: store.fields, value: store.value, changed: store.changed, items: store.items(), flatten, draw: drawWords });
      if (session.state.generation !== generation) return { ok: false, why: "" };
      const name = facts().name;
      if (!saveCopy(out, name)) return { ok: false, why: "Mini could not save the file. Try again." };
      copy.current = { bytes: out, name };
      return { ok: true };
    } catch (e) { return { ok: false, why: whyOf(e, "The copy could not be written. What you typed is still here.") }; }
  };
  const clear = () => { void store?.clear().then(() => last.current.say("What you typed is cleared"), () => last.current.tell("What you typed could not be cleared. Try again.")); };

  if (p.quiet) return null;
  if (!ready || !store) {
    return (
      <aside class="side labs fill-panel" data-folded={p.narrow ? "" : undefined} aria-label="Fill in this PDF" data-mini-region="fill" data-mini-region-label="Fill in panel"
        onKeyDown={(e) => { if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); p.onStop(); } }}>
        <div class="side-head fill-head"><h2 class="labs-title">Fill in</h2></div>
        <div class="fill-wait">
          {refused ? <><p role="alert">{refused}</p><Button size="sm" onClick={() => p.onStop()}>Close</Button></> : <p class="labs-wait" role="status"><Spinner size={14} />Getting the PDF ready…</p>}
        </div>
      </aside>
    );
  }
  return (
    <>
      <FillPanel store={store} narrow={p.narrow} pageLabel={p.label} onField={goField} onItem={goItem} onTool={onTool} onSave={() => { store.select(null); store.arm(null); setSaving(true); }} onClear={clear} onClose={() => p.onStop()} />
      {saving && <SaveDialog facts={facts()} save={save} onClose={() => setSaving(false)} onField={(f) => { setSaving(false); setTimeout(() => goField(f), 0); }}
        onClear={() => { setSaving(false); clear(); }}
        onOpenCopy={() => { const c = copy.current; setSaving(false); if (c) void store.flush().then(() => session.openFile(new File([c.bytes as Uint8Array<ArrayBuffer>], c.name, { type: "application/pdf" }))); }} />}
    </>
  );
}
/** What the PDF's built-in letters can show (Windows' Western set). */
const BUILT_IN = /^[\n\u0020-\u007e\u00a0-\u00ff\u0152\u0153\u0160\u0161\u0178\u017d\u017e\u0192\u02c6\u02dc\u2013\u2014\u2018-\u201a\u201c-\u201e\u2020-\u2022\u2026\u2030\u2039\u203a\u20ac\u2122]*$/;
/** Words for the person when there are some, else `other`. */
const whyOf = (e: unknown, other: string): string => {
  const err = e as Error | null;
  if (e instanceof CopySourceError || err?.name === "FillError" || err?.message === copyHeld()) return err?.message ?? other;
  console.warn("reader: filling in failed", e);
  return other;
};
