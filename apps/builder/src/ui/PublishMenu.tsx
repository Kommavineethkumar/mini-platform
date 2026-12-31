import { addonSurfaceNotes } from "../core/addonApp";
import { surfaceNotes } from "../core/app/surfaces";
import type { ComponentChildren } from "preact";
import { Button, Icon, Popover, ToastStack, type StackToast } from "@mini/kit";
import { useEffect, useRef, useState } from "preact/hooks";
import { numberAt, versionNow } from "../core/app/history";
import { problemLines } from "../core/app/problemWords";
import type { SmokeResult } from "../core/app/smoke";
import { asksSentence } from "../core/capabilities";
import { faceOf, type FaceSource } from "../core/appIcon";
import { lookOf, sentTurn } from "../core/naming";
import { appCapabilities, draftToManifest } from "../core/generate";
import { keepAsk } from "../core/app/keeps";
import { earlierVersions, isOnScreen, lossesIn, liveVersion, sentName, sinceLive } from "../core/published";
import type { Draft, SentTo, SentVersion } from "../core/types";
import { isReservedId, suggestId } from "../core/validate";
import { FaceTile } from "./AppFace";
import { useKeepFocus } from "./keepFocus";
import { AppHero } from "./AppHero";
import { LossNote, type MoveField, moveInto } from "./LossNote";
import type { ScreenPicture } from "./ScreenPictures";

// Publish (build plan §2, phases U6 and U7): the header's Publish button and its panel, which says what the app will do in Mini
// and whether this Mini has it already. "Add to my Mini" runs the smoke run when
// the app changed since the last one, bumps the patch version, keeps one app id for the draft and sends the package to Mini's
// own install review. The review answers the person, not Builder, so Publish calls the app added once it is in Mini's list.
// Giving the app to other people is Share, the button beside this one (ShareButton.tsx). An app that is published already goes on
// being used while it is changed here: the panel says what is new since, warns about what people would stop seeing, and has the
// earlier versions to go back to (core/published.ts, docs/design/builder-updates.md).

/** An installed app as `GET /api/v1/apps` lists it. */
export interface InstalledApp { id: string; version: string; name?: string }

/** How often Mini's app list is looked at while the install review is open, and for how long. */
export const POLL_MS = 2000;
export const WAIT_MS = 60_000;
/** After that Builder says it is waiting and looks less often, for as long as Mini keeps the review: the words go once the app is in. */
const SLOW_POLL_MS = 5000;
const REVIEW_KEPT_MS = 3_600_000;

const PANEL_WIDTH = 360;
const SHOWN_PROBLEMS = 3;
/** Lines on what the app does that Publish shows before the rest: what it reaches outside itself is always the first. */
const SHOWN_FACTS = 3;

/** 1.0.0 → 1.0.1. A version that is not x.y.z starts again at 1.0.0. */
export function bumpPatch(version: string): string {
  const m = /^(\d+)\.(\d+)\.(\d+)/.exec(version.trim());
  return m ? `${m[1]}.${m[2]}.${Number(m[3]) + 1}` : "1.0.0";
}

/** The id a new draft gets from the store (`persist.ts` `create`): a placeholder, replaced once on the first publish. */
const PLACEHOLDER_ID = /^com\.acme\.project[a-z0-9]*$/;
const VALID_ID = /^[a-z0-9.-]{3,100}$/;
const HEX = 6;

/**
 * The app id to install under. A draft's own valid id is kept, so it stays the same across publishes; a placeholder, reserved
 * or malformed id is replaced once by `<suggested id>-<6 hex>`. Never `dev.mini.*`: Mini turns off apps that claim its namespace.
 */
export function appIdFor(d: Pick<Draft, "id" | "name" | "publisherId">, hex: string): string {
  if (VALID_ID.test(d.id) && d.id.includes(".") && !PLACEHOLDER_ID.test(d.id) && !isReservedId(d.id)) return d.id;
  return `${suggestId(d).slice(0, 100 - HEX - 1)}-${hex}`;
}

/** The draft as it is added to Mini or shared: its stable id and the next patch version. */
export function forLocalInstall(d: Draft, hex: string): Draft {
  return { ...d, id: appIdFor(d, hex), version: bumpPatch(d.version) };
}

