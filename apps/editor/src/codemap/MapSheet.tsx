// "Draw this on a canvas" and "Put on a canvas" (Labs, `labsCodeMap`): what will be drawn, small and as it will be, and where it goes.
// Nothing leaves the Editor before the press, and who will see it stands beside each place.
import { useEffect, useId, useMemo, useRef, useState } from "preact/hooks";
import { Button, Dialog, Empty, RadioGroup, Segmented, Spinner } from "@mini/kit";
import { mini } from "@mini/sdk";
import { partName } from "../codenotes/send";
import { explain, fsx, indexFiles } from "../files";
import { drawMap, type Measure, roughly } from "./draw";
import { gather } from "./gather";
import { type Ask, type Drawing, dirOf, many, nameOf } from "./model";
import { boardTitle, type Goal, type LastBoard, linesTitle, linesToCanvas, mapToCanvas, newBoard, summary } from "./send";
import type { CodeMap, Sheet } from "./useCodeMap";
import { arrowPath, endsOf } from "./way";
import "./codemap.css";

const LAST_KEY = "mini.editor.codemap.v1:";
const lastKey = (): string => LAST_KEY + encodeURIComponent(mini.context?.workspace ?? "");
/** The team whose canvas the shared one is, or null in a personal workspace. */
function teamHere(): string | null {
  try { const s = mini.collab?.scope(); return s && s.kind !== "personal" ? s.label.project ?? s.label.workspace : null; } catch { return null; }
}

function useGoal(what: "map" | "lines") {
  const [last, setLast] = useState<LastBoard | null>(null), [goal, setGoal] = useState<Goal>("own"), touched = useRef(false), [team] = useState(teamHere);
  useEffect(() => {
    let here = true;
    Promise.resolve(mini.kv?.get(lastKey())).then((v) => {
      const r = v as Partial<LastBoard> | null | undefined;
      if (!here || typeof r?.board !== "string" || !r.board.startsWith("canvas.copy.") || typeof r.title !== "string") return;
      setLast({ board: r.board, title: r.title });
      // Pieces of code gather on one canvas; a map has one to itself.
      if (what === "lines" && !touched.current) setGoal("last");
    }, () => { /* only the shortcut to it is missing */ });
    return () => { here = false; };
  }, []);
  const own = (title: string): LastBoard | null => (goal === "here" ? null : goal === "last" && last ? last : { board: newBoard(), title });
  return { last, goal, team, own, pick: (g: Goal) => { touched.current = true; setGoal(g); }, keep: (b: LastBoard | null) => { if (b) void Promise.resolve(mini.kv?.set(lastKey(), b)).catch(() => { /* as above */ }); } };
}

function Where({ at, seen }: { at: ReturnType<typeof useGoal>; seen: string }) {
  const id = useId(), rows: { goal: Goal; name: string; sub: string }[] = [
    { goal: "own", name: "A new canvas of your own", sub: "On this device. Only you see it." },
    ...(at.last ? [{ goal: "last" as const, name: `“${at.last.title}”`, sub: "Yours. Code went there last." }] : []),
    at.team ? { goal: "here", name: `The canvas of ${at.team}`, sub: `Everyone who can open it sees ${seen}.` } : { goal: "here", name: "The canvas of this workspace", sub: "On this device." },
  ];
  return <div class="cmap-where"><span id={id} class="cmap-label">Where it goes</span>
    <RadioGroup labelledBy={id} class="cmap-goals">
      {/* biome-ignore lint/a11y/useSemanticElements: the kit's RadioGroup moves among buttons, and each row holds a name and what it means */}
      {rows.map((r) => <button type="button" key={r.goal} role="radio" aria-checked={at.goal === r.goal} class="cmap-goal" onClick={() => at.pick(r.goal)}><i aria-hidden="true" /><span><b>{r.name}</b><small>{r.sub}</small></span></button>)}
    </RadioGroup>
  </div>;
}

let pen: CanvasRenderingContext2D | null | undefined;
/** Words as wide as the canvas will draw them, where this window can measure. */
const measured = (el: Element | null): Measure => {
  try { pen ??= document.createElement("canvas").getContext("2d"); } catch { pen = null; }
  const g = pen, face = (el && getComputedStyle(el).getPropertyValue("--font").trim()) || "sans-serif";
  return g ? (t, px, bold) => { g.font = `${bold ? 600 : 400} ${px}px ${face}`; return g.measureText(t).width || roughly(t, px, bold); } : roughly;
};
const short = (t: string, room: number, px: number, m: Measure, bold = false): string => { if (m(t, px, bold) <= room) return t; let n = t.length; while (n > 1 && m(`${t.slice(0, n)}…`, px, bold) > room) n--; return `${t.slice(0, n).trimEnd()}…`; };

