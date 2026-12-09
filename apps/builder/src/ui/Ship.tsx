import { useEffect, useMemo, useState } from "preact/hooks";
import { Banner, ErrorNote, Icon } from "@mini/kit";
import { LIMITS, bundleText, byteLength, scaffoldFiles, slugify, totalBytes } from "../core/generate";
import { zipFiles } from "../core/zip";
import { canExport, validateDraft } from "../core/validate";
import type { Draft, Issue } from "../core/types";
import { base64, installPackage } from "../core/package";
import { CopyButton } from "./CopyButton";
import { FirstLookEditor } from "./FirstLook";

/** Where the folder can be written. `ready`: host.fs works; the others say why a download is offered instead. */
export type FsState = "probing" | "ready" | "denied" | "no-folder" | "standalone";

export interface FsApi {
  stat(path: string): Promise<Record<string, unknown> | undefined>;
  mkdir(path: string, o?: { recursive?: boolean }): Promise<void>;
  write(path: string, content: string, o?: { createDirs?: boolean }): Promise<void>;
}

const WHY: Record<Exclude<FsState, "ready" | "probing">, string> = {
  denied: "Builder was not given access to your files, so it offers a download.",
  "no-folder": "This workspace has no folder to write into, so it offers a download.",
  standalone: "Builder is running outside Mini, so it offers a download.",
};

export function download(name: string, bytes: Uint8Array) {
  const url = URL.createObjectURL(new Blob([bytes as BlobPart], { type: "application/zip" }));
  const a = document.createElement("a");
  a.href = url; a.download = name; document.body.append(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 4000);
}

/** One-click export: write the app folder with host.fs, or hand over a .zip (and a copy of every file) when files are not available. */
/** `issues` and the file list follow `settled` (App's copy of the draft that catches up after a burst of typing); writing, the
 *  download and the copy always use the draft as it is now, checked again when it has moved on since. */
/** `set`: given only while Builder's Labs switch First look is on, and then the note editor shows above the export. */
export function Ship({ draft, settled = draft, issues, fs, fsState, set }: { draft: Draft; settled?: Draft; issues: Issue[]; fs: FsApi | null; fsState: FsState; set?: (d: Draft) => void }) {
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

  const ok = canExport(issues);
  const total = totalBytes(files);
  const writable = fsState === "ready" && !!fs;
  const clean = folder.trim().replace(/^\/+|\/+$/g, "");
  const badFolder = !clean || clean.split("/").some((s) => s === ".." || s === "." || !s);

  const write = async () => {
    if (!fs || badFolder) return;
    const { files: out, ok: valid } = current();
    if (!valid) return;
    setBusy(true); setError(null);
    try {
      // The host answers a missing path with { exists: false } (it does not reject), so a resolved stat alone proves nothing.
      const exists = await fs.stat(`${clean}/manifest.json`).then((st) => st?.exists !== false, () => false);
      if (exists && !replace) { setReplace(true); setBusy(false); return; }
      await fs.mkdir(clean, { recursive: true });
      for (const [path, text] of Object.entries(out)) await fs.write(`${clean}/${path}`, text, { createDirs: true });
      setDone({ n: Object.keys(out).length, folder: clean }); setReplace(false);
    } catch (e) { setError((e as Error).message || "Could not write the files."); }
    setBusy(false);
  };
  const downloadZip = () => { const now = current(); if (now.ok) download(`${slug}.zip`, zipFiles(now.files, slug)); };
  const copyAll = () => bundleText(current().files);

  const why = !ok ? "Fix the errors above to export." : undefined;
  return (
    <>
    {set && <FirstLookEditor draft={draft} set={set} />}
    <section class="ship" aria-label="Export">
      <h3 class="cap-t">Install and export</h3>
      {draft.visual && <div class="row-gap"><button class="btn primary" disabled={!ok||busy||fsState==="standalone"} onClick={()=>{try{parent.postMessage({type:"mini.builder.install",name:draft.name,base64:base64(installPackage(draft))},"*");}catch(e){setError(String(e));}}}>Install / Update in Mini</button><button class="btn" disabled={!ok} onClick={()=>{try{download(`${slug}.minipkg`,installPackage(draft));}catch(e){setError(String(e));}}}>Export installable package</button></div>}
      {writable ? (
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
            <CopyButton text={copyAll} label="Copy all files as text" word="Copy all files" />
          </div>
          {replace && <Banner class="note" tone="warn" role="alert">{clean}/ already has a manifest.json. Press the button again to replace the files in it.</Banner>}
        </div>
      ) : (
        <div class="stack">
          {fsState !== "probing" && fsState !== "ready" && <p class="muted small">{WHY[fsState]}</p>}
          <div class="row-gap">
            <button type="button" class="btn primary" onClick={downloadZip} disabled={!ok} aria-describedby={why ? "ship-why" : undefined}><Icon name="download" size={14} />Download .zip</button>
            <CopyButton text={copyAll} label="Copy all files as text" word="Copy all files" />
          </div>
        </div>
      )}
      {why && <p id="ship-why" class="muted small">{why}</p>}
      {done && <Banner tone="ok">Wrote {done.n} files to {done.folder}/. Next: <code>pnpm install</code> then build it (see README.md).</Banner>}
      <ErrorNote error={error} />
      <ul class="files" aria-label="Files in the export">
        {Object.entries(files).map(([p, t]) => <li key={p}><span class="mono ell">{p}</span><span class="muted num">{(byteLength(t) / 1024).toFixed(1)} KB</span></li>)}
      </ul>
      <div class="budget">
        <span class="muted small num">{(total / 1024).toFixed(1)} KB of {LIMITS.totalBytes / 1024} KB</span>
        <progress max={LIMITS.totalBytes} value={total} aria-label="Size of the export against the budget" />
      </div>
    </section>
    </>
  );
}