export function randomHex(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(HEX / 2));
  return [...bytes].map((b) => b.toString(16).padStart(2, "0")).join("");
}

const sleep = (ms: number, signal: AbortSignal) => new Promise<void>((resolve) => {
  const timer = setTimeout(resolve, ms);
  signal.addEventListener("abort", () => { clearTimeout(timer); resolve(); }, { once: true });
});

export interface PublishMenuProps {
  /** The draft as it is now. */
  draft: Draft;
  /** The app's screens in pictures, for the top of the panel, and which is open. Empty: on their way. Absent: none here. */
  pictures?: readonly ScreenPicture[];
  at?: number;
  /** The panel opened or closed. */
  onShow?: (open: boolean) => void;
  /** A turn is running: the app may still change. */
  busy: boolean;
  /** The smoke run of this html: the last one when it ran on the same html, a fresh one otherwise. */
  check: (html: string, signal: AbortSignal) => Promise<SmokeResult>;
  /** Keep the draft that was added (its id and version). */
  keep: (d: Draft) => void;
  /** Send a package to Mini's install review. Absent outside Mini. */
  install?: (name: string, base64: string, how?: { appId?: string }) => void;
  /** Mini's installed apps. Absent outside Mini. */
  installed?: () => Promise<InstalledApp[]>;
  /** Open an installed app's view. */
  open?: (appId: string, view: string) => void;
  /** Mini's own window for what an added app can do in the person's day: its widget, reminders, search. Absent outside Mini. */
  settle?: (appId: string) => void;
  /** Ask the model to fix a problem. */
  onFix: (ask: string) => void;
  /** Mini has this version: it went out. */
  onOut?: (version: string, to: SentTo) => void;
  /** Write this in the chat box. Nothing is sent. */
  onAsk?: (ask: string) => void;
  /** Shows what people put in a field that is gone in one of the new ones, as a step in the chat (LossNote.tsx). */
  onMove?: MoveField;
  /** Put a published version on screen again. */
  onPutBack?: (version: string) => Promise<void> | void;
  /** Opens Name and icon for the app. */
  onName?: () => void;
  /** What the team thinks of the version on screen, when it is shown to them (core/teamAnswers.ts). */
  team?: string;
  /** Share the version on screen, as the Share button does: offered here once people have an earlier one. */
  onShare?: () => void;
  /** The 6 hex digits of a new app id. Tests pass a fixed one. */
  hex?: () => string;
}

type Phase = { kind: "idle" } | { kind: "checking" } | { kind: "failed"; problems: string[]; shown: boolean };

/**
 * Which of the chat's versions this Mini has: its number, and whether it is the one on screen. Null when that is not known (it
 * was installed by an older Builder or some other way, or the change it came from is no longer kept). `renamed`: its name or icon has
 * changed since, so the one in Mini is not the same even when the version is.
 */
export function installedTurn(d: Pick<Draft, "app" | "sent"> & FaceSource, have: InstalledApp): { n: number; same: boolean; renamed: boolean } | null {
  const i = sentTurn(d, have.version);
  if (!d.app || i < 0) return null;
  // A package sent before its look was kept: the name Mini lists is all there is to go by.
  const look = d.sent?.find((x) => x.version === have.version)?.look;
  const renamed = look !== undefined ? look !== lookOf(d) : have.name !== undefined && have.name !== (d.name.trim() || d.app.header.name);
  return { n: d.app ? numberAt(d.app, i) : i + 1, same: i === d.app.head && !renamed, renamed };
}

/** The view "Open" opens: an app's first one. */
const viewOf = (d: Draft) => ((draftToManifest(d).views as { id: string }[] | undefined) ?? [])[0]?.id;

const messageOf = (e: unknown) => (e instanceof Error ? e.message : String(e));

const WHEN = { day: "numeric", month: "short", hour: "numeric", minute: "2-digit" } as const;
/** Where a version went, in a few words. */
function wentTo(entry: SentVersion, inMini?: string): string {
  const to = [entry.version === inMini ? "In your Mini now" : "", entry.out?.includes("shared") ? "Shared" : entry.out?.includes("asked") ? "Waiting for an admin" : "", entry.out?.includes("file") ? "Saved as a file" : ""].filter(Boolean);
  const when = entry.at ? new Date(entry.at).toLocaleString(undefined, WHEN) : "";
  return [when, ...to].filter(Boolean).join(" · ");
}

