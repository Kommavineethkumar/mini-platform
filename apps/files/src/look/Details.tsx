// Quick look and details (Labs): the facts, for one file, a folder, or several picked things. The same in the panel beside the list and
// beside the large view.
import type { ComponentChildren, JSX } from "preact";
import { useState } from "preact/hooks";
import { Button, Icon, IconSwapButton, Spinner } from "@mini/kit";
import { copyText } from "../copyText";
import { fileIcon, fileTone, formatBytes } from "../core";
import { MAX_PICTURE_BYTES } from "../previews/pictures";
import { Checksum } from "./Checksum";
import type { Counted, Dated } from "./count";
import { firstFacts } from "./facts";
import { GROUPS, kindWords, nameOf, sortOf, type LookItem } from "./item";
import { idOf, useCount, useFileFacts } from "./useFacts";
import { usePic } from "./usePic";
import { count, dateWords, factsText, placeWords, plural, sizeFact, type Fact, type FactGroup } from "./words";
import { relativeTime } from "../core";

export type Target = { kind: "one"; item: LookItem } | { kind: "many"; items: LookItem[] };
export interface DetailsProps {
  target: Target;
  workspace: string | undefined;
  /** Show a file that is named in the facts, in the list. */ show?: (path: string) => void;
  /** Open "About this file", where that is on and can say something of this one. */ about?: () => void;
  /** Beside the large view the picture and the name are there already. */ plain?: boolean;
}

/** The mark of a file: a small picture of it, or its kind's own. */
export function Mark({ item, size = 40, draw = true }: { item: LookItem; size?: number; draw?: boolean }): JSX.Element {
  const pic = usePic(draw && sortOf(item) === "picture" && item.size <= MAX_PICTURE_BYTES && !item.blocked ? item : undefined, { small: true });
  const file = { kind: item.kind, name: nameOf(item.path) };
  return <span class={`look-mark tone-${item.blocked ? "blocked" : fileTone(file)}`} data-kind={sortOf(item)} style={{ "--mark": `${size}px` }} aria-hidden="true">
    {pic.kind === "ready" ? <img src={pic.url} alt="" draggable={false} decoding="async" /> : <Icon name={item.blocked ? "lock" : fileIcon(file)} size={Math.round(size * 0.46)} />}</span>;
}

function FactRow({ fact, children }: { fact: Fact; children?: ComponentChildren }) {
  return <div class="look-fact"><dt>{fact.label}</dt>
    <dd><span class="look-value">{children ?? fact.value}{fact.sub && <small>{fact.sub}</small>}</span>
      <IconSwapButton icon="copy" activeIcon="check" label={`Copy ${fact.label.toLowerCase()}`} activeLabel="Copied" size={13} onClick={() => copyText(fact.copy ?? fact.value)} /></dd></div>;
}
const Rows = ({ groups }: { groups: readonly FactGroup[] }) => <>{groups.map((group, i) => <section key={group.key} class="look-group" aria-label={group.title}>
  {i > 0 && <h3>{group.title}</h3>}<dl>{group.facts.map((fact) => <FactRow key={fact.key} fact={fact} />)}</dl></section>)}</>;

function Kinds({ now }: { now: Counted }) {
  if (!now.files) return null;
  return <section class="look-group" aria-label="What kinds">
    <h3>What kinds</h3>
    <div class="look-bar" aria-hidden="true">{now.parts.map((part) => <i key={part.group} data-group={part.group} style={{ flexGrow: part.files }} />)}</div>
    <ul class="look-kinds">{now.parts.map((part) => <li key={part.group}><i data-group={part.group} aria-hidden="true" /><span>{GROUPS[part.group].many}</span><b>{count(part.files)}</b><small>{formatBytes(part.bytes)}</small></li>)}</ul>
  </section>;
}

const datedFact = (key: string, label: string, at: Dated): Fact => ({ key, label, value: dateWords(at.at), sub: nameOf(at.path), copy: `${dateWords(at.at)}, ${at.path}` });
function countGroups(now: Counted, several: boolean): FactGroup[] {
  return [{ key: "all", title: "In all", facts: [
    { key: "files", label: "Files", value: count(now.files) }, ...(now.folders ? [{ key: "folders", label: "Folders", value: count(now.folders) }] : []), { ...sizeFact(now.bytes), label: "Total size" },
    ...(now.newest ? [datedFact("newest", several ? "Newest" : "Newest change", now.newest)] : []), ...(several && now.oldest && now.files > 1 ? [datedFact("oldest", "Oldest", now.oldest)] : []),
    ...(now.biggest && now.files > 1 ? [{ key: "biggest", label: "Biggest file", value: formatBytes(now.biggest.bytes), sub: nameOf(now.biggest.path), copy: `${now.biggest.path}, ${formatBytes(now.biggest.bytes)}` }] : []),
  ] }];
}