/** The drawing, small. It is the one that Canvas gets, so nothing moves between the two. */
function Preview({ d, m }: { d: Drawing; m: Measure }) {
  const pad = 26;
  return (
    <svg class="cmap-svg" viewBox={`${-pad} ${-pad} ${d.w + pad * 2} ${d.h + pad * 2}`} style={{ maxWidth: `${d.w + pad * 2}px` }} role="img" aria-label={`${d.title}: ${summary(d)}`}>
      {d.frames.map((f) => <g key={`f${f.path}`} class="cmap-frame" data-tint={f.tint}><rect x={f.x} y={f.y} width={f.w} height={f.h} rx={6} />{d.frames.length > 1 && <text font-size={12} x={f.x + 2} y={f.y - 6}>{short(f.title, f.w - 4, 12, m)}</text>}</g>)}
      {d.arrows.map((a, i) => {
        const e = endsOf(a, d.cards), [x, y] = e.to, s = e.down ? -1 : 1, [u, v] = e.from;
        return <g key={i} class="cmap-arrow" data-circle={a.circle ? "" : undefined}><path d={arrowPath(a, d)} pathLength={1} /><path class="h" d={`M${x - 4} ${y + s * 8}L${x} ${y}L${x + 4} ${y + s * 8}`} />{a.both && <path class="h" d={`M${u - 4} ${v - s * 8}L${u} ${v}L${u + 4} ${v - s * 8}`} />}</g>;
      })}
      {d.cards.map((c, i) => (
        <g key={i} class="cmap-card" data-tint={c.tint} data-as={c.as} data-main={c.main ? "" : undefined}>
          <rect class="under" x={c.x} y={c.y} width={c.w} height={c.h} rx={c.as === "outside" ? c.h / 2 : 9} /><rect x={c.x} y={c.y} width={c.w} height={c.h} rx={c.as === "outside" ? c.h / 2 : 9} />
          <text class={c.as === "outside" ? "s" : "n"} font-size={c.as === "outside" ? 12 : 14} x={c.x + 14} y={c.as === "outside" ? c.y + c.h / 2 + 4 : c.y + c.h / 2 + (c.sub ? -5 : 5)}>{short(c.title, c.w - 28, c.as === "outside" ? 12 : 14, m, c.as !== "outside")}</text>
          {c.sub && <text class="s" font-size={12} x={c.x + 14} y={c.y + c.h / 2 + 13}>{short(c.sub, c.w - 28, 12, m)}</text>}
        </g>
      ))}
    </svg>
  );
}

const inFolder = (path: string): string => nameOf(dirOf(path)) || "the top folder";
type Look = { is: "looking"; done: number; total: number } | { is: "none"; why: string } | { is: "drawn"; d: Drawing };

function useDrawing(ask: Ask, map: CodeMap) {
  const [look, setLook] = useState<Look>({ is: "looking", done: 0, total: 0 }), box = useRef<HTMLDivElement>(null), docOf = useRef(map.docOf);
  docOf.current = map.docOf;
  useEffect(() => {
    let wanted = true, said = 0;
    setLook({ is: "looking", done: 0, total: 0 });
    void (async () => {
      try {
        const { files, truncated } = await indexFiles(() => wanted);
        const got = await gather(ask, {
          files, wanted: () => wanted, now: () => performance.now(),
          read: async (p) => docOf.current(p)?.toString() ?? await fsx.read(p),
          progress: (done, total) => { if (wanted && performance.now() - said > 120) { said = performance.now(); setLook({ is: "looking", done, total }); } },
        });
        if (!wanted || !got) return;
        if (!got.files.length) { setLook({ is: "none", why: ask.kind === "file" ? "Mini can read what files use in JavaScript, TypeScript, Python, Go, Rust, CSS and HTML." : "There is no code in this folder that Mini can read." }); return; }
        if (ask.kind === "file" && got.files.length === 1 && !got.files[0]?.outside.length) { setLook({ is: "none", why: `${nameOf(ask.path)} uses no other file here, and none uses it.` }); return; }
        setLook({ is: "drawn", d: drawMap(truncated && !got.note ? { ...got, note: "The folder is large, so not every file was looked at." } : got, measured(box.current)) });
      } catch (e) { if (wanted) setLook({ is: "none", why: explain(e) }); }
    })();
    return () => { wanted = false; };
  }, [ask.kind, ask.path]);
  return { look, box };
}

