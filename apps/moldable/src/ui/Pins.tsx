// Results pinned under a snippet of a shared page. A pin is words and numbers that someone else's device sent: it is only drawn, and
// nothing in it can be pressed, inspected or run.
import { useEffect, useMemo, useState } from "preact/hooks";
import { ago, Button, Disclosure, ErrorNote, Segmented } from "@mini/kit";
import { copyOf, cutSaid, drawn, type Copy, type Pin } from "../core/pins";
import type { Session } from "../core/session";
import { sourceMark } from "../core/teamViews";
import type { ViewSpec } from "../core/views";
import { ChartView, toTable } from "./ChartViews";
import { hasResult, type DoneRun, type SnippetRun } from "./snippetRuns";
import { nothing, StillTable, StillView } from "./StillView";

type Chart = Parameters<typeof toTable>[0];
const MODES = [{ value: "chart", label: "Chart" }, { value: "table", label: "Table" }] as const;
const rowsSaid = (copy: Copy, n: number) => cutSaid(copy) || `${n} ${n === 1 ? "row" : "rows"}`;

function Drawing({ copy, spec, cut }: { copy: Copy; spec: Chart; cut: string }) {
  const [mode, setMode] = useState<"chart" | "table">("chart");
  const table = mode === "table" && toTable(spec);
  return (
    <>
      <Segmented label="Show as" items={[...MODES]} value={mode} onChange={setMode} />
      {table ? <StillTable spec={table} caption={rowsSaid(copy, table.rows.length)} /> : <ChartView spec={spec} onInspect={nothing} />}
      {!table && cut && <p class="sf-muted">{cut}</p>}
    </>
  );
}

/** The copy as everyone sees it: before it goes, under the snippet, and side by side. */
export function PinnedCopy({ copy, label }: { copy: Copy; label: string }) {
  const { spec } = copy, cut = cutSaid(copy);
  return (
    // biome-ignore lint/a11y/noNoninteractiveTabindex: a scrolling block must take focus so the keyboard can scroll it
    <section class="sf-pin-copy" aria-label={label} tabIndex={0}>
      {spec.kind === "table" ? <StillTable spec={spec} caption={rowsSaid(copy, spec.rows.length)} />
        : spec.kind === "list" ? <StillView still={spec} caption={rowsSaid(copy, spec.rows.length)} />
        : spec.kind === "text" ? <><pre class="mo-text" dir="auto">{spec.text}</pre>{cut && <p class="sf-muted">{cut}</p>}</>
        : <Drawing copy={copy} spec={spec} cut={cut} />}
    </section>
  );
}

/** A result of this person's own as a drawing, once it is built. */
export function useDrawn(run: DoneRun | undefined, session: Session): ViewSpec | undefined {
  const [spec, setSpec] = useState<{ of: DoneRun; spec: ViewSpec }>();
  useEffect(() => {
    let live = true;
    if (run) void drawn(session.views.viewsFor(run.value), run.value, run.printed).then((s) => { if (live) setSpec({ of: run, spec: s }); });
    return () => { live = false; };
  }, [run, session]);
  return run && spec?.of === run ? spec.spec : undefined;
}

interface Props {
  pins: Pin[];
  /** The snippet as it reads now. */
  source: string;
  /** Which answers its result comes from now (`answersMark`). */
  given?: string;
  /** What this person got when they ran it last. */
  run?: SnippetRun;
  session: Session;
  /** Absent for a person who may only look. */
  onRemove?(pin: Pin): Promise<void>;
  /** This person looks after the team, so they can remove anyone's. */
  all?: boolean;
}

/** The newest is open, the others are a line each. */
export function Pins({ pins, source, given, run, session, onRemove, all }: Props) {
  const now = sourceMark(source);
  return (
    <section class="sf-pins" aria-label="Pinned results">
      {pins.map((pin, i) => <PinRow key={pin.key} pin={pin} first={i === 0} older={pin.mark !== now ? "for an older version of this snippet" : pin.given !== undefined && pin.given !== given && "made with an older answer"} mine={hasResult(run) ? run : undefined} old={run?.source !== source} session={session} onRemove={pin.mine || all ? onRemove : undefined} />)}
    </section>
  );
}

const whose = (pin: Pin): string => (pin.mine ? "Pinned by you" : `Pinned by ${pin.by}`);

/** A folded one is not drawn until it is first opened: a snippet can have one from everyone in the team. */
function PinRow({ first, older, ...body }: BodyProps & { first: boolean; older: string | false }) {
  const [opened, setOpened] = useState(first), { pin } = body;
  return (
    <Disclosure defaultOpen={first} onToggle={() => setOpened(true)} title={whose(pin)}
      sub={[ago(pin.at), older, pin.waiting && "waiting for a connection"].filter(Boolean).join(", ")}>
      {opened && <PinBody {...body} />}
    </Disclosure>
  );
}

interface BodyProps { pin: Pin; mine?: DoneRun; /** What this person ran is not what the snippet says now. */ old: boolean; session: Session; onRemove?: Props["onRemove"] }

function PinBody({ pin, mine, old, session, onRemove }: BodyProps) {
  const [comparing, setComparing] = useState(false);
  const [error, setError] = useState("");
  const beside = comparing && mine;
  const spec = useDrawn(beside || undefined, session), own = spec && copyOf(spec);
  // The page is drawn again at each key typed in it; the pin is the same.
  const theirs = useMemo(() => <PinnedCopy copy={pin} label={whose(pin)} />, [pin]);
  const same = own && !cutSaid(own) && !cutSaid(pin) && JSON.stringify(own.spec) === JSON.stringify(pin.spec);
  const remove = () => { setError(""); onRemove?.(pin).catch((e: Error) => setError(e.message)); };
  return (
    <div class="sf-pin">
      {beside ? (
        <div class="sf-pin-sides">
          <div><h4 dir="auto">{pin.by}</h4>{theirs}</div>
          <div><h4>{old ? "Yours, from before the snippet changed" : "Yours"}</h4>{own && <PinnedCopy copy={own} label="Yours" />}</div>
        </div>
      ) : theirs}
      {beside && same && <p class="sf-muted" role="status">Both are the same.</p>}
      {mine && !pin.mine && <Button size="sm" onClick={() => setComparing(!comparing)}>{comparing ? "Hide mine" : "Compare with mine"}</Button>}
      {onRemove && <Button size="sm" onClick={remove}>{pin.mine ? "Remove my pin" : `Remove ${pin.by}’s pin…`}</Button>}
      <ErrorNote error={error} />
    </div>
  );
}
