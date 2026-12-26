// Quick look and details (Labs): the file's checksum. Worked out on a press, because all of the file has to be read for it, and held
// against one that is pasted in.
import type { JSX } from "preact";
import { useEffect, useRef, useState } from "preact/hooks";
import { Button, Icon, IconSwapButton, ProgressLine } from "@mini/kit";
import { copyText } from "../copyText";
import { formatBytes } from "../core";
import type { LookItem } from "./item";
import { sumFile } from "./sumFile";
import { inGroups, readSum, SUM_NAMES, type SumKind } from "./sums";

type Work = { kind: SumKind; share: number } | { kind: SumKind; wrong: string };

export function Checksum({ item, workspace }: { item: LookItem; workspace: string | undefined }): JSX.Element {
  const [sums, setSums] = useState<Partial<Record<SumKind, string>>>({}), [work, setWork] = useState<Work>(), [pasted, setPasted] = useState(""), [asked, setAsked] = useState(false);
  const stop = useRef<AbortController>(), root = useRef<HTMLElement>(null);
  useEffect(() => () => stop.current?.abort(), []);
  const busy = !!work && "share" in work;
  const start = (kind: SumKind) => {
    stop.current?.abort();
    const mine = new AbortController();
    stop.current = mine;
    setAsked(true);
    setWork({ kind, share: 0 });
    sumFile(item.path, item.size, kind, workspace, mine.signal, (share) => { if (!mine.signal.aborted) setWork({ kind, share }); }).then(
      (hex) => { if (!mine.signal.aborted) { setSums((all) => ({ ...all, [kind]: hex })); setWork(undefined); } },
      (e) => { if (!mine.signal.aborted) setWork({ kind, wrong: e instanceof Error && e.message ? e.message : "Files could not read it." }); },
    );
  };
  const end = () => { stop.current?.abort(); setWork(undefined); if (!sums.sha256) setAsked(false); root.current?.querySelector<HTMLElement>("button")?.focus({ preventScroll: true }); };
  const read = readSum(pasted), wanted = read && "kind" in read ? read.kind : undefined;
  // What was pasted says which kind it is: that one is worked out without another press.
  useEffect(() => { if (wanted && !sums[wanted] && !(work && work.kind === wanted)) start(wanted); }, [wanted, pasted]);
  const same = wanted && read && "hex" in read && sums[wanted] ? sums[wanted] === read.hex : undefined;
  const shown: SumKind | undefined = wanted && sums[wanted] ? wanted : sums.sha256 ? "sha256" : undefined, hex = shown && sums[shown];

  return <section ref={root} class="look-sum" aria-label="Checksum">
    <h3>Checksum</h3>
    {!asked && <><p class="look-hint">A code made from the whole file. If one letter in it changes, so does the code.</p>
      <Button size="sm" onClick={() => start("sha256")}>Work it out</Button></>}
    {busy && <div class="look-sum-work"><span>Reading {formatBytes(item.size)}…</span><Button size="sm" onClick={end}>Stop</Button>
      <ProgressLine value={(work as { share: number }).share} label="Reading the file" color="var(--ink2)" /></div>}
    {work && "wrong" in work && <div class="look-sum-wrong" role="alert"><p>{work.wrong}</p><Button size="sm" onClick={() => start(work.kind)}>Try again</Button></div>}
    {hex && shown && <div class="look-sum-code"><span class="look-sum-kind">{SUM_NAMES[shown]}</span>
      <code aria-label={`${SUM_NAMES[shown]} checksum`}>{inGroups(hex).map((part, i) => <span key={i}>{part}</span>)}</code>
      <IconSwapButton icon="copy" activeIcon="check" label="Copy checksum" activeLabel="Copied checksum" size={14} onClick={() => copyText(hex)} /></div>}
    {asked && <label class="look-sum-field"><span>Compare with</span>
      <input class="inp" value={pasted} placeholder="Paste a checksum" spellcheck={false} autocomplete="off" aria-invalid={read && "wrong" in read ? true : undefined} onInput={(e) => setPasted(e.currentTarget.value)}
        onKeyDown={(e) => { if (e.key === "Escape" && pasted && !e.isComposing) { e.preventDefault(); e.stopPropagation(); setPasted(""); } }} /></label>}
    <p class={`look-sum-says${same === undefined ? "" : same ? " same" : " differs"}`} role="status">
      {read && "wrong" in read ? read.wrong : same === undefined ? "" : same ? <><Icon name="check" size={14} />The same. This is the file it was made from.</> : <><Icon name="warn" size={14} />Not the same. This file differs from the one it was made from.</>}</p>
  </section>;
}