/** What was counted, and until it has been: how far it is, with the way to end it. */
function Sum({ items, several, first = [], show }: { items: readonly LookItem[]; several: boolean; first?: FactGroup[]; show?: (path: string) => void }) {
  const { now, done, failed, stop, again } = useCount(items), groups = now ? countGroups(now, several) : [];
  const places: Record<string, string | undefined> = { newest: now?.newest?.path, oldest: now?.oldest?.path, biggest: now?.biggest?.path };
  return <>
    <Rows groups={first} />
    {failed && <div class="look-note warn" role="alert"><p>{failed}</p><Button size="sm" onClick={again}>Try again</Button></div>}
    {!done && <div class="look-counting" role="status"><Spinner label="" /><span>Counting…</span><Button size="sm" onClick={stop}>Stop</Button></div>}
    {groups.map((group) => <section key={group.key} class="look-group" aria-label={group.title}><dl aria-busy={!done || undefined}>{group.facts.map((fact) => {
      const path = places[fact.key];
      return <FactRow key={fact.key} fact={path && show ? { ...fact, sub: undefined } : fact}>{path && show ? <>{fact.value}<button type="button" class="look-go" title={path} onClick={() => show(path)}>{fact.sub}</button></> : undefined}</FactRow>;
    })}</dl></section>)}
    {now && <Kinds now={now} />}
    {done && now?.ended && <p class="look-note warn"><Icon name="warn" size={13} />{now.ended}</p>}
    {done && now?.leftOut && <p class="look-note">{now.leftOut}</p>}
    {done && now && <CopyAll name={several ? plural(items.length, "picked item") : nameOf(items[0]?.path ?? "")} groups={[...first, ...groups, ...(now.files ? [{ key: "kinds", title: "", facts: now.parts.map((p) => ({ key: p.group, label: GROUPS[p.group].many, value: `${count(p.files)}, ${formatBytes(p.bytes)}` })) }] : [])]} />}
  </>;
}
function CopyAll({ name, groups }: { name: string; groups: readonly FactGroup[] }) {
  const [said, setSaid] = useState("");
  return <p class="look-all"><Button size="sm" kind="ghost" icon="copy" onClick={() => void copyText(factsText(name, groups)).then((ok) => { setSaid(ok ? "Copied." : "Files could not copy it."); setTimeout(() => setSaid(""), 2500); })}>Copy all details</Button><span role="status">{said}</span></p>;
}

function OneFile({ item, workspace, about, plain }: { item: LookItem; workspace: string | undefined; about?: () => void; plain?: boolean }) {
  const facts = useFileFacts(item);
  if (!facts) return null;
  return <>
    {!plain && <Head item={facts.item} />}
    {item.blocked && <p class="look-note warn"><Icon name="lock" size={13} />{item.blockReason ?? "Files keeps this one closed."}</p>}
    <Rows groups={facts.groups} />
    {facts.reading && <div class="look-counting" role="status"><Spinner label="" /><span>Reading the rest…</span></div>}
    {facts.failed && <p class="look-note warn" role="alert"><Icon name="warn" size={13} />{facts.failed}</p>}
    {!facts.reading && <CopyAll name={nameOf(item.path)} groups={facts.groups} />}
    {item.kind === "file" && !item.blocked && <Checksum key={idOf(facts.item)} item={facts.item} workspace={workspace} />}
    {about && <section class="look-about"><Button size="sm" icon="info" onClick={about}>About this file</Button><span>Where it came from and what uses it</span></section>}
  </>;
}
function Head({ item }: { item: LookItem }) {
  return <header class="look-top"><Mark item={item} size={52} /><div><strong>{nameOf(item.path)}</strong><span>{[kindWords(item), item.kind === "file" ? formatBytes(item.size) : relativeTime(item.mtime) ? `Changed ${relativeTime(item.mtime)}` : ""].filter(Boolean).join(" · ")}</span></div></header>;
}

export function Details({ target, workspace, show, about, plain }: DetailsProps): JSX.Element {
  if (target.kind === "many") {
    const { items } = target, places = new Set(items.map((item) => placeWords(item.path)));
    return <div class="look-details">
      {!plain && <header class="look-top"><span class="look-pile" aria-hidden="true">{items.slice(0, 3).map((item) => <Mark key={item.path} item={item} size={44} />)}</span><div><strong>{plural(items.length, "thing")} picked</strong><span>{places.size === 1 ? `In ${[...places][0]}` : `In ${plural(places.size, "folder")}`}</span></div></header>}
      <Sum items={items} several show={show} />
    </div>;
  }
  const { item } = target;
  if (item.kind === "dir") return <div class="look-details">{!plain && <Head item={item} />}<Sum items={[item]} several={false} first={[firstFacts(item)]} show={show} /></div>;
  return <div class="look-details"><OneFile key={item.path} item={item} workspace={workspace} about={about} plain={plain} /></div>;
}
