// What went wrong, by kind: the most frequent first, how often, since when, and a small picture of when.
import { Button, EmptyPanel, Icon } from "@mini/kit";
import { Fragment } from "preact";
import { useMemo, useState } from "preact/hooks";
import { count, plural } from "./model";
import { ERROR, WARNING } from "./parse";
import { GAP } from "./shape";
import type { LogStore } from "./store";
import { type KindSeen, kindsIn, momentWords, sameDay, stretchWords } from "./timeline";

const BARS = 28, W = 112, H = 24, SHOWN = 60;

function Spark({ when }: { when: Uint32Array }) {
  let most = 1, d = "";
  for (const v of when) if (v > most) most = v;
  const w = W / BARS;
  for (let i = 0; i < BARS; i++) { const v = when[i] ?? 0; if (v) d += `M${i * w} ${H}V${H - Math.max(2, Math.round((v / most) * H))}h${w - 1}V${H}z`; }
  return <svg class="lg-spark" width={W} height={H} viewBox={`0 0 ${W} ${H}`} aria-hidden="true"><line class="lg-base" x1={0} x2={W} y1={H - 0.5} y2={H - 0.5} /><path d={d} /></svg>;
}
/** The words with a quiet mark where something changes. */
export function ShapeWords({ words }: { words: string }) {
  return <>{words.split(GAP).map((part, i) => <Fragment key={i}>{i > 0 && <span class="lg-gap">{GAP}</span>}{part}</Fragment>)}</>;
}

interface Props { store: LogStore; size: number; reading: boolean; from: number; to: number; onKind(kind: number): void; onAll(): void }
export function Problems({ store, size, reading, from, to, onKind, onAll }: Props) {
  const kinds = useMemo(() => kindsIn(store, from, to, BARS), [store, size, from, to]);
  const [most, setMost] = useState(SHOWN);
  const errors = kinds.filter((k) => store.kinds[k.kind]?.level === ERROR), warnings = kinds.filter((k) => store.kinds[k.kind]?.level === WARNING);
  const days = !sameDay(store.from, store.to), a = to ? from : store.from, span = (to || store.to) - a;
  const where = to ? `from ${stretchWords(from, to, days)}` : "in this file";
  const row = (k: KindSeen) => {
    const kind = store.kinds[k.kind];
    if (!kind) return null;
    const first = store.time(k.first), last = store.time(k.last), late = !to && span > 60 && first - a > span * 0.1;
    const when = !first ? "" : k.count === 1 ? `At ${momentWords(first, days)}` : `${late ? "Started at" : "First at"} ${momentWords(first, days)}, last at ${momentWords(last, days)}`;
    return <li key={k.kind}><button type="button" class="lg-kind" onClick={() => onKind(k.kind)}>
      <span class="lg-times num">{count(k.count)}</span>
      <span class="lg-kind-t"><span class="lg-kind-w"><ShapeWords words={kind.words || "Other errors"} /></span>
        <span class="lg-kind-s">{kind.from && <span class="lg-from">{kind.from}</span>}{when && <span class={late ? "lg-late" : undefined}>{when}</span>}</span></span>
      <Spark when={k.when} />
      <Icon name="right" size={14} />
    </button></li>;
  };
  const part = (list: KindSeen[], one: string, icon: string, tone: string) => list.length > 0 && <section class={`lg-part ${tone}`}>
    <h2><Icon name={icon} size={14} />{plural(list.length, `kind of ${one}`, `kinds of ${one}`)}<span class="lg-part-n">{plural(list.reduce((n, k) => n + k.count, 0), one)}</span></h2>
    <ul>{list.slice(0, most).map(row)}</ul>
    {list.length > most && <Button size="sm" kind="ghost" onClick={() => setMost((n) => n + 200)}>Show {count(Math.min(200, list.length - most))} more</Button>}
  </section>;
  if (!kinds.length && !reading) return <EmptyPanel fill icon="check" title={`No errors ${where}`} body="No warnings either." secondary={{ label: "Show the lines", onClick: onAll }} />;
  return <div class="lg-problems" data-page-scroll>
    {errors.length ? part(errors, "error", "danger", "lg-errors") : <p class="lg-none"><Icon name="check" size={14} />No errors {where}{reading ? " so far" : ""}.</p>}
    {part(warnings, "warning", "warn", "lg-warnings")}
  </div>;
}
