// Pictures ready to send (Labs): what the pictures weigh now and after, what they give away, and one button that makes the copies.
import type { ComponentChildren } from "preact";
import { useEffect, useMemo, useRef, useState } from "preact/hooks";
import { Banner, Button, Checkbox, Disclosure, Icon, NumberField, ProgressLine, Radio, Segmented, Select, Sheet, useMakesRoom } from "@mini/kit";
import { formatBytes } from "../core";
import { ComparePicture } from "./ComparePicture";
import type { OutKind, Want, Way } from "./make";
import { becameWords, copyName, countUp, limitOf, MEGABYTE, MOST_PICTURES, plural, READY_FOLDER, roughly, WAYS } from "./plan";
import { givenAway, together, toldOf, whenWords, type Says } from "./says";
import { writesWebp } from "./studio";
import { useWork, type Chosen } from "./useWork";
import type { ReadyItem } from "./run";
import "./sendready.css";

const SIZES = ["1", "2", "5"] as const;

/** A small picture of the original, or a sign for one Mini can't draw. */
function Thumb({ url, whole }: { url?: string; whole: boolean }) {
  const [broken, setBroken] = useState(false);
  return <span class={`ready-pic${whole ? " whole" : ""}`} aria-hidden="true">{url && !broken ? <img src={url} alt="" draggable={false} decoding="async" onError={() => setBroken(true)} /> : <Icon name="image" size={18} />}</span>;
}

