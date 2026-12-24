import { surfaceNotes } from "../core/app/surfaces";
import { Button, Icon, Popover, ToastStack, type StackToast } from "@mini/kit";
import { useEffect, useRef, useState } from "preact/hooks";
import type { SmokeResult } from "../core/app/smoke";
import { asksSentence } from "../core/capabilities";
import { faceOf, type FaceSource } from "../core/appIcon";
import { lookOf, sentTurn } from "../core/naming";
import { appCapabilities, draftToManifest } from "../core/generate";
import type { Draft } from "../core/types";
import { MAX_SENT } from "../core/edit";
import { isReservedId, suggestId } from "../core/validate";
import type { FixtureRun } from "../core/workshop";
import { FaceTile } from "./AppFace";
import type { OrgShare } from "../core/workshopStore";

// Publish (build plan §2, phases U6 and U7): the header's Publish button and its panel, which says what the app will do in Mini
// and whether this Mini has it already. "Add to my Mini" runs the smoke run when
// the app changed since the last one, bumps the patch version, keeps one app id for the draft and sends the package to Mini's
// own install review. The review answers the person, not Builder, so Publish calls the app added once it is in Mini's list.
// In an organisation project a second button shares the same package with the project: a maintainer publishes it, anyone else
// sends it for review. Both freeze the draft as it is now with the smoke run that passed for it.

/** An installed app as `GET /api/v1/apps` lists it. */
export interface InstalledApp { id: string; version: string; name?: string }

/** How often Mini's app list is looked at while the install review is open, and for how long. */
export const POLL_MS = 2000;
export const WAIT_MS = 60_000;

const PANEL_WIDTH = 320;
const SHOWN_PROBLEMS = 3;
/** Lines on what the app does that Publish shows before the rest: what it reaches outside itself is always the first. */
const SHOWN_FACTS = 3;
const ADDED_TOAST_MS = 8000;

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
  /** A turn is running: the app may still change. */
  busy: boolean;
  /** The smoke run of this html: the last one when it ran on the same html, a fresh one otherwise. */
  check: (html: string, signal: AbortSignal) => Promise<SmokeResult>;
  /** Keep the draft that was added (its id and version). */
  keep: (d: Draft) => void;
  /** Send a package to Mini's install review. Absent outside Mini. */
  install?: (name: string, base64: string) => void;
  /** Mini's installed apps. Absent outside Mini. */
  installed?: () => Promise<InstalledApp[]>;
  /** Open an installed app's view. */
  open?: (appId: string, view: string) => void;
  /** Ask the model to fix a problem. */
  onFix: (ask: string) => void;
  /** Share with the organisation project. Absent outside one, and for viewers. */
  share?: OrgShare | null;
  /** Opens Name and icon for the app. */
  onName?: () => void;
  /** The 6 hex digits of a new app id. Tests pass a fixed one. */
  hex?: () => string;
}

/** The share row's words: the project's name when Mini told us, the team otherwise. */
export function shareLabel(s: Pick<OrgShare, "project" | "role">): string {
  if (!s.project) return "Share with your team";
  return s.role === "maintainer" ? `Publish to ${s.project}` : `Send to ${s.project} for review`;
}

type Phase = { kind: "idle" } | { kind: "checking" } | { kind: "sending" } | { kind: "failed"; problems: string[]; shown: boolean };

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
  return { n: i + 1, same: i === d.app.head && !renamed, renamed };
}

/** The view "Open" opens: an app's first one. */
const viewOf = (d: Draft) => ((draftToManifest(d).views as { id: string }[] | undefined) ?? [])[0]?.id;

const messageOf = (e: unknown) => (e instanceof Error ? e.message : String(e));

