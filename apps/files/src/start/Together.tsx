// The start page (Labs): what the other parts of Files keep that belong here while they are on: collections (collections/), and what the
// folder rules did lately (rules/).
import { Icon, KindTile, LinkButton } from "@mini/kit";
import { relativeTime } from "../core";
import type { Clock } from "../finder/dates";
import { Cover } from "../collections/Cover";
import type { Collections } from "../collections/useCollections";
import { placeWords, runWords } from "../rules/model";
import type { Rules } from "../rules/useRules";
import { plural } from "./model";
import { Part } from "./StartPage";

const MOST = 8;
export function CollectionsPart({ of }: { of: NonNullable<Collections["home"]> }) {
  return <Part id="collections" title="Collections" wide action={of.list.length > 0 && <LinkButton onClick={() => of.open()}>All collections</LinkButton>}>
    <ul class="start-pins">
      {of.list.slice(0, MOST).map((c) => { const { count, shown } = of.faceOf(c); return <li key={c.id} class="start-pin"><button type="button" class="start-pin-open" onClick={() => of.open(c)}>
        <Cover colour={c.colour} icon={c.icon} shown={shown} size="tile" />
        <span class="start-line-words"><bdi>{c.name}</bdi><span>{count ? plural(count, "item") : "Empty"}{c.rules ? ", fills itself" : ""}</span></span></button></li>; })}
      {of.list.length < 4 && <li class="start-pin"><button type="button" class="start-pin-open" aria-haspopup="dialog" onClick={of.make}><span class="start-more-tile"><Icon name="plus" size={18} /></span>
        <span class="start-line-words"><bdi>New collection</bdi><span>Files from any folder</span></span></button></li>}
    </ul>
  </Part>;
}

export function RulesPart({ of, clock }: { of: NonNullable<Rules["home"]>; clock: Clock }) {
  return <Part id="rules" title="Sorted by rules" action={<LinkButton onClick={() => of.open("all")}>All rules</LinkButton>}>
    <div class="start-card">
      {of.resting > 0 && <button type="button" class="start-line" onClick={() => of.open("all")}><KindTile icon="warn" tone="orange" /><span class="start-line-words"><bdi>{plural(of.resting, "rule rests", "rules rest")}</bdi><span>It did not work three times</span></span></button>}
      {of.runs.slice(0, 3).map((run) => <button key={run.id} type="button" class="start-line" onClick={() => of.open("did")}><KindTile icon="wand" tone="violet" />
        <span class="start-line-words"><bdi>{runWords({ entries: run.entries.filter((e) => !e.undone) })}</bdi><span>In {placeWords(run.folder)}</span></span><span class="start-line-end">{relativeTime(run.at, clock.now)}</span></button>)}
      {!of.runs.length && !of.resting && <button type="button" class="start-line" onClick={() => of.open("all")}><KindTile icon="wand" tone="violet" />
        <span class="start-line-words"><bdi>{of.on ? `${plural(of.on, "rule")} on` : "Every rule is off"}</bdi><span>{of.on ? `Waiting for new files in ${plural(of.folders, "folder")}` : "New files stay where they arrive"}</span></span></button>}
    </div>
  </Part>;
}