export function ReadySheet({ pictures, more, onMake, onClose }: {
  pictures: readonly Chosen[];
  /** Pictures beyond the most Files takes at once. */
  more: number;
  /** Start the job. Answers why it could not start, in words, or nothing. */
  onMake: (items: ReadyItem[]) => string | undefined;
  onClose: () => void;
}) {
  const [way, setWay] = useState<Way>("message");
  const [size, setSize] = useState<(typeof SIZES)[number] | "other">("2");
  const [typed, setTyped] = useState<number | null>(null);
  const [keepDate, setKeepDate] = useState(false);
  const [kind, setKind] = useState<"auto" | OutKind>("auto");
  const [longest, setLongest] = useState<number | null>(null);
  const [leftOut, setLeftOut] = useState<ReadonlySet<string>>(new Set());
  const [compared, setCompared] = useState<string>();
  const [refused, setRefused] = useState("");
  const [webp, setWebp] = useState(false);
  const options = useRef<HTMLDivElement>(null), ways = useRef<HTMLFieldSetElement>(null);
  useMakesRoom(ways, way === "form" ? "limit" : "", ".ready-limit");
  useEffect(() => { let live = true; void writesWebp().then((can) => { if (live) setWebp(can); }); return () => { live = false; }; }, []);

  const limit = size === "other" ? limitOf(typed) : Number(size) * MEGABYTE, side = longest !== null && longest >= 100 && longest <= 16_000 ? Math.round(longest) : undefined;
  const want = useMemo((): Want | undefined => way === "form" && limit === undefined ? undefined : { way, limit: limit ?? 0, keepDate, kind, ...(side ? { longest: side } : {}) }, [way, limit, keepDate, kind, side]);
  const work = useWork(pictures, want, leftOut), one = pictures.length === 1;
  const included = pictures.filter(({ path }) => !leftOut.has(path));
  const known = included.map((picture) => ({ ...picture, outcome: work.outcomes.get(picture.path) }));
  const sum = countUp(known), looking = work.looked < pictures.length;
  const said = included.flatMap(({ path }) => { const says = work.says.get(path); return says && !("problem" in says) ? [says] : []; });
  const told = looking ? [] : together(said), dated = keepDate && said.some(({ when }) => when);
  // Nothing to make: each one is as small as it gets, and says nothing.
  const ready = !sum.waiting && sum.copies > 0 && sum.same === sum.copies, copies = sum.copies + sum.waiting;

  const compare = compared === undefined ? undefined : known.find(({ path }) => path === compared);
  const outcome = compare?.outcome;
  if (compare && outcome && "made" in outcome) {
    const others = known.filter((picture) => picture.outcome && "made" in picture.outcome), at = others.indexOf(compare), says = work.says.get(compare.path);
    const step = (by: number) => { const next = others[at + by]; return next && (() => setCompared(next.path)); };
    return <ComparePicture key={`${compare.path} ${outcome.made.size}`} picture={compare} made={outcome.made} said={says && !("problem" in says) ? toldOf(says) : ""} dated={dated}
      original={() => work.original(compare)} copy={async () => (await work.copy(compare)).bytes} place={others.length > 1 ? `${at + 1} of ${others.length}` : ""}
      onBack={() => setCompared(undefined)} onClose={onClose} onBefore={step(-1)} onNext={step(1)} />;
  }

  const row = (picture: (typeof known)[number] | Chosen) => {
    const { path, name } = picture, out = leftOut.has(path), result = "outcome" in picture ? picture.outcome : undefined, says = work.says.get(path);
    const facts = says && !("problem" in says) ? factsOf(says) : undefined, made = result && "made" in result ? result.made : undefined, problem = result && "problem" in result ? result.problem : says && "problem" in says ? says.problem : "";
    const became = made && !out ? becameWords(made, way, says && !("problem" in says) ? Math.max(says.w ?? 0, says.h ?? 0) : 0) : "", after = made && formatBytes(made.size), before = formatBytes(picture.size);
    const body = <>
      <Thumb url={work.thumbs.get(path)} whole={!!says && !("problem" in says) && says.kind === "png"} />
      <span class="ready-what">
        <span class="ready-name" title={path}>{name}</span>
        {problem ? <span class="ready-problem"><Icon name="warn" size={12} />{problem}</span> : <>
          <span class="ready-fact">{facts ?? "Looking inside…"}</span>
          {became && <span class="ready-fact">{became}</span>}
        </>}
      </span>
      {!out && !problem && <span class="ready-sizes num">{after ? <><span class="sr-only">{before} becomes </span><strong>{after}</strong>{after !== before && <span aria-hidden="true">{before}</span>}</> : <span>{before}</span>}</span>}
    </>;
    return <li key={path} class={out ? "out" : undefined}>
      {!one && <Checkbox checked={!out} onChange={(on) => setLeftOut((before) => { const next = new Set(before); if (on) next.delete(path); else next.add(path); return next; })} label={<span class="sr-only">{`Include ${name}`}</span>} />}
      {made && made.how !== "same" ? <button type="button" class="ready-row" onClick={() => setCompared(path)}>{body}<span class="sr-only">Compare with the original</span><Icon name="right" size={14} /></button> : <div class="ready-row">{body}</div>}
    </li>;
  };

  const going = known.filter(({ outcome: result }) => !result || "made" in result), [first] = going, single = first?.outcome;
  const make = () => setRefused(onMake(going.map((picture) => ({ path: picture.path, size: picture.size, make: () => work.copy(picture) }))) ?? "");
  const footer: ComponentChildren = ready ? <Button onClick={onClose}>Close</Button> : <>
    <span class="ready-where">{going.length === 1 ? first && single && "made" in single ? <>Goes beside the original, as “{copyName(first.path, single.made.kind, true)}”</> : "Goes beside the original" : <>They go to a new folder, “{READY_FOLDER}”</>}</span>
    <Button kind="primary" disabled={!want || looking || !copies} onClick={make}>{copies === 1 ? "Make a copy" : `Make ${copies} copies`}</Button>
  </>;

  const before = known.reduce((n, picture) => n + (picture.outcome && "problem" in picture.outcome ? 0 : picture.size), 0);
  return <Sheet title={one ? "Get this picture ready to send" : `Get ${pictures.length} pictures ready to send`} sub={one ? "Makes a copy. Your original stays as it is." : "Makes copies. Your originals stay as they are."} width={600} scrim onClose={onClose} footer={footer}>
    {refused && <Banner tone="danger" role="alert" dismissLabel="Dismiss message" onDismiss={() => setRefused("")}>{refused}</Banner>}
    <div class="ready-total" role="status" aria-atomic="true">
      {!included.length ? <p>No pictures chosen</p> : ready ? <><p><strong>Ready as {copies === 1 ? "it is" : "they are"}</strong></p><p class="ready-note">{roughly(before)}, and {copies === 1 ? "it says" : "they say"} nothing about you. Send {copies === 1 ? "the original" : "the originals"}.</p></>
        : !want ? <p>Type a size to stay under</p>
        : sum.waiting ? <><p>{roughly(before)} becomes…</p><p class="ready-note" aria-hidden="true">{looking ? `Looking inside ${Math.min(work.looked + 1, pictures.length)} of ${pictures.length}` : `Working out ${Math.min(copies - sum.waiting + 1, copies)} of ${copies}`}</p></>
        : !copies ? <p>No copy can be made this way</p>
        : <><p>{roughly(sum.before)} becomes <strong>{roughly(sum.after)}</strong></p>
          <p class="ready-note">{[one ? "One copy" : plural(copies, "copy", "copies"), way === "form" && copies > 1 && `each under ${(want.limit / MEGABYTE).toLocaleString()} MB`, sum.left > 0 && `${plural(sum.left, "picture")} without one`].filter(Boolean).join(" · ")}</p></>}
      {included.length > 0 && !ready && want && copies > 0 && (sum.waiting ? <ProgressLine value={looking ? undefined : (copies - sum.waiting) / copies} label="Working out the sizes" color="var(--ink2)" />
        : <span class="ready-bar" aria-hidden="true"><i style={{ transform: `scaleX(${Math.min(1, Math.max(0.01, sum.after / Math.max(1, sum.before)))})` }} /></span>)}
    </div>

    <fieldset ref={ways} class="ready-ways"><legend class="sr-only">What are they for?</legend>
      {WAYS.map((choice) => <div key={choice.way} class="ready-way">
        <Radio name="ready-way" checked={way === choice.way} onChange={() => setWay(choice.way)} label={choice.label} sub={choice.sub} />
        {choice.way === "form" && way === "form" && <div class="ready-limit">
          <Segmented kind="choice" label="Size to stay under" value={size} onChange={setSize} items={[...SIZES.map((value) => ({ value, label: `${value} MB` })), { value: "other" as const, label: "Other" }]} />
          {size === "other" && <NumberField ariaLabel="Size to stay under, in megabytes" value={typed} onInput={setTyped} min={0.05} max={100} step={0.1} unit="MB" placeholder="0.5" error={typed !== null && limit === undefined ? "From 0.05 to 100 MB" : undefined} />}
        </div>}
      </div>)}
    </fieldset>

    {told.length > 0 && <section class="ready-told" aria-label="What they give away">
      <h3>{one ? "What it gives away" : "What they give away"}</h3>
      <ul>{told.map(({ icon, line, more: detail, strong }) => <li key={line} class={strong ? "strong" : undefined}><Icon name={icon} size={15} /><span><b>{line}</b>{detail && <small>{detail}</small>}</span></li>)}</ul>
      <p class="ready-out"><Icon name="check" size={15} />{dated ? "All taken out of the copies, except the date." : one ? "All taken out of the copy." : "All taken out of every copy."}</p>
    </section>}

    <section class="ready-list" aria-label={one ? "The picture" : "The pictures"}>
      <ul>{pictures.map((picture) => row(known.find(({ path }) => path === picture.path) ?? picture))}</ul>
      {more > 0 && <p class="ready-note">{plural(more, "more picture")} left out. Files takes up to {MOST_PICTURES} at once.</p>}
    </section>

    <Disclosure title="More options" onToggle={(open) => { if (open) requestAnimationFrame(() => options.current?.scrollIntoView?.({ block: "end", behavior: "smooth" })); }}>
      <div class="ready-more" ref={options}>
        <Checkbox checked={keepDate} onChange={setKeepDate} label="Keep the date" sub="The copies still say when each photo was taken, and nothing else." />
        {way !== "private" && <div class="ready-pair">
          <Select label="Kind of file" value={kind} onChange={setKind} options={[{ value: "auto", label: "Automatic" }, { value: "jpeg", label: "JPEG" }, { value: "png", label: "PNG" }, ...(webp ? [{ value: "webp" as const, label: "WebP" }] : [])]} />
          <NumberField label="Longest side" value={longest} onInput={setLongest} min={100} max={16_000} step={100} unit="px" placeholder={way === "message" ? "1600" : "Any"} error={longest !== null && !side ? "From 100 to 16,000" : undefined} />
        </div>}
      </div>
    </Disclosure>
  </Sheet>;
}

/** The quiet line of a row: that it says where, which phone, and when. */
function factsOf(says: Says): ComponentChildren {
  const [first] = givenAway(says), rest = [says.camera?.name, says.when && whenWords(says.when)].filter(Boolean).join(" · ");
  if (says.place && rest) return <>Says where it was taken<i> · </i><span>{rest}</span></>;
  return says.place ? "Says where it was taken" : rest || first || "Says nothing about you";
}
