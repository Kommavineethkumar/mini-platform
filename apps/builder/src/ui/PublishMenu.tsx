import { Button, MenuItem, Popover, ToastStack, type StackToast } from "@mini/kit";
import { useEffect, useRef, useState } from "preact/hooks";
import type { SmokeResult } from "../core/app/smoke";
import { draftToManifest } from "../core/generate";
import type { Draft } from "../core/types";
import { isReservedId, suggestId } from "../core/validate";

// Publish (build plan §2, phase U6): the header's Publish button and its menu. "Add to my Mini" runs the smoke run when the
// app changed since the last one, bumps the patch version, keeps one app id for the draft and sends the package to Mini's own
// install review. The review answers the person, not Builder, so the "Added" toast waits until the app is in Mini's list.

/** An installed app as `GET /api/v1/apps` lists it. */
export interface InstalledApp { id: string; version: string }

/** How often Mini's app list is looked at while the install review is open, and for how long. */
export const POLL_MS = 2000;
export const WAIT_MS = 60_000;

const MENU_WIDTH = 280;
const SHOWN_PROBLEMS = 3;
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

/** The draft as it is added to Mini: its stable id and the next patch version. */
export function forLocalInstall(d: Draft, hex: string): Draft {
  return { ...d, id: appIdFor(d, hex), version: bumpPatch(d.version) };
}

function randomHex(): string {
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
  /** The 6 hex digits of a new app id. Tests pass a fixed one. */
  hex?: () => string;
}

type Phase = { kind: "idle" } | { kind: "checking" } | { kind: "failed"; problems: string[]; shown: boolean };

/** The Publish button and its menu. One row for now: "Add to my Mini". */
export function PublishMenu(p: PublishMenuProps) {
  const [at, setAt] = useState<{ x: number; y: number } | null>(null);
  const [phase, setPhase] = useState<Phase>({ kind: "idle" });
  const [toasts, setToasts] = useState<StackToast[]>([]);
  const run = useRef<AbortController | null>(null);
  useEffect(() => () => run.current?.abort(), []);

  const say = (t: StackToast) => setToasts((all) => [...all.filter((x) => x.id !== t.id), t]);
  const close = () => { setAt(null); setPhase({ kind: "idle" }); };
  const installable = Boolean(p.draft.app || p.draft.visual);

  const add = async () => {
    run.current?.abort();
    const ctl = new AbortController();
    run.current = ctl;
    const d = p.draft;
    if (d.app) {
      setPhase({ kind: "checking" });
      let problems: string[];
      try {
        const result = await p.check(d.app.html, ctl.signal);
        problems = result.problems.filter((x) => x.severity !== "warn").map((x) => x.message);
        if (!result.run.passed && problems.length === 0) problems = ["The app did not start."];
      } catch (e) {
        problems = [e instanceof Error ? e.message : String(e)];
      }
      if (ctl.signal.aborted) return;
      if (problems.length > 0) { setPhase({ kind: "failed", problems, shown: false }); return; }
    }
    const next = forLocalInstall(d, (p.hex ?? randomHex)());
    let base64: string;
    try {
      const pkg = await import("../core/package");
      base64 = pkg.base64(pkg.installPackage(next));
    } catch (e) {
      if (ctl.signal.aborted) return;
      close();
      say({ id: "publish", kind: "warn", icon: "warn", text: "Couldn't add it to your Mini.", sub: e instanceof Error ? e.message : String(e) });
      return;
    }
    if (ctl.signal.aborted) return;
    p.keep(next);
    p.install?.(next.name || "Your app", base64);
    close();
    say({ id: "publish", text: "Sent to Mini's install review.", sub: "Mini shows what it can use before anything is added." });
    void waitForInstall(next, ctl.signal);
  };

  /** Looks at Mini's app list until this version is there, then says so with Open; after WAIT_MS it stops looking. */
  const waitForInstall = async (d: Draft, signal: AbortSignal) => {
    const list = p.installed;
    if (!list) return;
    const view = ((draftToManifest(d).views as { id: string }[] | undefined) ?? [])[0]?.id;
    const until = Date.now() + WAIT_MS;
    while (!signal.aborted) {
      let rows: InstalledApp[];
      try { rows = await list(); } catch { return; }
      if (signal.aborted) return;
      if (rows.some((r) => r.id === d.id && r.version === d.version)) {
        const open = p.open;
        say({
          id: "publish", kind: "ok", text: "Added to your Mini.", duration: ADDED_TOAST_MS,
          ...(open && view ? { actions: [{ label: "Open", kind: "primary" as const, run: () => open(d.id, view) }] } : {}),
        });
        return;
      }
      if (Date.now() >= until) { say({ id: "publish", text: "Still waiting for your OK in Mini." }); return; }
      await sleep(POLL_MS, signal);
    }
  };

  const failed = phase.kind === "failed" ? phase : null;
  const note = !p.install
    ? "Builder is running outside Mini. Use Export a copy instead."
    : !installable
      ? "Only an app made here can be added. Use Export a copy instead."
      : phase.kind === "checking"
        ? "Checking the app first…"
        : p.busy
          ? "Wait for the change to finish."
          : "Install it here so it opens like any other app.";
  return (
    <>
      <Button kind="primary" size="sm" haspopup="menu" expanded={Boolean(at)}
        onClick={(e) => {
          if (at) { close(); return; }
          const r = (e.currentTarget as HTMLElement).getBoundingClientRect();
          setAt({ x: Math.max(8, r.right - MENU_WIDTH), y: r.bottom + 4 });
        }}>
        Publish
      </Button>
      {at && (
        <Popover x={at.x} y={at.y} width={MENU_WIDTH} label="Publish" role={failed ? "dialog" : "menu"} onClose={close}>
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
            <MenuItem icon="download" sub={note} disabled={!p.install || !installable || p.busy || phase.kind === "checking"}
              onClick={() => { void add(); }}>
              Add to my Mini
            </MenuItem>
          )}
        </Popover>
      )}
      {toasts.length > 0 && (
        <ToastStack items={toasts} label="Publish" onDismiss={(id) => setToasts((all) => all.filter((t) => t.id !== id))} />
      )}
    </>
  );
}
