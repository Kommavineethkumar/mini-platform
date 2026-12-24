// Make a PDF smaller (Labs): what it weighs and why, three outcomes with the size each really comes to, and one button.
import type { ComponentChildren } from "preact";
import { useEffect, useMemo, useState } from "preact/hooks";
import { Banner, Button, EmptyPanel, Icon, NumberField, ProgressLine, Radio, Segmented, Sheet } from "@mini/kit";
import { api } from "../api";
import { savePdf } from "../pdfpages/read";
import type { JobResult, JobWatch } from "../pick/job";
import { limitOf, MEGABYTE, plural, roughly } from "../sendready/plan";
import { ComparePages } from "./ComparePages";
import { Looker } from "./look";
import { megabytes, MOST_PDFS, notes, SIZES, smallerName, WAYS, wantKey, type Plan, type Want, type Way } from "./plan";
import { runSmaller } from "./run";
import { useSmaller, type Chosen, type One } from "./useSmaller";
import "../sendready/sendready.css";
import "./smallpdf.css";

type Made = Extract<Plan, { kind: "made" }>;
const made = (plan: Plan | undefined): Made | undefined => (plan?.kind === "made" ? plan : undefined);

export function SmallerSheet({ pdfs, more, onMake, onClose }: {
  pdfs: readonly Chosen[];
  /** PDFs beyond the most Files takes at once. */
  more: number;
  /** Start the job. Answers why it could not start, in words, or nothing. */
  onMake: (total: number, run: (watch: JobWatch) => Promise<JobResult>) => string | undefined;
  onClose: () => void;
}) {
  const [way, setWay] = useState<Way>("screen");
  const [size, setSize] = useState<(typeof SIZES)[number] | "other">("5");
  const [typed, setTyped] = useState<number | null>(null);
  const [split, setSplit] = useState(false);
  const [compared, setCompared] = useState<string>();
  const [refused, setRefused] = useState("");
  const [little, setLittle] = useState<{ key: string; url: string }>();
  const looker = useMemo(() => new Looker(), []);
  useEffect(() => () => looker.close(), [looker]);

  const limit = size === "other" ? limitOf(typed) : Number(size) * MEGABYTE, one = pdfs.length === 1;
  const wishes = useMemo(() => ({ screen: { way: "screen", limit: 0, split: false }, same: { way: "same", limit: 0, split: false }, ...(limit === undefined ? {} : { form: { way: "form", limit, split } }) }) as Partial<Record<Way, Want>>, [limit, split]);
  const want = wishes[way], work = useSmaller(pdfs, [want, wishes.screen, wishes.same, wishes.form].filter((wish) => !!wish));
  const planOf = (item: One, wish: Want | undefined) => wish && work.plan(item.path, wish);
  const usable = work.all.filter((item) => !item.problem), waiting = !!want && usable.some((item) => !planOf(item, want)), known = usable.flatMap((item) => { const plan = planOf(item, want); return plan ? [{ item, plan }] : []; });
  const going = known.flatMap(({ item, plan }) => { const good = made(plan); return good && item.book ? [{ item, plan: good, book: item.book }] : []; }), [first] = going;
  const counted = waiting || !going.length ? usable : going.map(({ item }) => item), before = counted.reduce((n, item) => n + item.size, 0), after = going.reduce((n, { plan }) => n + plan.size, 0);

  // The page that is compared first, small: it says what the button leads to.
  const worst = one && first?.plan.worst !== undefined ? { book: first.book, page: first.plan.worst } : undefined, littleKey = worst ? String(worst.page) : "";
  useEffect(() => {
    if (!worst) return;
    let live = true;
    looker.little(worst.book, worst.page).then((url) => { if (live) setLittle({ key: littleKey, url }); }, () => {});
    return () => { live = false; };
    // biome-ignore lint/correctness/useExhaustiveDependencies: `worst` is made anew each time it is drawn; its page and its book say when it differs
  }, [worst?.book, littleKey, looker]);

  const compare = going.find(({ item }) => item.path === compared);
  if (compare && want) return <ComparePages key={`${compare.item.path} ${wantKey(want)}`} book={compare.book} name={compare.item.name} want={want} plan={compare.plan} looker={looker} onBack={() => setCompared(undefined)} onClose={onClose} />;

  const only = work.all[0], done = !waiting && usable.length > 0 && !!want, nothing = done && !going.length, total = going.reduce((n, { plan }) => n + (plan.parts ? plan.files ?? 1 : 1), 0);
  const save = () => {
    if (!want || waiting || !going.length) return;
    setRefused(onMake(going.length, (watch) => runSmaller(going.map(({ item, book }) => ({ path: item.path, size: item.size, make: (go, far) => book.make(want, go, far) })), { save: savePdf, drop: api.trashItem }, watch, want.limit)) ?? "");
  };
  const said = (): ComponentChildren => {
    if (!usable.length) return <p>None of them can be made smaller</p>;
    if (!want) return <p>Type a size to stay under</p>;
    if (waiting) return <><p>{roughly(before)} becomes…</p><p class="ready-note" aria-hidden="true">{work.doing ? `${work.doing.words}…` : "Weighing the copy…"}</p></>;
    if (nothing) {
      const fits = known.every(({ plan }) => plan.kind === "small" && plan.fits), it = one ? "It is" : "They are";
      return fits ? <><p><strong>{it} under {megabytes(want.limit)} already</strong></p><p class="ready-note">{one ? `${roughly(before)}. Send it as it is.` : "Send them as they are."}</p></>
        : <><p><strong>{it} as small as {one ? "it gets" : "they get"}{way === "same" ? " with nothing lost" : ""}</strong></p><p class="ready-note">{way === "same" ? "Files found nothing to take out. No copy is made." : "A copy would hardly weigh less, so none is made."}</p></>;
    }
    const plan = one ? first?.plan : undefined;
    return <><p>{roughly(before)} becomes <strong>{plan?.parts ? `${plan.files} files under ${megabytes(want.limit)}` : roughly(after)}</strong></p>
      <p class="ready-note">{[one ? plural(first?.book.pages ?? 1, "page") : `${plural(going.length, "copy", "copies")}${way === "form" ? `, each under ${megabytes(want.limit)}` : ""}`, going.every(({ plan: made }) => made.same) && "nothing you can see changes"].filter(Boolean).join(" · ")}</p></>;
  };

  const over = known.filter(({ plan }) => made(plan)?.over), tight = one && want?.way === "form" ? made(over[0]?.plan) : undefined;
  const facts = first && one ? notes({ signed: first.book.signed, archive: first.book.archive, plan: first.plan, pages: first.book.pages }) : [], lines = one ? only?.book?.lines ?? [] : [];
  const name = first && smallerName(first.item.path, first.plan.parts ? { at: 1, of: first.plan.files ?? 2 } : undefined);

  if (one && only?.problem) return <Sheet title="Make this PDF smaller" width={600} scrim onClose={onClose} footer={<Button onClick={onClose}>Close</Button>}>
    <EmptyPanel kind="error" icon={only.problem.startsWith("It is locked") ? "lock" : "warn"} title={`“${only.name}” can't be made smaller`} body={only.problem} />
  </Sheet>;

  const footer = nothing || !usable.length ? <Button onClick={onClose}>Close</Button> : <>
    <span class="ready-where">{!one ? "They go beside the originals" : name ? <>Goes beside the original, as “{name}”{first.plan.parts ? " and so on" : ""}</> : "Goes beside the original"}</span>
    <Button kind="primary" disabled={!want || waiting} onClick={save}>{waiting || total === 1 || !total ? "Save a smaller copy" : first?.plan.parts && one ? `Save ${total} files` : `Save ${total} smaller copies`}</Button>
  </>;

  return <Sheet title={one ? "Make this PDF smaller" : `Make ${pdfs.length} PDFs smaller`} sub={one ? "Makes a copy. Your original stays as it is." : "Makes copies. Your originals stay as they are."} width={600} scrim onClose={onClose} footer={footer}>
    {refused && <Banner tone="danger" role="alert" dismissLabel="Dismiss message" onDismiss={() => setRefused("")}>{refused}</Banner>}
    <div class="ready-total" role="status" aria-atomic="true">
      {said()}
      {want && usable.length > 0 && !nothing && (waiting ? <ProgressLine value={work.doing?.share} label="Working out the sizes" color="var(--ink2)" /> : <span class="ready-bar" aria-hidden="true"><i style={{ transform: `scaleX(${Math.min(1, Math.max(0.01, after / Math.max(1, before)))})` }} /></span>)}
    </div>
    {usable.length > 0 && <fieldset class="ready-ways"><legend class="sr-only">What is it for?</legend>
      {WAYS.map((choice) => {
        const wish = wishes[choice.way], plan = one && only && !only.problem ? planOf(only, wish) : undefined, good = made(plan);
        return <div key={choice.way} class="ready-way smaller-way">
          <Radio name="smaller-way" checked={way === choice.way} onChange={() => setWay(choice.way)} label={choice.label} sub={choice.sub} />
          {one && <span class="smaller-size num">{good ? good.parts ? plural(good.files ?? 2, "file") : roughly(good.size) : plan ? plan.kind === "small" && plan.fits ? `Under ${megabytes(limit ?? 0)} already` : "Nothing to gain" : ""}</span>}
          {choice.way === "form" && way === "form" && <div class="ready-limit">
            <Segmented kind="choice" label="Size to stay under" value={size} onChange={(value) => { setSize(value); setSplit(false); }} items={[...SIZES.map((value) => ({ value, label: `${value} MB` })), { value: "other" as const, label: "Other" }]} />
            {size === "other" && <NumberField ariaLabel="Size to stay under, in megabytes" value={typed} onInput={(value) => { setTyped(value); setSplit(false); }} min={0.05} max={100} step={0.1} unit="MB" placeholder="0.5" error={typed !== null && limit === undefined ? "From 0.05 to 100 MB" : undefined} />}
          </div>}
        </div>;
      })}
    </fieldset>}

    {tight && want && <div class="smaller-over" role="note">
      <Icon name={tight.parts ? "split" : "warn"} size={15} />
      <span><b>{tight.parts ? `${tight.files} files instead of one` : `One file can't go under ${megabytes(want.limit)}`}</b><small>{tight.parts ? "Send them one after the other. All pages are in them, in order." : `${roughly(tight.size)} is the smallest that can still be read.`}</small></span>
      {tight.files && <Button size="sm" onClick={() => setSplit(!split)}>{tight.parts ? "Keep one file" : `Split into ${tight.files} files`}</Button>}
    </div>}
    {!one && over.length > 0 && want && <p class="smaller-problem"><Icon name="warn" size={15} />{`${plural(over.length, "PDF")} can't go under ${megabytes(want.limit)} and still be read. ${over.length === 1 ? "It becomes" : "They become"} as small as can be.`}</p>}

    {worst && first && <button type="button" class="ready-row smaller-compare" onClick={() => setCompared(first.item.path)}>
      <span class="ready-pic smaller-page" aria-hidden="true">{little && little.key === littleKey ? <img src={little.url} alt="" draggable={false} /> : <Icon name="doc" size={18} />}</span>
      <span class="ready-what"><span class="ready-name">Compare before and after</span><span class="ready-fact">{first.book.pages > 1 ? `Opens page ${worst.page + 1}, which changes the most.` : "Look closely before you send it."}</span></span>
      <Icon name="right" size={14} />
    </button>}

    {facts.length > 0 && <ul class="smaller-notes">{facts.map((fact) => <li key={fact}><Icon name="info" size={14} /><span>{fact}</span></li>)}</ul>}

    {lines.length > 0 && <section class="ready-told" aria-label="What makes it heavy">
      <h3>What makes it heavy</h3>
      <ul>{lines.map(({ icon, line, more: detail }) => <li key={icon}><Icon name={icon} size={15} /><span><b>{line}</b>{detail && <small>{detail}</small>}</span></li>)}</ul>
    </section>}

    {!one && <section class="ready-list" aria-label="The PDFs"><ul>{work.all.map((item) => {
      const plan = planOf(item, want), good = made(plan), body = <>
        <span class="ready-pic" aria-hidden="true"><Icon name="doc" size={18} /></span>
        <span class="ready-what"><span class="ready-name" title={item.path}>{item.name}</span>{item.problem ? <span class="ready-problem"><Icon name="warn" size={12} />{item.problem}</span> : <span class="ready-fact">{plan?.kind === "small" ? plan.fits ? "Under the size already, no copy is made" : "As small as it gets, no copy is made" : item.book ? plural(item.book.pages, "page") : "Waiting"}</span>}</span>
        {!item.problem && <span class="ready-sizes num">{good ? <><span class="sr-only">{roughly(item.size)} becomes </span><strong>{roughly(good.size)}</strong><span aria-hidden="true">{roughly(item.size)}</span></> : <span>{roughly(item.size)}</span>}</span>}
      </>;
      return <li key={item.path}>{good && good.worst !== undefined ? <button type="button" class="ready-row" onClick={() => setCompared(item.path)}>{body}<span class="sr-only">Compare before and after</span><Icon name="right" size={14} /></button> : <div class="ready-row">{body}</div>}</li>;
    })}</ul>{more > 0 && <p class="ready-note">{plural(more, "more PDF")} left out. Files takes up to {MOST_PDFS} at once.</p>}</section>}
  </Sheet>;
}
