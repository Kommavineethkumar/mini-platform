import { Button, Dialog, Field, Icon, IconButton, Select, TextArea, Toggle } from "@mini/kit";
import { useEffect, useMemo, useRef, useState } from "preact/hooks";
import { samePart, stillWritten, TOUR_LIMITS, type Tour, tourAboutOf, tourPart, type TourPart, type TourStep, tourSteps } from "../core/app/tour";
import { buildAppDoc } from "../core/preview";
import type { Draft } from "../core/types";
import { drawFrame } from "./repaint";
import "./TourEditor.css";

// The tour for new people (docs/design/builder-tour.md): its steps on one side and the app itself on the other, where the picked step
// shows as a new person gets it. Until the maker changes one, the steps are the ones the app works out for itself, and stay so.

export interface TourEditorProps {
  draft: Draft;
  theme: "light" | "dark";
  /** What the app holds in the preview, so there is something on its screens. */
  sample?: Record<string, string>;
  /** Undefined: the app works its tour out, as before anyone changed it. */
  onSave: (tour: Tour | undefined) => void;
  onClose: () => void;
}

const KIND: Record<TourPart["kind"], string> = { tab: "Screen", button: "Button", field: "Box", heading: "Title" };
const partName = (p: TourPart) => `${KIND[p.kind]}: ${p.words}`;
const FRAME = "allow-scripts allow-forms";
const newChannel = () => crypto.getRandomValues(new Uint32Array(4)).join("-");
const isRecord = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);

