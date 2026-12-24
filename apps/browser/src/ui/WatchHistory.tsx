// How one watched page has changed over time, opened from its row in Watched pages: a timeline of its changes, newest first, each one
// open to the words that changed, and any two versions side by side in words. What is kept and for how long is watch/core/history.ts, how
// a change is said watch/core/changes.ts. docs/design/watch-history.md.
import { useEffect, useMemo, useRef, useState } from "preact/hooks";
import { Button, Empty, Icon, PageHead, Select, useDelayed } from "@mini/kit";
import { changesOf, changesSay, type Change, type Changes } from "../watch/core/changes";
import { VERSIONS_KEPT, type Version } from "../watch/core/history";
import { dayWords, sentence, wants } from "../watch/core/list";
import { hostName } from "../watch/core/page";
import { goesOn } from "../watch/core/rule";
import { isShopRule } from "../watch/core/shop";
import type { PricePoint } from "../watch/core/types";
import type { ShownWatch } from "../watch/worker";
import { deleteWatchHistory, HISTORY_LABEL, versionsOf, watchedPrices, WATCHED_LABEL } from "../watchPages";
import { focusFell } from "./focusFell";
import { PriceTrail } from "./WatchPrice";
import "./WatchHistory.css";

type Like = Pick<ShownWatch, "rule" | "part" | "table">;
/** Changes in sight at first, and how many more each press brings. */
const SHOWN = 20;
/** Of one change: lines in sight before "Show all". */
const LINES_SHOWN = 8;

const timeWords = (at: number): string => new Date(at).toLocaleTimeString(undefined, { hour: "2-digit", minute: "2-digit" });

export function WatchHistory({ watch, onBack }: { watch: ShownWatch; onBack(): void }) {
  const [versions, setVersions] = useState<readonly Version[] | null | undefined>(), [prices, setPrices] = useState<readonly PricePoint[]>([]), [round, setRound] = useState(0), [shown, setShown] = useState(SHOWN);
  const [pair, setPair] = useState<{ from: number; to: number } | null>(null);
  const shop = isShopRule(watch.rule), heading = useRef<HTMLSpanElement>(null), box = useRef<HTMLDivElement>(null), slow = useDelayed(versions === undefined), now = Date.now();
  const load = () => setRound((n) => n + 1);
  useEffect(() => { heading.current?.focus({ preventScroll: true }); }, [watch.id]);
  // A check that finds something moves one of these; the list of watches says so.
  useEffect(() => { let live = true; Promise.all([versionsOf(watch.id), shop ? watchedPrices(watch.id) : []]).then(([v, p]) => { if (live) { setVersions(v); setPrices(p); } }, () => { if (live) setVersions(null); }); return () => { live = false; }; }, [watch.id, watch.updatedAt, watch.lastChangeAt, watch.shop?.seen?.n, watch.shop?.stock, round]);

  // The list of watches comes anew with every check; what counts as a change in this one does not.
  const like = useMemo((): Like => ({ rule: watch.rule, ...(watch.part ? { part: watch.part } : {}), ...(watch.table ? { table: watch.table } : {}) }), [JSON.stringify([watch.rule, watch.part, watch.table])]);
  const list = versions ?? [], newest = list[list.length - 1], oldest = list[0];
  // Newest first, each with the one it is compared with.
  const steps = useMemo(() => list.map((v, i) => ({ v, was: list[i - 1] })).reverse(), [versions]);
  const days = steps.slice(0, shown).reduce<{ day: string; steps: typeof steps }[]>((out, s) => {
    const day = sentence(dayWords(s.v.at, now)), last = out[out.length - 1];
    if (last?.day === day) last.steps.push(s); else out.push({ day, steps: [s] });
    return out;
  }, []);
  const compare = (from: number, to: number) => { setPair({ from, to }); requestAnimationFrame(() => box.current?.querySelector<HTMLElement>("select")?.focus()); };
  const wipe = async () => { if (await deleteWatchHistory(watch, load)) { setPair(null); setShown(SHOWN); load(); requestAnimationFrame(() => { if (focusFell()) heading.current?.focus({ preventScroll: true }); }); } };

  return (
    <div class="wh" ref={box}>
      <div class="wh-back"><Button size="sm" kind="ghost" icon="left" onClick={onBack}>{WATCHED_LABEL}</Button></div>
      <PageHead title={<span ref={heading} tabIndex={-1} dir="auto">{watch.title || hostName(watch.url)}</span>} sub={<span dir="auto">{`${HISTORY_LABEL} · ${wants(watch)}`}</span>}
        right={list.length > 2 && oldest && newest && !pair && <Button size="sm" onClick={() => compare(oldest.at, newest.at)}>Compare two versions</Button>} />
      {slow && <p role="status">Loading its changes…</p>}
      {versions === null && <div><p role="alert">Couldn’t load the changes of this page.</p><Button size="sm" onClick={load}>Try again</Button></div>}
      {pair && list.length > 1 && <Compare watch={like} list={list} pair={pair} now={now} onPair={setPair} onClose={() => { setPair(null); requestAnimationFrame(() => { if (focusFell()) heading.current?.focus({ preventScroll: true }); }); }} />}
      {prices.length > 0 && <PriceTrail points={prices} until={watch.lastOkAt ?? 0} {...(watch.rule.kind === "price" && watch.rule.below !== undefined ? { target: watch.rule.below } : {})} />}
      {versions && !list.length && prices.length < 2 && <Empty icon="history" title="No changes yet" sub="When something on this page changes, you see here how it was before and how it is now." />}
      {days.length > 0 && <div class="wh-days">
        {days.map((d) => (
          <section key={d.day} aria-label={d.day}>
            <h2>{d.day}</h2>
            <ol>
              {d.steps.map((s, i) => <Step key={s.v.at} watch={like} v={s.v} was={s.was} open={s.v === newest && i === 0 && !!s.was && !s.v.base} {...(newest && s.v !== newest ? { onCompare: () => compare(s.v.at, newest.at) } : {})} />)}
            </ol>
          </section>
        ))}
      </div>}
      {steps.length > shown && <div><Button size="sm" kind="ghost" onClick={() => setShown(shown + SHOWN)}>{`Show older (${steps.length - shown})`}</Button></div>}
      {(list.length > 0 || prices.length > 1) && <div class="wh-foot">
        <p class="muted">{`Mini keeps up to ${VERSIONS_KEPT} versions of this page for a year, on this device, and fewer of the older ones. They go when you stop watching it.`}</p>
        <Button size="sm" kind="ghost" icon="trash" onClick={() => void wipe()}>Delete history</Button>
      </div>}
    </div>
  );
}

