// A suggested change as it is drawn: the words that go struck through, the ones that come underlined, what stays between them
// plain. Marked by line as well as by colour, and said as one sentence to who hears it.
import { useMemo } from "preact/hooks";
import { drawn } from "./model";
import { inWords, partsOf, shortParts } from "./suggest";

export function Change({ was, now, whole }: { was: string; now: string; /** All of it, not only what is beside a change. */ whole: boolean }) {
  const parts = useMemo(() => { const all = partsOf(drawn(was), drawn(now)); return whole ? all : shortParts(all); }, [was, now, whole]);
  return (
    <>
      <span class="sr-only">{inWords(was, now)}</span>
      <span class="nc-change" aria-hidden="true">{parts.map((p, i) => (p.kind === "old" ? <del key={i}>{p.text}</del> : p.kind === "new" ? <ins key={i}>{p.text}</ins> : <span key={i}>{p.text}</span>))}</span>
    </>
  );
}
