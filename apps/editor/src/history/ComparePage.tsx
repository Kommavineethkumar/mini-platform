// See how a file got here (Labs, `labsHistory`), Compare: two points of the history, or one of them and the files as they are now, as
// a list of files with what changed in each. A branch is compared from where the two parted, unless the person asks for all of it.
import { useEffect, useState } from "preact/hooks";
import { Button, Checkbox, Empty, Icon } from "@mini/kit";
import { join } from "../paths";
import { ChangedList, MOST_FILES } from "./ChangedList";
import { endName, type Ends, inPathOrder, isId, usualFrom } from "./compare";
import { lineToday } from "./model";
import { Again, Busy, Head, Middle, useAnswer, wrongWords } from "./parts";
import { PointPicker } from "./PointPicker";
import type { History, Screen } from "./useHistory";

export function ComparePage({ screen, history, wide, deep, shown }: { screen: Extract<Screen, { kind: "compare" }>; history: History; wide: boolean; deep: boolean; shown: boolean }) {
  const { asks, gen } = history, { repo } = screen;
  const [ends, setEnds] = useState<Ends>({ from: screen.from, to: screen.to }), [parted, setParted] = useState(true);
  const [picking, setPicking] = useState<{ side: "from" | "to"; x: number; y: number } | null>(null), [looks, again] = useState(0);
  // The files now may have been changed elsewhere: they are looked at again when somebody comes back.
  useEffect(() => {
    if (ends.to !== null || !shown) return;
    const back = () => again((n) => n + 1);
    window.addEventListener("focus", back);
    return () => window.removeEventListener("focus", back);
  }, [ends.to, shown]);
  const names = useAnswer(`${repo}\0${gen}`, () => asks.branches(repo));
  const from = ends.from || (names.got ? usualFrom(names.got.branches, names.got.current) : ""), to = ends.to;
  const what = `${repo}\0${from}\0${to ?? ""}\0${to === null}\0${parted}`, key = from ? `${what}\0${gen}` : null;
  const all = useAnswer(key && (to === null ? `${key}\0${looks}` : key), () => asks.compared(repo, { from, to }, parted));
  // What was asked before stays while the same two are looked at again.
  const [kept, keep] = useState<{ what: string; got: NonNullable<typeof all.got> } | null>(null);
  useEffect(() => { if (all.got && all.of?.startsWith(what)) keep({ what, got: all.got }); }, [all.got, all.of, what]);
  const c = all.got && all.of?.startsWith(what) ? all.got : kept?.what === what ? kept.got : null, failed = !!all.error && all.of !== null && all.of.startsWith(what);
  const files = c ? inPathOrder(c.files).slice(0, MOST_FILES) : [], here = names.got?.current ?? null;

  const pick = (side: "from" | "to") => (e: MouseEvent) => { const r = (e.currentTarget as HTMLElement).getBoundingClientRect(); setPicking({ side, x: r.left, y: r.bottom + 4 }); };
  const choose = (rev: string | null) => { if (picking) setEnds(picking.side === "from" ? { from: rev ?? from, to } : { from, to: rev }); setPicking(null); };
  const point = (side: "from" | "to") => {
    const rev = side === "from" ? from : to, tip = side === "from" ? c?.from : c?.to, commit = rev !== null && isId(rev), said = commit && tip ? tip.subject || "No message" : endName(rev);
    return (
      <button type="button" class="hi-end-b" aria-haspopup="dialog" aria-expanded={picking?.side === side} aria-label={`${side === "from" ? "From" : "To"}: ${said}. Press to choose another`} title={tip ? `${tip.subject || "No message"}\n${tip.author}` : undefined} onClick={pick(side)}>
        <Icon name={rev === null ? "edit" : commit || rev === "HEAD" ? "history" : "branch"} size={12} /><span class="n">{said}</span>{commit && <span class="hi-hash">{rev.slice(0, 8)}</span>}<Icon name="down" size={11} />
      </button>
    );
  };
  const turn = () => setEnds({ from: to ?? "HEAD", to: from });
  const head = <>
    <Head title="Compare" deep={deep} onBack={history.goBack} onClose={history.close} />
    <div class="hi-ends">
      <span class="hi-ends-two">{point("from")}<Icon name="right" size={12} />{point("to")}</span>
      {to !== null && <Button size="sm" kind="ghost" title="Compare the other way round" onClick={turn}>Swap</Button>}
      {c && (c.apart || !parted) && <Checkbox checked={parted} onChange={setParted} label={<span class="hi-exact">Leave out what only {endName(from)} has</span>} />}
    </div>
    {picking && <PointPicker {...picking} asks={asks} repo={repo} names={names.got} now={picking.side === "to"} chosen={picking.side === "from" ? from : to} onPick={choose} onClose={() => setPicking(null)} />}
  </>;
  const middle = failed && !c ? <Middle><Empty icon="history" title="Can't compare these two" sub={(all.error as { detail?: { reason?: string } }).detail?.reason === "no_such_revision" ? "One of them is not in this folder's repository any more. Choose another." : wrongWords(all.error)} action={<Again of={all.error} onClick={all.again} />} /></Middle>
    : names.error && !from ? <Middle><Empty icon="history" title="Can't compare" sub={wrongWords(names.error)} action={<Again of={names.error} onClick={names.again} />} /></Middle>
    : !c ? <Busy label="Comparing" />
    : c.behind ? <Middle><Empty icon="check" title={`${to === null ? "Your files have" : `${endName(to)} has`} nothing ${endName(from)} does not`} sub={`${endName(from)} is further on.`} action={<Button size="sm" onClick={turn}>See what {endName(from)} has more</Button>} /></Middle>
    : <Middle><Empty icon="check" title="No differences" sub={to === null ? "Your files read the same." : "All files read the same in both."} /></Middle>;

  return (
    <ChangedList history={history} repo={repo} of={`${what}\0${c?.base ?? ""}\0${c?.to?.sha ?? ""}\0${to === null ? looks : ""}`} files={files} more={(c?.files.length ?? 0) - files.length} sum={{ additions: c?.additions ?? 0, deletions: c?.deletions ?? 0 }}
      first={screen.file} label="Files that differ" none={middle} shown={shown && !picking} wide={wide} head={head}
      top={c && files.length > 0 && to === null && here ? <p class="hi-line"><span>{c.apart && parted ? `On ${here}, since it left ${endName(from)}` : `On ${here}, saved changes included`}</span></p> : null}
      change={(f) => asks.changeBetween(repo, c?.base ?? "", c?.to?.sha ?? null, f)}
      today={async (f, line) => {
        if (to === null) return line;
        const [then, now] = [await asks.old(repo, c?.to?.sha ?? "", f.path), await history.nowOf(join(repo, f.path))];
        return now && then.kind === "text" ? lineToday(then.lines, now, line) : line;
      }}
      note={(f) => (to === null && history.unsaved(join(repo, f.path)) ? "This file has edits that are not saved. They are not shown here." : undefined)} />
  );
}