/** One change on the timeline: what it was in one line, and pressed, every line that is different. */
function Step({ watch, v, was, open: first, onCompare }: { watch: Like; v: Version; was?: Version | undefined; open: boolean; onCompare?(): void }) {
  const [open, setOpen] = useState(first), base = v.base || !was;
  const changes = useMemo(() => (base || !was ? null : changesOf(watch, was, v)), [v, was, base, watch]);
  const meta = [timeWords(v.at), v.told && !goesOn(watch.rule) && "Mini told you", v.skipped && `${v.skipped + 1} changes in one`].filter(Boolean).join(" · ");
  if (!changes) return (
    <li class="wh-step" data-base="">
      <div class="wh-line"><span class="wh-say">{was ? "Mini reads this page in another way from here" : "How the page was at first"}</span><span class="wh-meta">{meta}</span></div>
      {onCompare && <div class="wh-more"><Button size="sm" kind="ghost" onClick={onCompare}>Compare with now</Button></div>}
    </li>
  );
  return (
    <li class="wh-step" data-told={v.told ? "" : undefined}>
      <button type="button" class="wh-line" aria-expanded={open} onClick={() => setOpen(!open)}>
        <span class="wh-say" dir="auto">{changesSay(changes, v.price)}</span><span class="wh-meta">{meta}</span><span class="wh-chev"><Icon name="down" size={12} /></span>
      </button>
      {open && <div class="wh-more"><ChangeList changes={changes} />{onCompare && <Button size="sm" kind="ghost" onClick={onCompare}>Compare with now</Button>}</div>}
    </li>
  );
}

const KIND: Record<Change["kind"], string> = { new: "New", gone: "Gone", became: "Changed" };
function ChangeList({ changes: { list } }: { changes: Changes }) {
  const [all, setAll] = useState(false);
  if (!list.length) return null;
  return (
    <>
      <ul class="wh-changes">
        {(all ? list : list.slice(0, LINES_SHOWN)).map((c, i) => (
          <li key={i} data-kind={c.kind}><span class="wh-kind">{KIND[c.kind]}</span><span dir="auto">{c.kind === "became"
            ? c.pieces.map((p, k) => <>{k ? " " : ""}{p.is === "was" ? <del key={k}>{p.text}</del> : p.is === "now" ? <ins key={k}>{p.text}</ins> : p.text}</>)
            : c.text}</span></li>
        ))}
      </ul>
      {!all && list.length > LINES_SHOWN && <Button size="sm" kind="ghost" onClick={() => setAll(true)}>{`Show all ${list.length}`}</Button>}
    </>
  );
}

/** Any two versions, however far apart. The earlier one always stands first: picked the other way round, they change places. */
function Compare({ watch, list, pair, now, onPair, onClose }: { watch: Like; list: readonly Version[]; pair: { from: number; to: number }; now: number; onPair(p: { from: number; to: number }): void; onClose(): void }) {
  const from = list.find((v) => v.at === pair.from) ?? list[0], to = list.find((v) => v.at === pair.to) ?? list[list.length - 1];
  const changes = useMemo(() => (from && to && from !== to ? changesOf(watch, from, to) : null), [from, to, watch]);
  if (!from || !to) return null;
  const options = [...list].reverse().map((v, i) => ({ value: String(v.at), label: `${sentence(dayWords(v.at, now, true))}${i === 0 ? ", the newest" : i === list.length - 1 ? ", the first" : ""}` }));
  const put = (a: number, b: number) => onPair(a <= b ? { from: a, to: b } : { from: b, to: a });
  return (
    <section class="wh-compare" aria-label="Compare two versions">
      <div class="wh-pick">
        <Select label="From" value={String(from.at)} options={options} onChange={(x) => put(Number(x), to.at)} />
        <Select label="To" value={String(to.at)} options={options} onChange={(x) => put(from.at, Number(x))} />
        <Button size="sm" kind="ghost" onClick={onClose}>Done</Button>
      </div>
      <p role="status" dir="auto">{changes ? changesSay(changes, to.price) : "Pick two different versions."}</p>
      {changes && <ChangeList key={`${from.at} ${to.at}`} changes={changes} />}
    </section>
  );
}