export function TourEditor({ draft, theme, sample, onSave, onClose }: TourEditorProps) {
  const html = draft.app?.html ?? "";
  const [on, setOn] = useState(!draft.tour?.off);
  /** The maker's own steps. Null: the app's, which `offered` holds once the app in the frame has said them. */
  const [own, setOwn] = useState<TourStep[] | null>(() => (draft.tour?.steps.length ? draft.tour.steps : null));
  const [offered, setOffered] = useState<TourStep[] | null>(null);
  const [changed, setChanged] = useState(false);
  const [at, setAt] = useState(0);
  const atNow = useRef(at);
  atNow.current = at;
  /** Every part seen so far, over all the screens the maker opened here. */
  const [parts, setParts] = useState<TourPart[]>([]);
  const [missing, setMissing] = useState(false);
  const [failed, setFailed] = useState(false);
  const steps = own ?? offered ?? [];
  const step = steps[at];

  const kv = useRef(sample).current;
  const channel = useMemo(newChannel, [html, theme]);
  const doc = useMemo(() => buildAppDoc(html, { theme, ...(kv ? { kv } : {}), tour: { ...tourAboutOf(draft, html), steps: [] } }, channel), [html, theme]);
  const frame = useRef<HTMLIFrameElement>(null);
  const [heard, setHeard] = useState(false);
  useEffect(() => {
    setHeard(false); setFailed(false);
    const late = setTimeout(() => setFailed(true), 8000);
    const hear = (e: MessageEvent) => {
      const env: unknown = e.data;
      if (!e.source || e.source !== frame.current?.contentWindow || !isRecord(env) || env.miniPreview !== 1 || env.channel !== channel || typeof env.payload !== "string" || env.payload.length > 100_000) return;
      let m: unknown;
      try { m = JSON.parse(env.payload); } catch { return; }
      if (!isRecord(m)) return;
      if (m.type === "tour-parts") {
        clearTimeout(late); setFailed(false); setHeard(true);
        const here = (Array.isArray(m.parts) ? m.parts : []).slice(0, 80).flatMap((p) => tourPart(p) ?? []);
        setParts((was) => [...was, ...here.filter((p) => !was.some((q) => samePart(p, q)))].slice(0, 200));
        // The first screen is where a new person starts: what it offers stands, whatever screen the maker opens after.
        setOffered((was) => was ?? tourSteps(m.suggest));
      } else if (m.type === "tour-at" && typeof m.at === "number") { setAt(m.at); setMissing(m.missing === true); }
    };
    window.addEventListener("message", hear);
    return () => { clearTimeout(late); window.removeEventListener("message", hear); };
  }, [channel]);

  /** Shows a step in the app, as a new person gets it. */
  const show = (k: number) => { setMissing(false); frame.current?.contentWindow?.postMessage({ mini_preview_cmd: 1, channel, type: "tour-show", steps: on ? steps : [], at: k }, "*"); };
  // Once typing has stood still for a moment, so the card in the app is not drawn again at every letter.
  const wrote = JSON.stringify(steps);
  const shown = useRef("");
  useEffect(() => {
    if (!heard) return;
    const now = `${on} ${wrote}`, first = !shown.current;
    const t = setTimeout(() => { shown.current = now; show(atNow.current); }, first ? 0 : 350);
    return () => clearTimeout(t);
  }, [heard, on, wrote]);
  const pick = (k: number) => { setAt(k); show(k); };

  const change = (next: TourStep[], to = at) => { setOwn(next); setChanged(true); setAt(Math.max(0, Math.min(to, next.length - 1))); };
  const set = (what: Partial<TourStep>) => change(steps.map((s, i) => { if (i !== at) return s; const n = { ...s, ...what }; if (!n.at) delete n.at; return n; }));
  const move = (by: 1 | -1) => {
    const next = [...steps], [s] = next.splice(at, 1);
    if (s) { next.splice(at + by, 0, s); change(next, at + by); }
  };
  const box = useRef<HTMLDivElement>(null);
  const toBox = useRef(false);
  useEffect(() => { if (toBox.current) { toBox.current = false; box.current?.querySelector("input")?.focus(); } });
  const add = () => { toBox.current = true; change([...steps, { title: "", text: "" }], steps.length); };

  const gone = (s: TourStep) => !!s.at && !stillWritten(html, s.at);
  const choices = step?.at && !parts.some((p) => samePart(p, step.at)) ? [step.at, ...parts] : parts;
  const chosen = step?.at ? choices.findIndex((p) => samePart(p, step.at)) : -1;
  const kept = tourSteps(steps);
  const save = () => {
    const mine = own && kept.length ? kept : [];
    onSave(!on ? { off: true, steps: mine } : mine.length ? { steps: mine } : undefined);
  };
  const name = draft.name || draft.app?.header.name || "your app";
  return (
    <Dialog class="bd-tour" title="Tour for new people" width={1080} onClose={onClose} still typed={[on, changed ? wrote : ""]} first=".mini-switch"
      sub={`Whoever opens ${name} for the first time gets these steps. They can skip them, and see them again any time.`}
      footer={(
        <>
          {own && offered && offered.length > 0 && on && <Button kind="ghost" onClick={() => { setOwn(null); setChanged(true); setAt(0); }}>Use the suggested steps</Button>}
          <span class="grow" />
          <Button onClick={onClose}>Cancel</Button>
          <Button kind="primary" onClick={save}>Save</Button>
        </>
      )}>
      <div class="bd-tour-page">
        <div class="bd-tour-side">
          <div class="bd-tour-on"><span>Show the tour</span><Toggle on={on} onChange={setOn} label="Show the tour" /></div>
          {!on ? <p class="muted">Nobody gets a tour of this app. Your steps are kept here.</p> : steps.length === 0 ? (
            <p class="muted" role="status">{failed ? "The app did not answer, so no steps could be suggested. You can write your own." : heard ? "There is nothing to suggest yet. Write a first step." : "Looking at the app…"}</p>
          ) : (
            <ol class="bd-tour-steps" aria-label="Steps">
              {steps.map((s, i) => (
                <li key={i}>
                  <button type="button" class="bd-tour-step" aria-current={i === at ? "step" : undefined} onClick={() => pick(i)}>
                    <span class="bd-tour-n num" aria-hidden="true">{i + 1}</span>
                    <span class="ell">{s.title || s.text || "New step"}</span>
                    {gone(s) && <span class="bd-tour-gone"><Icon name="warn" size={12} />Part gone</span>}
                  </button>
                </li>
              ))}
            </ol>
          )}
          {on && steps.length < TOUR_LIMITS.steps && (heard || failed || own) && <Button size="sm" kind="ghost" icon="plus" onClick={add}>Add a step</Button>}
          {on && step && (
            <div class="bd-tour-form" ref={box}>
              <div class="bd-tour-acts">
                <b>Step {at + 1}</b>
                <IconButton icon="up" size={14} label="Earlier" disabled={at === 0} onClick={() => move(-1)} />
                <IconButton icon="down" size={14} label="Later" disabled={at === steps.length - 1} onClick={() => move(1)} />
                <IconButton icon="trash" size={14} label="Remove this step" disabled={steps.length === 1} onClick={() => change(steps.filter((_, i) => i !== at))} />
              </div>
              <Field label="Title" value={step.title} onInput={(v) => set({ title: v.slice(0, TOUR_LIMITS.title) })} />
              <TextArea label="What it says" rows={3} maxLength={TOUR_LIMITS.text} value={step.text} onInput={(v) => set({ text: v.slice(0, TOUR_LIMITS.text) })} />
              <Select label="Points at" value={String(chosen)} onChange={(v) => set({ at: choices[Number(v)] })}
                options={[{ value: "-1", label: "Nothing, it stands in the middle" }, ...choices.map((p, i) => ({ value: String(i), label: partName(p) }))]}
                hint={gone(step) ? "The app no longer has this part, so people skip this step. Pick another part." : missing ? "This part is not on the screen here. People who don't see it skip this step." : "Open another screen of the app to point at something there."} />
            </div>
          )}
        </div>
        <div class="bd-tour-stage">
          <iframe ref={frame} title={`${name}, with the tour`} sandbox={FRAME} srcDoc={doc} referrerpolicy="no-referrer" onLoad={(e) => drawFrame(e.currentTarget)} />
        </div>
      </div>
    </Dialog>
  );
}
