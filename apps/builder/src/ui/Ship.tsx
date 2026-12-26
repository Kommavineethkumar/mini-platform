import { useEffect, useMemo, useRef, useState } from "preact/hooks";
import { Banner, Button, ErrorNote, Icon, Pill } from "@mini/kit";
import { LIMITS, bundleText, byteLength, scaffoldFiles, slugify, totalBytes } from "../core/generate";
import { zipFiles } from "../core/zip";
import { canExport, validateDraft } from "../core/validate";
import type { Draft, Issue } from "../core/types";
import { base64, installPackage } from "../core/package";
import { rowOf } from "../core/sideRows";
import { CopyButton } from "./CopyButton";
import { DownloadToast, useDownload } from "./useDownload";
import { FirstLookEditor } from "./FirstLook";
import { badFolder as isBadFolder, cleanFolder, writeAppFolder } from "../core/exportFolder";
import { folderTakenBanner, stoppedLine, type Stopped } from "../core/accessTaken";
import { canSendBot, type BotImportResult } from "../core/botImport";

/** Where the folder can be written. `ready`: host.fs works; the others say why a download is offered instead. `taken`: the
 *  person took the folder back on Mini's map while Builder was open (core/accessTaken.ts). */
export type FsState = "probing" | "ready" | "denied" | "no-folder" | "standalone" | "taken";

export interface FsApi {
  stat(path: string): Promise<Record<string, unknown> | undefined>;
  mkdir(path: string, o?: { recursive?: boolean }): Promise<void>;
  write(path: string, content: string, o?: { createDirs?: boolean }): Promise<void>;
}

const WHY: Record<Exclude<FsState, "ready" | "probing" | "taken">, string> = {
  denied: "Builder was not given access to your files, so it offers a download.",
  "no-folder": "This workspace has no folder to write into, so it offers a download.",
  standalone: "Builder is running outside Mini, so it offers a download.",
};

/** One-click export: write the app folder with host.fs, or hand over a .zip (and a copy of every file) when files are not available. */
/** `issues` and the file list follow `settled` (App's copy of the draft that catches up after a burst of typing); writing, the
 *  download and the copy always use the draft as it is now, checked again when it has moved on since. */
/** `set`: given only while Builder's Labs switch First look is on, and then the note editor shows above the export. */
/** `onTaken`: a write found the folder taken back (the host refused it), so the studio stops offering it. `openLibrary` opens
 *  Builder's page in the Library, where the person can allow it again; Builder never asks for the access itself. */