function DrawSheet({ map, first }: { map: CodeMap; first: Ask }) {
  const [ask, setAsk] = useState(first), { look, box } = useDrawing(ask, map), at = useGoal("map"), d = look.is === "drawn" ? look.d : null, m = useMemo(() => measured(box.current), [d]);
  const draw = () => {
    if (!d) return;
    const own = at.own(boardTitle(ask));
    try { mini.ui.openView(mapToCanvas(ask, d, own)); } catch { mini.ui.toastError("Could not open Canvas. Try again."); return; }
    at.keep(own);
    map.close();
  };
  return (
    <Dialog title="Draw this on a canvas" width={760} onClose={map.close} first=".cmap-draw"
      footer={<><Button kind="ghost" onClick={map.close}>Cancel</Button><Button kind="primary" class="cmap-draw" disabled={!d} onClick={draw}>Draw it</Button></>}>
      <div class="cmap">
        {first.kind === "file" && <Segmented kind="choice" label="What to draw" value={ask.kind} onChange={(kind) => setAsk(kind === "file" ? first : { kind: "folder", path: dirOf(first.path) })} items={[{ value: "file", label: nameOf(first.path) }, { value: "folder", label: `All of ${inFolder(first.path)}` }]} />}
        <div ref={box} class="cmap-look" aria-busy={look.is === "looking"}>
          {look.is === "looking" ? <div class="cmap-wait"><Spinner color="var(--muted)" /><span>{look.total > 40 ? `Reading ${look.done.toLocaleString("en-US")} of ${many(look.total, "file")}` : "Reading the files"}</span></div>
            : look.is === "none" ? <Empty icon="info" title="Nothing to draw" sub={look.why} />
            : <Preview d={look.d} m={m} />}
        </div>
        <p class="cmap-said" role="status">{d ? <><b>{d.title}</b><span>{summary(d)}{d.circles ? ". Red lines join files that use each other, round and round" : ""}.{d.note ? ` ${d.note}` : ""}</span></> : null}</p>
        <Where at={at} seen="these names of files and folders" />
      </div>
    </Dialog>
  );
}

function LinesSheet({ map, of }: { map: CodeMap; of: Extract<Sheet, { what: "lines" }> }) {
  const { path, text, kept } = of, at = useGoal("lines"), [part, setPart] = useState<string | undefined>();
  useEffect(() => { let here = true; void partName(path, text, kept).then((p) => { if (here) setPart(p); }, () => {}); return () => { here = false; }; }, []);
  const put = () => {
    const own = at.own(`Code from ${nameOf(path)}`);
    try { mini.ui.openView(linesToCanvas(path, kept, part, own)); } catch { mini.ui.toastError("Could not open Canvas. Try again."); return; }
    at.keep(own);
    map.close();
  };
  return (
    <Dialog title="Put on a canvas" width={560} onClose={map.close} first=".cmap-draw"
      footer={<><Button kind="ghost" onClick={map.close}>Cancel</Button><Button kind="primary" class="cmap-draw" onClick={put}>Put it there</Button></>}>
      <div class="cmap">
        <figure class="cmap-lines"><figcaption><b>{linesTitle(path, part)}</b><span>{`${path}, ${kept.to > kept.line ? `lines ${kept.line}–${kept.to}` : `line ${kept.line}`}`}</span></figcaption>
          {/* biome-ignore lint/a11y/noNoninteractiveTabindex: code wider or longer than the card is scrolled with the keyboard */}
          <pre class="mono" tabIndex={0}>{kept.text}</pre></figure>
        <Where at={at} seen="this code" />
      </div>
    </Dialog>
  );
}

export function MapSheet({ map }: { map: CodeMap }) {
  const { sheet } = map;
  return !sheet ? null : sheet.what === "map" ? <DrawSheet key={`${sheet.ask.kind}:${sheet.ask.path}`} map={map} first={sheet.ask} /> : <LinesSheet map={map} of={sheet} />;
}