/** The panel's inside. What a press puts in place of its own button (the problems, the earlier versions, the way back) has the keyboard next. */
function PanelBody({ children }: { children: ComponentChildren }) {
  const box = useRef<HTMLDivElement>(null);
  useKeepFocus(box, ({ gone }) => {
    const first = [...box.current?.querySelectorAll<HTMLElement>("button:not(.bd-pub-name)") ?? []].find((b) => !b.matches(":disabled")) ?? box.current?.querySelector<HTMLElement>("button");
    return (/^(Back|Put back)$/.test(gone.textContent?.trim() ?? "") ? box.current?.querySelector<HTMLElement>(".bd-pub-older") : null) ?? first;
  });
  return <div ref={box} class="bd-pub">{children}</div>;
}

/** The versions that went out, newest first. One press puts one on screen again; nothing is sent by it. */
function Older({ rows, busy, inMini, onPutBack, onBack }: { rows: ReturnType<typeof earlierVersions>; busy: boolean; inMini?: string; onPutBack: (version: string) => void; onBack: () => void }) {
  return (
    <>
      <p>Put one back on screen, look at it, then publish it. Nobody's version changes before that.</p>
      <ul class="bd-pub-rows">
        {rows.map((r) => (
          <li key={r.entry.version}>
            <span class="grow"><b>{r.name}</b><span class="muted">{wentTo(r.entry, inMini)}</span></span>
            {r.onScreen ? <span class="muted">On screen</span>
              : <Button size="sm" label={`Put back ${r.name.charAt(0).toLowerCase()}${r.name.slice(1)}`} disabled={busy} onClick={() => onPutBack(r.entry.version)}>Put back</Button>}
          </li>
        ))}
      </ul>
      <div class="bd-pub-act"><Button onClick={onBack}>Back</Button></div>
    </>
  );
}

