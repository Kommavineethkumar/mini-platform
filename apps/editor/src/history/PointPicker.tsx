/** biome-ignore-all lint/a11y/useFocusableInteractive: a listbox under its field, which keeps the focus */
/** biome-ignore-all lint/a11y/useKeyWithClickEvents: every key is handled in the field */
// See how a file got here (Labs, `labsHistory`), Compare: pick one of the two points, a branch or a commit found by its words, or the
// files as they are now.
import { Fragment } from "preact";
import { useId, useMemo, useRef, useState } from "preact/hooks";
import type { GitBranch } from "@mini/types";
import { Icon, Popover, Spinner, trailAgo } from "@mini/kit";
import type { Asks } from "./asks";
import { hasWords } from "./compare";
import { commitIdIn } from "./model";
import { listKeys, useAnswer, useList } from "./parts";

/** Branches listed before anything is typed; typing looks through all of them. */
const BRANCHES = 8, COMMITS = 40;
interface Point { rev: string | null; icon: string; title: string; sub: string; group: string }

export function PointPicker({ x, y, side, asks, repo, names, now, chosen, onPick, onClose }: { x: number; y: number; side: "from" | "to"; asks: Asks; repo: string; names: { branches: GitBranch[]; current: string | null } | undefined; /** The files as they are now can be picked. */ now: boolean; chosen: string | null; onPick(rev: string | null): void; onClose(): void }) {
  const [q, setQ] = useState(""), [at, setAt] = useState<number | null>(null), list = useRef<HTMLDivElement>(null), id = useId();
  const words = q.trim(), latest = useAnswer(repo || ".", () => asks.commits(repo, null)), sha = commitIdIn(words);
  const found = useAnswer(words.length > 1 ? words : null, async () => {
    const [said, byId] = await Promise.all([asks.found(repo, words), sha ? asks.info(repo, sha).catch(() => null) : null]);
    return [...(byId ? [byId] : []), ...said.list.filter((c) => c.sha !== byId?.sha)];
  }, 250);
  const points = useMemo<Point[]>(() => {
    const ago = (n: number) => trailAgo(n, Date.now());
    const own: Point[] = [...(now ? [{ rev: null, icon: "edit", title: "Your files now", sub: "Committed or not", group: "" }] : []), { rev: "HEAD", icon: "history", title: "Last commit", sub: latest.got?.list[0]?.subject ?? "", group: "" }];
    const fit = (names?.branches ?? []).filter((b) => (words ? hasWords(b.name, words) : !b.remote)).sort((a, b) => Number(b.current) - Number(a.current));
    const branches = (words ? fit : fit.slice(0, BRANCHES)).slice(0, 60).map((b): Point => ({ rev: b.name, icon: "branch", title: b.name, sub: b.current ? "This branch" : ago(b.at), group: "Branches" }));
    const commits = (words.length > 1 && found.of === words ? found.got ?? [] : (latest.got?.list ?? []).filter((c) => !words || hasWords(`${c.subject} ${c.author} ${c.sha.slice(0, 8)}`, words))).slice(0, COMMITS);
    return [...own.filter((p) => !words || hasWords(p.title, words)), ...branches, ...commits.map((c): Point => ({ rev: c.sha, icon: "history", title: c.subject || "No message", sub: `${c.author}, ${ago(c.at).toLowerCase()}`, group: "Commits" }))];
  }, [names, now, words, latest.got, found.got, found.of]);
  const was = points.findIndex((p) => p.rev === chosen), i = Math.max(0, Math.min(points.length - 1, at ?? (words ? 0 : was)));
  const onScroll = useList(list, i, points.length, null), busy = words.length > 1 && found.of !== words;
  const pick = (n: number) => { const p = points[n]; if (p) onPick(p.rev); };
  return (
    <Popover x={x} y={y} width={Math.min(380, window.innerWidth - 16)} label={side === "from" ? "Compare from" : "Compare to"} role="dialog" modal onClose={onClose}>
      <div class="hi-points">
        <div class="hi-points-in"><Icon name="search" size={13} /><input type="text" value={q} placeholder="Branch, or words of a commit" aria-label={side === "from" ? "Compare from: branch, or words of a commit" : "Compare to: branch, or words of a commit"} role="combobox" aria-expanded="true" aria-controls={id} aria-activedescendant={points[i] ? `${id}-${i}` : undefined} spellcheck={false} autocomplete="off" onInput={(e) => { setQ(e.currentTarget.value); setAt(null); }}
          onKeyDown={(e) => listKeys(e, { at: i, count: points.length, list, to: setAt, enter: () => pick(i) })} />{busy && <Spinner size={12} color="var(--muted)" label="Looking through the commits" />}</div>
        <div ref={list} class="hi-points-list" id={id} role="listbox" aria-label="Branches and commits" onScroll={onScroll}>
          {points.map((p, n) => <Fragment key={`${p.group}${p.rev}`}>
            {p.group && points[n - 1]?.group !== p.group && <div class="hi-day" role="presentation">{p.group}</div>}
            <div id={`${id}-${n}`} class="hi-point" role="option" aria-selected={n === i} title={p.title} onMouseMove={() => { if (n !== i) setAt(n); }} onClick={() => pick(n)}><Icon name={p.icon as never} size={13} /><span class="n">{p.title}</span><span class="d">{p.sub}</span></div>
          </Fragment>)}
          {!points.length && <p class="hi-end" role="status">{busy ? "Looking…" : `Nothing says “${words}”.`}</p>}
        </div>
      </div>
    </Popover>
  );
}
