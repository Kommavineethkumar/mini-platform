// The app on the teammate's screen (TeamAppView.tsx): in the same sealed frame as every preview, with a part to press for a comment,
// and what is different from another version of it, walked through in the app itself (core/whereChanged.ts).
import { Button, IconButton, peerHue, peerShape } from "@mini/kit";
import { useCallback, useEffect, useMemo, useRef, useState } from "preact/hooks";
import { DEFAULT_BLUEPRINT, draftOf } from "../core/blueprints";
import { pinLabel, readPointed } from "../core/point";
import { tablesOf } from "../core/app/records";
import { readSpot, type Spot } from "../core/teamSpots";
import { serveTry } from "../core/teamTry";
import type { TeamApp, TeamPage, TeamPart } from "../core/teamApps";
import type { Draft } from "../core/types";
import { type Mark, readMarks, readToured, whereWords } from "../core/whereChanged";
import { type Together, TogetherButtons, togetherLine } from "./TeamTogether";
import { usePreview } from "./usePreview";

/** What a teammate's page may do in its frame: what every preview may, but for saving files to this computer. */
const TEAM_SANDBOX = "allow-scripts allow-forms allow-modals";
/** How long the other version may take to draw itself before the screen says that it didn't. */
const COMPARE_WAIT_MS = 8000;

/** A page on screen, and the card as it was when the page was read. */
export interface Open { app: TeamApp; page: TeamPage }

const drawn = (open: Open, id: string): Draft => ({
  ...draftOf(DEFAULT_BLUEPRINT), id, name: open.app.name,
  app: { html: open.page.html, header: open.page.header, turns: [], head: -1, snapshots: {} },
});

export interface TeamPreviewProps {
  open: Open;
  theme: "light" | "dark";
  pointing: boolean;
  part: TeamPart | null;
  glow?: { path: string; key: number };
  /** Other words to show in the place of a part's own. */
  words?: { path: string; was: string; to: string };
  /** The version to compare this one with, and what it is called in "compared with …". */
  compare?: { open: Open; name: string };
  /** The parts that people commented on, and a press on the mark of one. */
  spots?: readonly Spot[];
  onSpot?: (s: Spot) => void;
  /** Those who try it together: what they add, in an app that keeps records, and which part each has selected. */
  together?: Together;
  onPointed: (p: TeamPart) => void;
  onPointOff: () => void;
}