export function Ship({ draft, settled = draft, issues, fs, fsState, set, onTaken, openLibrary, onImportBot, openAgent }: {
  draft: Draft; settled?: Draft; issues: Issue[]; fs: FsApi | null; fsState: FsState; set?: (d: Draft) => void;
  onTaken?: () => void; openLibrary?: () => void;
  onImportBot?: (botJson: string) => Promise<BotImportResult>;
  openAgent?: () => void;
}) {
  const files = useMemo(() => scaffoldFiles(settled), [settled]);
  const current = () => (settled === draft ? { files, ok: canExport(issues) } : { files: scaffoldFiles(draft), ok: canExport(validateDraft(draft)) });
  const slug = slugify(draft.name);
  const [folder, setFolder] = useState(`exports/${slug}`);
  const [touched, setTouched] = useState(false);
  useEffect(() => { if (!touched) setFolder(`exports/${slug}`); }, [slug, touched]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<{ n: number; folder: string } | null>(null);
  const [replace, setReplace] = useState(false);
  useEffect(() => { setReplace(false); setDone(null); }, [folder, draft.id]);
  // A write the person's revoke stopped part-way: what it left in the folder, said until a write there finishes.
  const [stopped, setStopped] = useState<Stopped | null>(null);
  // Read before every file of a write under way, so a revoke stops it at the next file rather than when the host refuses one.
  const state = useRef(fsState);
  state.current = fsState;

  const ok = canExport(issues);
  const total = totalBytes(files);
  const writable = fsState === "ready" && !!fs;
  const clean = cleanFolder(folder);
  const badFolder = isBadFolder(clean);

  const write = async () => {
    if (!fs || badFolder) return;
    const { files: out, ok: valid } = current();
    if (!valid) return;
    setBusy(true); setError(null);
    try {
      const r = await writeAppFolder(fs, clean, out, replace, () => state.current === "taken");
      if (r.status === "exists") { setReplace(true); setBusy(false); return; }
      if (r.status === "stopped") { setStopped(r); setDone(null); setReplace(false); setBusy(false); onTaken?.(); return; }
      setDone({ n: r.n, folder: r.folder }); setReplace(false); setStopped(null);
    } catch (e) { setError((e as Error).message || "Could not write the files."); }
    setBusy(false);
  };
  const saving = useDownload();
  const downloadZip = () => { const now = current(); if (now.ok) void saving.start(`${slug}.zip`, () => zipFiles(now.files, slug)); };
  const copyAll = () => bundleText(current().files);

  const packable = Boolean(settled.app);
  const downloadApp = () => { void saving.start(`${slug}.minipkg`, () => installPackage(draft)); };
  const hasBotPack = canSendBot(draft);
  const [botBusy, setBotBusy] = useState(false);
  const [botResult, setBotResult] = useState<BotImportResult | null>(null);
  useEffect(() => { setBotResult(null); }, [draft.projectId, draft.id, draft.files.bot]);
  const downloadBotPack = () => {
    void saving.start(`${slug}.bot.json`, () => new TextEncoder().encode(draft.files.bot));
  };
  const sendBot = async () => {
    if (!onImportBot || botBusy) return;
    setBotBusy(true);
    setBotResult(null);
    try {
      setBotResult(await onImportBot(draft.files.bot));
    } finally {
      setBotBusy(false);
    }
  };

  const why = !ok ? "Fix the problems under What it can access, then export." : undefined;
  return (
    <>
    {set && <FirstLookEditor draft={draft} set={set} />}
    <section class="ship" aria-label="Export">
      <h3 class="cap-t">{packable ? "The app as a file" : "Install and export"}</h3>
      {packable && (
        // An app made in the chat is one page, not the code project its draft started from: the copy is the app itself, as one file.
        <div class="stack" data-testid="app-file">
          <div class="srow">
            <span class="ico"><Icon name="box" size={14} /></span>
            <span class="txt"><b>{slug}.minipkg</b><span class="muted">One file to keep or give to someone. They add it with Library › Install from file…</span></span>
          </div>
          <div class="row-gap">
            <button type="button" class="btn primary" onClick={downloadApp} disabled={!ok} aria-describedby={why ? "ship-why" : undefined}><Icon name="download" size={14} />Download app</button>
          </div>
        </div>
      )}
      {!packable && <LocalInstall draft={draft} ok={ok} busy={busy} fsState={fsState} onDownload={downloadApp} onError={setError} />}
      {hasBotPack && (
        <div class="stack" data-testid="bot-pack-export">
          <div class="srow">
            <span class="ico"><Icon name="agent" size={14} /></span>
            <span class="txt"><b>{slug}.bot.json</b><span class="muted">Add this bot straight to Agent, or save the file to import later.</span></span>
          </div>
          <div class="row-gap">
            {onImportBot && (
              <button type="button" class="btn primary" disabled={botBusy} onClick={() => { void sendBot(); }}>
                {botBusy ? "Adding to Agent…" : "Add to Agent"}
              </button>
            )}
            <button type="button" class={onImportBot ? "btn" : "btn primary"} onClick={downloadBotPack}>
              <Icon name="download" size={14} />Download .bot.json
            </button>
          </div>
          {botResult && (
            <Banner
              class="note"
              tone={botResult.ok ? "ok" : "warn"}
              role="status"
              action={openAgent && (botResult.ok || botResult.fallback === "open-agent") ? <Button size="sm" onClick={openAgent}>Open Agent</Button> : undefined}
            >
              {botResult.message}
            </Banner>
          )}
        </div>
      )}
      {packable ? null : writable ? (
        <div class="stack">
          <div>
            <label class="lbl" for="folder">Folder in your workspace</label>
            <input id="folder" class="inp mono" value={folder} onInput={(e) => { setTouched(true); setFolder((e.target as HTMLInputElement).value); }} aria-invalid={badFolder} aria-describedby="folder-h" />
            <div id="folder-h" class="hint">{badFolder ? "Use a folder name without .. or empty parts." : `Writes ${Object.keys(files).length} files into ${clean}/.`}</div>
          </div>
          <div class="row-gap">
            <button type="button" class="btn primary" onClick={write} disabled={!ok || busy || badFolder} aria-describedby={why ? "ship-why" : undefined}>
              {busy ? "Writing…" : replace ? "Replace the files" : "Write to workspace"}
            </button>
            <button type="button" class="btn" onClick={downloadZip} disabled={!ok} aria-describedby={why ? "ship-why" : undefined}>Download .zip</button>
            <CopyButton text={copyAll} label="Copy all files as text" word="Copy all files" small={false} />
          </div>
          {replace && <Banner class="note" tone="warn" role="alert">{clean}/ already has a manifest.json. Press the button again to replace the files in it.</Banner>}
          {stopped && stopped.n > 0 && !replace && <Banner class="note" tone="warn" role="status" attrs={{ "data-access-stopped": "" }}>{stoppedLine(stopped)} Write to workspace again to finish it.</Banner>}
        </div>
      ) : (
        <div class="stack">
          {fsState === "taken" ? <TakenNote stopped={stopped} openLibrary={openLibrary} />
            : fsState !== "probing" && fsState !== "ready" && <p class="muted small">{WHY[fsState]}</p>}
          <div class="row-gap">
            <button type="button" class="btn primary" onClick={downloadZip} disabled={!ok} aria-describedby={why ? "ship-why" : undefined}><Icon name="download" size={14} />Download .zip</button>
            <CopyButton text={copyAll} label="Copy all files as text" word="Copy all files" small={false} />
          </div>
        </div>
      )}
      {why && <p id="ship-why" class="muted small">{why}</p>}
      {done && <Banner tone="ok">Wrote {done.n} files to {done.folder}/. Next: <code>pnpm install</code> then build it (see README.md).</Banner>}
      <ErrorNote error={error} />
      {!packable && <details class="more">
      <summary>Files in the copy ({Object.keys(files).length})</summary>
      <ul class="files" aria-label="Files in the export">
        {Object.entries(files).map(([p, t]) => <li key={p}><span class="mono ell">{p}</span><span class="muted num">{(byteLength(t) / 1024).toFixed(1)} KB</span></li>)}
      </ul>
      <div class="budget">
        <span class="muted small num">{(total / 1024).toFixed(1)} KB of {LIMITS.totalBytes / 1024} KB</span>
        <progress max={LIMITS.totalBytes} value={total} aria-label="Size of the export against the budget" />
      </div>
      </details>}
    </section>
    <DownloadToast said={saving.said} onGone={saving.clear} />
    </>
  );
}

/** The one banner while the workspace folder is taken back: the app stays, a download works, and the way to allow it again. */
function TakenNote({ stopped, openLibrary }: { stopped: Stopped | null; openLibrary?: () => void }) {
  const b = folderTakenBanner(stopped);
  return (
    <Banner class="access-taken" tone="warn" role="status" icon="lock" title={`${b.title}.`} attrs={{ "data-access-taken": "folder" }}
      action={openLibrary ? <Button size="sm" onClick={openLibrary}>Open in Library</Button> : undefined}>
      {b.stopped ? `${b.stopped} ${b.body}` : b.body}
    </Banner>
  );
}

/**
 * BLD-10: Install on this computer. The draft goes to Mini's own install review (the shell's, never one Builder draws), which names it
 * a local build for just you; Builder never grants itself anything. Only a visual draft can be packed here: a code project is
 * exported and built first, then installed from Library › Install from file….
 */
function LocalInstall({ draft, ok, busy, fsState, onDownload, onError }: { draft: Draft; ok: boolean; busy: boolean; fsState: FsState; onDownload: () => void; onError: (e: string) => void }) {
  const [sent, setSent] = useState(false);
  useEffect(() => { setSent(false); }, [draft.projectId, draft.id]);
  const inMini = fsState !== "standalone";
  const install = () => {
    try { parent.postMessage({ type: "mini.builder.install", name: draft.name, base64: base64(installPackage(draft)), ...(draft.projectId ? { row: rowOf(draft.projectId) } : {}) }, "*"); setSent(true); }
    catch (e) { onError(String(e)); }
  };
  return (
    <div class="stack" data-testid="local-install">
      <div class="srow">
        <span class="ico"><Icon name="laptop" size={14} /></span>
        <span class="txt"><b>Install on this computer</b><span class="muted">{draft.visual ? "Try it with real data" : "Export and build a code project first, then install it from Library › Install from file…"}</span></span>
        <Pill kind="progress">Local</Pill>
      </div>
      {draft.visual && (
        <div class="row-gap">
          <button type="button" class="btn primary" disabled={!ok || busy || !inMini} onClick={install}>Install…</button>
          <button type="button" class="btn" disabled={!ok} onClick={onDownload}>Export installable package</button>
        </div>
      )}
      {draft.visual && !inMini && <p class="muted small">Builder is running outside Mini, so it can only export the package.</p>}
      {sent && (
        <Banner class="note" tone="info" role="status" title="Sent to Mini's install review">
          Mini shows what {draft.name || "it"} can use before anything is added. Once you add it, it is installed on this computer only: not signed, not shared. When you're happy, use Library › Publish.
        </Banner>
      )}
    </div>
  );
}
