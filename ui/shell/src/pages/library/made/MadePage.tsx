// "Made in <workspace>": the apps this team made, in one place (`library {made: "all"}`), and one of them as a page (`{made: <package id>}`).
// Ready to use: every app shared in the workspace or project on screen, one's own and added ones too. In the making: what people show the team
// from Builder. Add, Update and Open are the Library's own; this page adds no second way to install.
import type { ComponentChildren } from "preact";
import { useEffect, useLayoutEffect, useRef, useState } from "preact/hooks";
import { Button, Empty, Field, ago } from "@mini/kit";
import type { CollabScope } from "@mini/types";
import { builderInstalled, makeAppInBuilder, openTeamAppInBuilder } from "../../../state/builderHook";
import { openApp } from "../../../state/launcher";
import { useProjectApps } from "../../../state/projectApps";
import { projectsWith } from "../../../state/projectAppsModel";
import { placeName } from "../../../state/teamShelf";
import { AppIcon } from "../../common/ui";
import type { PageActs } from "../collections/CollectionPage";
import type { CollectionsHere } from "../collections/useHere";
import { entryByline } from "../logic";
import { RetiredApps } from "../RetiredApps";
import { GroupButton, ReadyApps } from "./ByProject";
import { madeHere, madeRetired, matchesMade, type MadeApp, type MadeDraft } from "./model";
import { RetiredNote } from "./Keeper";
import { cardLine, PARTS } from "./parts";
import { Sealed } from "./Sealed";
import { useDrafts } from "./useDrafts";
import { useRetired } from "./useRetired";
import "./made.css";

type Common = Pick<PageActs, "onDetails" | "onGet" | "onUpdate"> & {
  scope: CollabScope; around: CollectionsHere;
  /** The catalogue has not answered yet. */
  loading: boolean;
  onOpen: (id: string) => void; onAll: () => void; onBack: () => void;
};
/** From this many on, a list is worth searching. */
const SEARCH_FROM = 9;

/** The heading of a page that just came: read out, and where the keyboard starts. `from`: the card the person comes back from, which has it instead. */
function Title({ children, from }: { children: ComponentChildren; from?: string }) {
  const at = useRef<HTMLHeadingElement>(null);
  useLayoutEffect(() => {
    const card = from && at.current?.closest(".made-page")?.querySelector<HTMLElement>(`[data-made="${CSS.escape(from)}"] .made-card-n`);
    if (card) card.focus(); else at.current?.focus({ preventScroll: true });
  }, []);
  return <h1 ref={at} tabIndex={-1}>{children}</h1>;
}
const Back = ({ text, onClick }: { text: string; onClick: () => void }) => <div class="made-back"><Button size="sm" kind="ghost" icon="left" onClick={onClick}>{text}</Button></div>;
const Icon = ({ app, size }: { app: MadeApp; size: number }) => <AppIcon icon={app.entry.icon} appId={app.member.app ? app.id : undefined} packId={app.id} name={app.name} category={app.entry.category} size={size} />;

const canOpen = (here: MadeApp["member"]["app"]) => Boolean(here?.enabled && here.manifest.views?.length);

/** The one thing to do with an app now. Nothing when it can't be had: its line says why. */
function MainButton({ app, primary, onGet, onUpdate }: { app: MadeApp; primary?: boolean } & Pick<Common, "onGet" | "onUpdate">) {
  const { state, alone, app: here } = app.member, look = primary ? { kind: "primary" as const } : { size: "sm" as const };
  if (state === "update") return <Button {...look} label={`Update ${app.name}`} onClick={() => onUpdate(app.entry)}>Update</Button>;
  if (state === "add" || alone) return <Button {...look} label={`Add ${app.name}`} onClick={() => onGet(app.entry)}>{alone ? "Add anyway" : "Add"}</Button>;
  if (here && canOpen(here)) return <Button {...look} label={`Open ${app.name}`} onClick={() => openApp(here)}>Open</Button>;
  return null;
}

export function MadeAll({ from, ...p }: Common & { /** The app the person was just looking at. */ from?: string }) {
  const { scope, around } = p, place = placeName(scope);
  const apps = madeHere(around, scope, around.tree), drafts = useDrafts(scope), projects = useProjectApps(scope);
  const [query, setQuery] = useState("");
  const search = apps.length + drafts.list.length >= SEARCH_FROM, q = search ? query.trim() : "";
  const ready = apps.filter((a) => matchesMade(a, q, projectsWith(a.id, projects.places, projects.projects).map((x) => x.name))), making = drafts.list.filter((d) => matchesMade(d, q));
  const canMake = builderInstalled() && scope.capabilities.canWrite;
  const make = canMake && <Button icon="plus" onClick={() => { makeAppInBuilder(); }}>Make an app</Button>;
  const loading = (p.loading && !apps.length) || (drafts.status === "loading" && !drafts.list.length);
  const none = !apps.length && !drafts.list.length;
  return (
    <div class="made-page">
      <Back text="Library" onClick={p.onBack} />
      <header class="made-top">
        <div class="made-top-t"><Title from={from}>Made in {place}</Title><p class="muted">Apps your team made. Look inside one, then add it.</p></div>
        {search && <Field width={220} icon="search" value={query} onInput={setQuery} placeholder="Search these apps" ariaLabel={`Search the apps made in ${place}`} />}
        {apps.length > 0 && <GroupButton apps={apps} scope={scope} at={projects} />}
        {!none && make}
      </header>
      {drafts.status === "failed" && <p class="made-note" role="status">Mini can’t reach your team right now. Apps in the making may be missing.</p>}
      {none ? (loading ? <p class="muted" role="status">Loading…</p>
        : <Empty icon="grid" title="No apps from your team yet" sub={canMake ? "Make one, then share it here for everyone to add." : "When someone shares an app here, you can add it from this page."} action={make || undefined} />)
        : !ready.length && !making.length ? <p class="muted" role="status">No app here matches “{q}”.</p> : <>
          <ReadyApps apps={ready} scope={scope} at={projects} card={(a) => <Card key={a.id} app={a} {...p} />} />
          {making.length > 0 && <Group id="made-making-h" title="In the making">{making.map((d) => <DraftCard key={d.key} draft={d} canWrite={scope.capabilities.canWrite} />)}</Group>}
        </>}
      {!q && <RetiredApps tree={around.tree} has={(id) => around.apps.has(id)} onGet={p.onGet} />}
    </div>
  );
}