/** The Publish button and its panel: "Add to my Mini" (or "Update in my Mini"), and Open once it is in this Mini. */
export function PublishMenu(p: PublishMenuProps) {
  const [at, setAt] = useState<{ x: number; y: number } | null>(null);
  const [phase, setPhase] = useState<Phase>({ kind: "idle" });
  const [toasts, setToasts] = useState<StackToast[]>([]);
  // An app that does a lot in Mini has a long list: the first few, then the rest on a press.
  const [allFacts, setAllFacts] = useState(false);
  /** The list of earlier versions shows in place of the panel's main part. */
  const [older, setOlder] = useState(false);
  useEffect(() => { p.onShow?.(at !== null); }, [at !== null]);
  // The panel opens with the keyboard on what Publish is for, not on a "more" button that stands above it.
  const acts = useRef<HTMLDivElement>(null);
  useEffect(() => { if (at) acts.current?.querySelector<HTMLElement>(".btn.primary:not([disabled])")?.focus({ preventScroll: true }); }, [at !== null]);
  // Back from the earlier versions: on the button that opened them, not on the main one beside it.
  const wasOlder = useRef(false);
  useEffect(() => {
    if (wasOlder.current && !older && at) acts.current?.parentElement?.querySelector<HTMLElement>(".bd-pub-older")?.focus({ preventScroll: true });
    wasOlder.current = older;
  }, [older]);
  const run = useRef<AbortController | null>(null);
  useEffect(() => () => run.current?.abort(), []);
  // This app as Mini has it now, looked up each time the panel opens: the person may have removed it meanwhile.
  const [found, setHave] = useState<InstalledApp | null>(null);
  const have = found?.id === p.draft.id ? found : null;
  const looked = useRef(0);
  const look = () => {
    const seq = ++looked.current;
    const id = p.draft.id;
    p.installed?.().then(
      (rows) => {
        if (looked.current !== seq) return;
        const row = rows.find((r) => r.id === id) ?? null;
        setHave(row);
        if (row) p.onOut?.(row.version, "mini");
      },
      () => { if (looked.current === seq) setHave(null); },
    );
  };

  const say = (t: StackToast) => setToasts((all) => [...all.filter((x) => x.id !== t.id), t]);
  const close = () => { setAt(null); setPhase({ kind: "idle" }); setAllFacts(false); setOlder(false); };
  // A check reads one version of one app. When that app changes, or another is opened, what it was going to send is no longer what
  // is on screen: nothing is sent, and the person hears why unless they left for another app.
  const checking = useRef<{ project?: string; html?: string } | null>(null);
  useEffect(() => {
    const c = checking.current;
    if (!c || (c.project === p.draft.projectId && c.html === p.draft.app?.html)) return;
    checking.current = null;
    run.current?.abort();
    close();
    if (c.project === p.draft.projectId) say({ id: "publish", kind: "warn", icon: "warn", text: "The app changed while it was being checked.", sub: "Nothing was sent. Publish it again when you're ready." });
  }, [p.draft.projectId, p.draft.app?.html]);
  const installable = Boolean(p.draft.app || p.draft.visual || p.draft.addon);

  const begin = () => {
    run.current?.abort();
    const ctl = new AbortController();
    run.current = ctl;
    return ctl;
  };

  /** Whether the smoke run of this html passed. Otherwise it shows the problems (or was stopped). */
  const passing = async (html: string, signal: AbortSignal): Promise<boolean> => {
    setPhase({ kind: "checking" });
    checking.current = { project: p.draft.projectId, html };
    let problems: string[];
    let result: SmokeResult | null = null;
    try {
      result = await p.check(html, signal);
      problems = result.problems.filter((x) => x.severity !== "warn").map((x) => x.message);
      if (!result.run.passed && problems.length === 0) problems = ["The app did not start."];
    } catch (e) {
      problems = [messageOf(e)];
    }
    if (signal.aborted) return false;
    checking.current = null;
    if (problems.length > 0 || !result) { setPhase({ kind: "failed", problems, shown: false }); return false; }
    return true;
  };

  const add = async () => {
    const ctl = begin();
    const d = p.draft;
    if (d.app && !(await passing(d.app.html, ctl.signal))) return;
    let next: Draft, base64: string;
    try {
      const { sendingOf } = await import("../core/sending");
      // Shared but not added yet: this Mini gets the version other people have. Added already: a new one, so the press does something.
      ({ draft: next, base64 } = await sendingOf(d, forLocalInstall(d, (p.hex ?? randomHex)()), have?.version !== d.version));
    } catch (e) {
      if (ctl.signal.aborted) return;
      close();
      say({ id: "publish", kind: "warn", icon: "warn", text: "Couldn't add it to your Mini.", sub: messageOf(e) });
      return;
    }
    if (ctl.signal.aborted) return;
    p.keep(next);
    p.install?.(next.name || "Your app", base64, { appId: next.id });
    close();
    // An app that reaches nothing outside itself has no review to press through: Mini adds it at once.
    say(next.app && !asksSentence(appCapabilities(next.app))
      ? { id: "publish", text: `${next.name || "Your app"} is on its way to your Mini.` }
      : { id: "publish", text: "Sent to Mini's install review.", sub: "Mini shows what it can use before anything is added." });
    void waitForInstall(next, ctl.signal);
  };

  /** Looks at Mini's app list until this version is there, then lets the panel say so. */
  const waitForInstall = async (d: Draft, signal: AbortSignal) => {
    const list = p.installed;
    if (!list) return;
    const from = Date.now();
    let told = false;
    while (!signal.aborted) {
      let rows: InstalledApp[];
      try { rows = await list(); } catch { return; }
      if (signal.aborted) return;
      if (rows.some((r) => r.id === d.id && r.version === d.version)) {
        // Mini's own install window has said so and offers Open; the panel says it from now on.
        setHave({ id: d.id, version: d.version, name: d.name });
        p.onOut?.(d.version, "mini");
        setToasts((all) => all.filter((t) => t.id !== "publish"));
        return;
      }
      const waited = Date.now() - from;
      if (waited >= REVIEW_KEPT_MS) { setToasts((all) => all.filter((t) => t.id !== "publish")); return; }
      if (waited >= WAIT_MS && !told) { told = true; say({ id: "publish", icon: "clock", text: "Still waiting for your OK in Mini." }); }
      await sleep(told ? SLOW_POLL_MS : POLL_MS, signal);
    }
  };

  const failed = phase.kind === "failed" ? phase : null;
  const working = phase.kind === "checking";
  const app = p.draft.app;
  const addon = p.draft.addon;
  // What the app reaches outside itself, said before the person adds it (Mini's install review says it again), then what it
  // does in Mini.
  const reach = app ? asksSentence(appCapabilities(app)) : "";
  // An app that is in this Mini already said all of it when it was added, and About this app still does: an update repeats only the reach.
  const facts = app
    ? [...(reach ? [`It will be able to ${reach}. Mini asks you before it is added.`] : []), ...(have ? [] : surfaceNotes(app))]
    : addon && !have
      ? addonSurfaceNotes(addon)
      : [];
  const shownFacts = allFacts ? facts : facts.slice(0, SHOWN_FACTS);
  // Why the main button is off, or what it is doing. Nothing when it can simply be pressed.
  const note = !p.install
    ? `Builder is running outside Mini. Use ${app ? "Download a copy in About this app" : "Export a copy"} instead.`
    : !installable
      ? "Only an app made here can be added. Use Export a copy instead."
      : phase.kind === "checking"
        ? "Checking the app first…"
        : p.busy
          ? "Wait for the change to finish."
          : "";
  const mine = have ? installedTurn(p.draft, have) : null;
  const canOpen = Boolean(have && p.open && viewOf(p.draft));
  // The version people have, against the one on screen. Worked out only while the panel is open.
  const live = at ? liveVersion(p.draft, have?.version) : undefined;
  const since = live ? sinceLive(p.draft, live) : null;
  const losses = lossesIn(p.draft, live);
  const earlier = at ? earlierVersions(p.draft, have?.version) : [];
  const shared = p.draft.sent?.find((x) => x.out?.includes("shared"));
  // The main button once the version on screen is the one installed; beside Update otherwise.
  const openButton = (it: InstalledApp) => <Button kind={mine?.same ? "primary" : undefined} onClick={() => { const v = viewOf(p.draft); close(); if (v) p.open?.(it.id, v); }}>Open</Button>;
  const face = faceOf(p.draft);
  return (
    <>
      <Button kind="primary" size="sm" haspopup="dialog" expanded={Boolean(at)}
        onClick={(e) => {
          if (at) { close(); return; }
          const r = (e.currentTarget as HTMLElement).getBoundingClientRect();
          setAt({ x: Math.max(8, r.right - PANEL_WIDTH), y: r.bottom + 4 });
          void import("../core/sending");
          look();
        }}>
        Publish
      </Button>
      {at && (
        <Popover x={at.x} y={at.y} width={PANEL_WIDTH} label="Publish" role="dialog" modal onClose={close}>
          <PanelBody>
            <AppHero face={face} {...(p.pictures ? { pictures: p.pictures } : {})} {...(p.at !== undefined ? { at: p.at } : {})}>
              <div class="bd-pub-head">
                <FaceTile face={face} size={36} />
                <div class="grow">
                  <b class="ell">{p.draft.name || "Your app"}</b>
                  <span class="muted">{!have ? "Not in your Mini yet" : !mine ? "In your Mini" : mine.same ? "This version is in your Mini" : `Version ${mine.n} is in your Mini`}</span>
                  {shared && shared.version !== have?.version && <span class="muted">{`${sentName(p.draft, shared)} is shared`}</span>}
                  {p.team && <span class="muted">{p.team}</span>}
                </div>
              </div>
            </AppHero>
            {failed ? (
              // The same warm block the code editor lists its issues in.
              <div class="ed-issues" role="status">
                <b>Fix the problems first</b>
                {failed.shown ? (
                  <>
                    <ul>{problemLines(failed.problems).slice(0, SHOWN_PROBLEMS).map((m) => <li key={m.words} title={m.exact}>{m.words}</li>)}</ul>
                    <div class="row-gap">
                      <Button size="sm" onClick={() => { const first = failed.problems[0]; close(); p.onFix(`Fix this: ${first}`); }}>Try to fix it</Button>
                    </div>
                  </>
                ) : (
                  <div class="row-gap">
                    <Button size="sm" onClick={() => setPhase({ ...failed, shown: true })}>Show problems</Button>
                  </div>
                )}
              </div>
            ) : older ? (
              <Older rows={earlier} busy={p.busy || working} inMini={have?.version} onBack={() => setOlder(false)}
                onPutBack={(version) => { void Promise.resolve(p.onPutBack?.(version)).then(() => setOlder(false)); }} />
            ) : (
              <>
                {losses.length > 0 && <LossNote losses={losses} onMove={app && p.onMove && !p.busy && !working ? (l, to) => { if (p.onMove) moveInto(app.html, l, to, p.onMove); } : undefined} />}
                {have && !mine?.same && <p>{mine && app ? (mine.n === versionNow(app) ? "Its name or icon has changed since you added it." : `Version ${versionNow(app)} replaces version ${mine.n}.`) : "This version replaces the one you have."}</p>}
                {since && (
                  <div class="bd-pub-since">
                    <span class="muted">{since.way === "new" ? "New since then:" : "This takes away:"}</span>
                    <ul>
                      {since.lines.map((l, i) => <li key={`${i}-${l}`}>{l}</li>)}
                      {since.more > 0 && <li key="more" class="muted">{`${since.more} more ${since.more === 1 ? "change" : "changes"}`}</li>}
                    </ul>
                  </div>
                )}
                {facts.length > 0
                  ? <ul class="bd-about-rows">{shownFacts.map((f, i) => <li key={f}><Icon name={reach && i === 0 ? "shield" : "check"} size={14} /><span>{f}</span></li>)}
                      {facts.length > SHOWN_FACTS && (
                        <li key="more"><Button kind="ghost" size="sm" expanded={allFacts} onClick={() => setAllFacts(!allFacts)}>{allFacts ? "Show less" : `${facts.length - shownFacts.length} more ${facts.length - shownFacts.length === 1 ? "thing" : "things"} it does in Mini`}</Button></li>
                      )}
                    </ul>
                  : installable && !have && <p>Install it here so it opens like any other app.</p>}
                <div class="bd-pub-act" ref={acts}>
                  {mine?.same && canOpen && have && openButton(have)}
                  {losses.length > 0 && p.onAsk && <Button kind="primary" disabled={p.busy || working} onClick={() => { close(); p.onAsk?.(keepAsk(losses)); }}>Ask Builder to keep it</Button>}
                  <Button kind={losses.length > 0 || (mine?.same && canOpen) ? undefined : "primary"} disabled={!p.install || !installable || p.busy || working} busy={phase.kind === "checking"} onClick={() => { void add(); }}>
                    {!have ? "Add to my Mini" : mine?.same ? "Add again" : losses.length > 0 ? "Update anyway" : "Update in my Mini"}
                  </Button>
                  {!mine?.same && canOpen && have && losses.length === 0 && openButton(have)}
                </div>
                {shared && p.onShare && !isOnScreen(p.draft, shared) && (
                  <Button kind="ghost" size="sm" class="bd-pub-settle" haspopup="dialog" disabled={p.busy || working} onClick={() => { close(); p.onShare?.(); }}>Share this version</Button>
                )}
                {have && p.settle && (
                  <Button kind="ghost" size="sm" class="bd-pub-settle" onClick={() => { close(); p.settle?.(have.id); }}>Make it part of your day</Button>
                )}
                {p.onPutBack && earlier.some((e) => !e.onScreen) && (
                  <Button kind="ghost" size="sm" class="bd-pub-older" disabled={p.busy || working} onClick={() => setOlder(true)}>Earlier versions</Button>
                )}
                {note && <p class="bd-pub-note muted" role="status">{note}</p>}
              </>
            )}
            {/* Last, so the panel still opens on what Publish is for; drawn beside the name. */}
            {p.onName && <Button kind="ghost" size="sm" class="bd-pub-name" label="Change the name and icon" disabled={p.busy || working} onClick={() => { close(); p.onName?.(); }}>Change</Button>}
          </PanelBody>
        </Popover>
      )}
      {toasts.length > 0 && (
        <ToastStack items={toasts} label="Publish" onDismiss={(id) => setToasts((all) => all.filter((t) => t.id !== id))} />
      )}
    </>
  );
}