/** The Publish button and its panel: "Add to my Mini" (or "Update in my Mini"), and in an organisation project the share button. */
export function PublishMenu(p: PublishMenuProps) {
  const [at, setAt] = useState<{ x: number; y: number } | null>(null);
  const [phase, setPhase] = useState<Phase>({ kind: "idle" });
  const [toasts, setToasts] = useState<StackToast[]>([]);
  // An app that does a lot in Mini has a long list: the first few, then the rest on a press.
  const [allFacts, setAllFacts] = useState(false);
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
      (rows) => { if (looked.current === seq) setHave(rows.find((r) => r.id === id) ?? null); },
      () => { if (looked.current === seq) setHave(null); },
    );
  };

  const say = (t: StackToast) => setToasts((all) => [...all.filter((x) => x.id !== t.id), t]);
  const close = () => { setAt(null); setPhase({ kind: "idle" }); setAllFacts(false); };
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
  const installable = Boolean(p.draft.app || p.draft.visual);

  const begin = () => {
    run.current?.abort();
    const ctl = new AbortController();
    run.current = ctl;
    return ctl;
  };

  /** The smoke run of this html when it passed. Otherwise shows the problems (or was stopped) and returns null. */
  const passing = async (html: string, signal: AbortSignal): Promise<FixtureRun | null> => {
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
    if (signal.aborted) return null;
    checking.current = null;
    if (problems.length > 0 || !result) { setPhase({ kind: "failed", problems, shown: false }); return null; }
    return result.run;
  };

  const add = async () => {
    const ctl = begin();
    const d = p.draft;
    if (d.app && !(await passing(d.app.html, ctl.signal))) return;
    const next = forLocalInstall(d, (p.hex ?? randomHex)());
    let base64: string;
    try {
      const pkg = await import("../core/package");
      base64 = pkg.base64(pkg.installPackage(next));
    } catch (e) {
      if (ctl.signal.aborted) return;
      close();
      say({ id: "publish", kind: "warn", icon: "warn", text: "Couldn't add it to your Mini.", sub: messageOf(e) });
      return;
    }
    if (ctl.signal.aborted) return;
    const turn = d.app?.turns[d.app.head]?.id;
    p.keep(turn ? { ...next, sent: [{ version: next.version, turn, look: lookOf(next) }, ...(d.sent ?? [])].slice(0, MAX_SENT) } : next);
    p.install?.(next.name || "Your app", base64);
    close();
    say({ id: "publish", text: "Sent to Mini's install review.", sub: "Mini shows what it can use before anything is added." });
    void waitForInstall(next, ctl.signal);
  };

  /** Freezes the draft as it is now with its passing smoke run, and sends it to the organisation project. */
  const share = async (s: OrgShare) => {
    const ctl = begin();
    const d = p.draft;
    if (!d.app) return;
    const fixtureRun = await passing(d.app.html, ctl.signal);
    if (!fixtureRun) return;
    const next = forLocalInstall(d, (p.hex ?? randomHex)());
    setPhase({ kind: "sending" });
    const where = s.project ?? "your team";
    try {
      const { freezeDraft } = await import("../core/workshop");
      const frozen = await freezeDraft(next, s.author, fixtureRun);
      if (ctl.signal.aborted) return;
      const row = await s.submit(frozen);
      // The portal holds this id and version now, so keep them even when the menu went away meanwhile.
      p.keep(next);
      if (ctl.signal.aborted) return;
      close();
      say(row.status === "approved"
        ? { id: "publish", kind: "ok", text: `Published to ${where}.`, duration: ADDED_TOAST_MS }
        : { id: "publish", text: "Sent for review.", sub: `Someone who approves apps for ${where} looks at it next.` });
    } catch (e) {
      if (ctl.signal.aborted) return;
      close();
      say({ id: "publish", kind: "warn", icon: "warn", text: "Couldn't share it.", sub: messageOf(e) });
    }
  };

  /** Looks at Mini's app list until this version is there, then lets the panel say so; after WAIT_MS it stops looking. */
  const waitForInstall = async (d: Draft, signal: AbortSignal) => {
    const list = p.installed;
    if (!list) return;
    const until = Date.now() + WAIT_MS;
    while (!signal.aborted) {
      let rows: InstalledApp[];
      try { rows = await list(); } catch { return; }
      if (signal.aborted) return;
      if (rows.some((r) => r.id === d.id && r.version === d.version)) {
        // Mini's own install window has said so and offers Open; the panel says it from now on.
        setHave({ id: d.id, version: d.version, name: d.name });
        setToasts((all) => all.filter((t) => t.id !== "publish"));
        return;
      }
      if (Date.now() >= until) { say({ id: "publish", text: "Still waiting for your OK in Mini." }); return; }
      await sleep(POLL_MS, signal);
    }
  };

  const failed = phase.kind === "failed" ? phase : null;
  const working = phase.kind === "checking" || phase.kind === "sending";
  const app = p.draft.app;
  // What the app reaches outside itself, said before the person adds it (Mini's install review says it again), then what it
  // does in Mini.
  const reach = app ? asksSentence(appCapabilities(app)) : "";
  // An app that is in this Mini already said all of it when it was added, and About this app still does: an update repeats only the reach.
  const facts = app ? [...(reach ? [`It will be able to ${reach}. Mini asks you before it is added.`] : []), ...(have ? [] : surfaceNotes(app))] : [];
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
  const shareNote = !app
    ? "Only an app you described can be shared for now."
    : phase.kind === "sending"
      ? "Sending…"
      : p.share?.role === "maintainer"
        ? "Everyone in the project can add it."
        : "Someone who approves apps looks at it first.";
  const mine = have ? installedTurn(p.draft, have) : null;
  const canOpen = Boolean(have && p.open && viewOf(p.draft));
  // The main button once the version on screen is the one installed; beside Update otherwise.
  const openButton = (it: InstalledApp) => <Button kind={mine?.same ? "primary" : undefined} onClick={() => { const v = viewOf(p.draft); close(); if (v) p.open?.(it.id, v); }}>Open</Button>;
  return (
    <>
      <Button kind="primary" size="sm" haspopup="dialog" expanded={Boolean(at)}
        onClick={(e) => {
          if (at) { close(); return; }
          const r = (e.currentTarget as HTMLElement).getBoundingClientRect();
          setAt({ x: Math.max(8, r.right - PANEL_WIDTH), y: r.bottom + 4 });
          look();
        }}>
        Publish
      </Button>
      {at && (
        <Popover x={at.x} y={at.y} width={PANEL_WIDTH} label="Publish" role="dialog" modal onClose={close}>
          <div class="bd-pub">
            <div class="bd-pub-head">
              <FaceTile face={faceOf(p.draft)} size={36} />
              <div class="grow">
                <b class="ell">{p.draft.name || "Your app"}</b>
                <span class="muted">{!have ? "Not in your Mini yet" : !mine ? "In your Mini" : mine.same ? "This version is in your Mini" : `Version ${mine.n} is in your Mini`}</span>
              </div>
            </div>
            {failed ? (
              // The same warm block the code editor lists its issues in.
              <div class="ed-issues" role="status">
                <b>Fix the problems first</b>
                {failed.shown ? (
                  <>
                    <ul>{failed.problems.slice(0, SHOWN_PROBLEMS).map((m) => <li key={m}>{m}</li>)}</ul>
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
            ) : (
              <>
                {have && !mine?.same && <p>{mine && app ? (mine.n === app.head + 1 ? "Its name or icon has changed since you added it." : `Version ${app.head + 1} replaces version ${mine.n}.`) : "This version replaces the one you have."}</p>}
                {facts.length > 0
                  ? <ul class="bd-about-rows">{shownFacts.map((f, i) => <li key={f}><Icon name={reach && i === 0 ? "shield" : "check"} size={14} /><span>{f}</span></li>)}
                      {facts.length > SHOWN_FACTS && (
                        <li key="more"><Button kind="ghost" size="sm" expanded={allFacts} onClick={() => setAllFacts(!allFacts)}>{allFacts ? "Show less" : `${facts.length - shownFacts.length} more ${facts.length - shownFacts.length === 1 ? "thing" : "things"} it does in Mini`}</Button></li>
                      )}
                    </ul>
                  : installable && !have && <p>Install it here so it opens like any other app.</p>}
                <div class="bd-pub-act">
                  {mine?.same && canOpen && have && openButton(have)}
                  <Button kind={mine?.same && canOpen ? undefined : "primary"} disabled={!p.install || !installable || p.busy || working} busy={phase.kind === "checking"} onClick={() => { void add(); }}>
                    {!have ? "Add to my Mini" : mine?.same ? "Add again" : "Update in my Mini"}
                  </Button>
                  {!mine?.same && canOpen && have && openButton(have)}
                </div>
                {note && <p class="bd-pub-note muted" role="status">{note}</p>}
                {p.share && (
                  <div class="bd-pub-share">
                    <Button disabled={!app || p.busy || working} onClick={() => { const s = p.share; if (s) void share(s); }}><Icon name="users" size={14} />{shareLabel(p.share)}</Button>
                    <p class="bd-pub-note muted">{shareNote}</p>
                  </div>
                )}
              </>
            )}
            {/* Last, so the panel still opens on what Publish is for; drawn beside the name. */}
            {p.onName && <Button kind="ghost" size="sm" class="bd-pub-name" label="Change the name and icon" disabled={p.busy || working} onClick={() => { close(); p.onName?.(); }}>Change</Button>}
          </div>
        </Popover>
      )}
      {toasts.length > 0 && (
        <ToastStack items={toasts} label="Publish" onDismiss={(id) => setToasts((all) => all.filter((t) => t.id !== id))} />
      )}
    </>
  );
}