export function TeamPreview({ open, theme, pointing, part, glow, words, compare, spots = [], onSpot, together, onPointed, onPointOff }: TeamPreviewProps) {
  const draft = useMemo(() => drawn(open, "team.preview"), [open]);
  const [step, setStep] = useState<"drawing" | "late" | null>(null);
  const [found, setFound] = useState<string>();
  const name = useRef(compare?.name);
  // Only what the page says it keeps is shared, and only while this person tries it together.
  const tables = useMemo(() => tablesOf(open.page.html), [open]), here = together?.live, live = tables.length ? here : undefined;
  const serving = useRef<ReturnType<typeof serveTry>>(), [refused, setRefused] = useState<string>();
  const p = usePreview(draft, theme, true, true, 0, undefined, {
    point: true, where: true, spots: true, ...(live ? { together: live.me } : {}),
    onEvent: (e) => {
      if (typeof e.type === "string" && e.type.startsWith("try-")) { serving.current?.hear(e); return; }
      const spot = readSpot(e, spots);
      if (spot) { onSpot?.(spot); return; }
      if (e.type === "point-off") { onPointOff(); return; }
      const toured = e.type === "toured" ? readToured(e) : null, got = e.type === "pointed" ? readPointed(e) : null;
      if (toured) setFound(whereWords(toured, `compared with ${name.current}`) ?? `Nothing that shows is different from ${name.current}.`);
      if (got) onPointed({ label: pinLabel(got), path: got.path, ...(got.words ? { words: got.words } : {}) });
    },
  });
  const { command } = p;
  useEffect(() => {
    setRefused(undefined);
    if (!live) return;
    const s = serveTry(live, tables, command, setRefused);
    serving.current = s;
    return () => { s.stop(); serving.current = undefined; };
  }, [live, tables, command]);
  // The part that this person selects is there for those who try it with them, and theirs is here.
  const version = open.app.version, points = here?.points(version) ?? [], pointed = JSON.stringify(points);
  useEffect(() => { here?.point(part ?? undefined, version); }, [here, part?.path, version]);
  useEffect(() => () => here?.point(undefined, version), [here, version]);
  const people = useCallback(() => {
    const css = getComputedStyle(document.documentElement), colour = (name: string, or: string) => css.getPropertyValue(name).trim() || or;
    command("people", { people: points.map((p) => ({ path: p.path, name: `${peerShape(p.hue)} ${p.by}`, colour: colour(`--peer-${peerHue(p.hue)}`, "currentColor"), on: colour("--on-peer", "Canvas") })) });
  }, [command, pointed, theme]);
  useEffect(people, [people]);
  const light = (path: string) => { command("reach", { path }); command("glow", { paths: [path] }); };
  // The frame forgets everything on a reload, so where the pointer stands is said again on every load.
  const [marked, setMarked] = useState(true), marks = marked ? spots.map((s) => s.path) : [];
  const sync = useCallback(() => { command("spots", { paths: marks }); command("point", { on: pointing }); command("pins", { paths: part ? [part.path] : [], plain: true }); }, [command, pointing, part?.path, marks.join("\n")]);
  useEffect(sync, [sync]);
  const say = useCallback(() => { command("reword", { ...words }); }, [command, words?.path, words?.was, words?.to]);
  useEffect(say, [say]);
  useEffect(() => { if (glow) light(glow.path); }, [glow?.key]);
  // The other version is drawn once, unseen, when someone asks; after that its parts are known.
  const parts = useRef<{ of: string; marks: Mark[] }>();
  const of = compare && `${compare.open.app.key} ${compare.open.app.version}`;
  // The app notes its colours when it starts, so the other one is drawn in the same ones, also after the person changed the theme.
  const colours = useRef(theme);
  useEffect(() => { setStep(null); setFound(undefined); }, [of]);
  useEffect(() => {
    if (step !== "drawing") return;
    const t = setTimeout(() => setStep("late"), COMPARE_WAIT_MS);
    return () => clearTimeout(t);
  }, [step]);
  const walk = (before: Mark[]) => { name.current = compare?.name; setStep(null); command("tour", { before }); };
  const show = () => {
    onPointOff();
    setFound(undefined);
    if (parts.current && parts.current.of === `${of} ${colours.current}`) walk(parts.current.marks); else setStep("drawing");
  };
  const line = pointing ? "Press a part of the app to comment on it. Esc stops."
    : step === "drawing" ? "Comparing the two versions" : step === "late" ? "The two versions could not be compared. Try again."
      : p.errors.length ? "Something in this version doesn't work. Tell whoever made it." : refused || p.toast || found || together?.problem || (together?.opening ? "Getting what your team added" : here ? togetherLine(here, points, tables.length > 0) : "What you type in it stays here and is not kept.");
  return (
    <>
      <div class="bd-team-frame" {...(pointing ? { "data-pointing": "" } : {})}>
        {step === "drawing" && compare && of && <Unseen key={of} open={compare.open} theme={colours.current} onMarks={(marks) => { parts.current = { of: `${of} ${colours.current}`, marks }; walk(marks); }} />}
        <iframe ref={p.frame} title={`${open.app.name}, to try`} sandbox={TEAM_SANDBOX} srcDoc={p.doc} onLoad={() => { p.loaded(); colours.current = theme; sync(); say(); people(); }} />
      </div>
      <div class="bd-team-under">
        <p class="muted small" role="status">{line}</p>
        {points.length === 1 && <Button kind="ghost" size="sm" onClick={() => light(points[0].path)}>Go to it</Button>}
        {compare && <Button kind="ghost" size="sm" disabled={step === "drawing"} title={`Shows in the app what is new or changed compared with ${compare.name}`} onClick={show}>Show what changed</Button>}
        {spots.length > 0 && <IconButton icon="chat" size={14} label="Mark the comments on the app" pressed={marked} onClick={() => setMarked(!marked)} />}
        {together && <TogetherButtons name={open.app.name} together={together} keeps={tables.length > 0} />}
        <IconButton icon="refresh" size={14} label="Start the app again" onClick={p.reload} />
      </div>
    </>
  );
}

/** The other version, drawn behind the one on screen at the same size, so that its parts can be told apart from this one's. */
function Unseen({ open, theme, onMarks }: { open: Open; theme: "light" | "dark"; onMarks: (marks: Mark[]) => void }) {
  const draft = useMemo(() => drawn(open, "team.compare"), [open]);
  const p = usePreview(draft, theme, true, true, 0, undefined, { point: false, where: true, onEvent: (e) => { const marks = e.type === "marks" ? readMarks(e) : null; if (marks) onMarks(marks); } });
  return <iframe ref={p.frame} class="bd-team-unseen" title="The version it is compared with" aria-hidden="true" tabIndex={-1} sandbox="allow-scripts" srcDoc={p.doc} />;
}