const Group = ({ id, title, children }: { id: string; title: string; children: ComponentChildren }) => (
  <section class="made-group" aria-labelledby={id}><h2 id={id}>{title}</h2><ul class="made-grid">{children}</ul></section>
);

function Card({ app, around, onOpen, onGet, onUpdate }: { app: MadeApp } & Common) {
  const line = cardLine(app);
  return (
    <li class="made-card" data-made={app.id}>
      <Icon app={app} size={44} />
      <div class="made-card-t">
        <button type="button" class="made-card-n" onClick={() => onOpen(app.id)}>{app.name}</button>
        <span class="muted made-sm num">{entryByline(app.entry, around.tree)}</span>
      </div>
      <p class="made-card-about">{app.about}</p>
      <div class="made-card-foot"><span class="made-sm made-line" data-tone={line?.tone}>{line?.text}</span><MainButton app={app} onGet={onGet} onUpdate={onUpdate} /></div>
    </li>
  );
}

/** Its icon is drawn by Builder's own code, which comes in its own time; until then the plain tile stands there. */
function useDraftIcon(d: MadeDraft): string | undefined {
  const [src, setSrc] = useState<string>();
  useEffect(() => { let gone = false; void import("./faces").then((m) => { if (!gone) setSrc(m.draftIcon(d)); }).catch(() => {}); return () => { gone = true; }; }, [d.key, d.name, JSON.stringify(d.mark)]);
  return src;
}

function DraftCard({ draft: d, canWrite }: { draft: MadeDraft; canWrite: boolean }) {
  const src = useDraftIcon(d), here = builderInstalled();
  const act = d.mine ? "Open" : "Try it", open = () => { openTeamAppInBuilder(d.key); };
  return (
    <li class="made-card" data-draft={d.key}>
      {src ? <img class="made-face" src={src} alt="" aria-hidden="true" draggable={false} width={44} height={44} /> : <AppIcon name={d.name} size={44} />}
      <div class="made-card-t">
        {here ? <button type="button" class="made-card-n" onClick={open}>{d.name}</button> : <span class="made-card-n">{d.name}</span>}
        <span class="muted made-sm num">{d.mine ? "You" : d.by} · {ago(d.at)}</span>
      </div>
      <p class="made-card-about">{d.about}</p>
      <div class="made-card-foot">
        <span class="made-sm made-line">{!here ? "Add Builder to try it." : !d.mine && d.question ? `“${d.question}”` : ""}</span>
        {here && <Button size="sm" label={`${act}: ${d.name}`} title={d.mine ? "Open it in Builder" : canWrite ? "Try it in Builder and say what you think" : "Try it in Builder"} onClick={open}>{act}</Button>}
      </div>
    </li>
  );
}

export function MadeOne({ id, ...p }: { id: string } & Common) {
  const { scope, around } = p, place = placeName(scope), shared = madeHere(around, scope, around.tree).find((a) => a.id === id);
  // One that was retired has left the catalogue. Its page stays, for whoever comes by an old link or needs its records.
  const gone = useRetired(id, around.tree, !shared && !p.loading), app = shared ?? (gone.is === "retired" ? madeRetired(gone.entry, around, around.tree) : undefined);
  const back = <Back text={`Made in ${place}`} onClick={p.onAll} />;
  if (!app) return <div class="made-page">{back}{p.loading || gone.is === "looking" ? <p class="muted" role="status">Loading…</p>
    : <Empty icon="grid" title="This app is not shared here" sub="It may have been taken back, or it is in another workspace." action={<Button onClick={p.onAll}>See all your team’s apps</Button>} />}</div>;
  // One that they have is opened, not tried; its next version can be.
  const line = cardLine(app), { state, app: here } = app.member, tries = !app.retired && (state === "add" || state === "update");
  return (
    <div class="made-page">
      {back}
      <header class="made-top" data-made-app={app.id}>
        <Icon app={app} size={64} />
        <div class="made-top-t">
          <Title key={app.id}>{app.name}</Title>
          <span class="muted num">{entryByline(app.entry, around.tree)} · Version {app.version}</span>
        </div>
        {/* An update is an offer: the version they have can still be opened from here. */}
        {state === "update" && here && canOpen(here) && <Button label={`Open ${app.name}`} onClick={() => openApp(here)}>Open</Button>}
        <MainButton app={app} primary={!app.retired} onGet={p.onGet} onUpdate={p.onUpdate} />
      </header>
      {line && <p class="made-note" data-tone={line.tone} role="status">{line.text}</p>}
      {app.retired && <RetiredNote app={app} />}
      <div class="made-one" data-plain={tries ? undefined : ""}>
        <div class="made-main">{app.about && <p class="made-about">{app.about}</p>}{tries && <Sealed key={`${app.id} ${app.version}`} app={app} />}</div>
        <aside class="made-side" aria-label={`More about ${app.name}`}>{PARTS.map(({ id: k, Part }) => <Part key={k} app={app} scope={scope} onDetails={() => p.onDetails(app.entry)} />)}</aside>
      </div>
    </div>
  );
}
