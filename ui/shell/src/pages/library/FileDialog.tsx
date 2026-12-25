// Install from file: choose a .minipkg or drop one (PL-14), and Mini reads it. A drop that names where the file is on disk still
// goes to the host as a path (drop.ts); any other file goes as its bytes, so nobody has to know its path. The path can also be
// typed, which is the only way in a window onto another computer: its files are not this one's. A picked file says its name and
// size (LIB-05).
import { useLayoutEffect, useRef, useState } from "preact/hooks";
import { Button, Dialog, ErrorNote, Field, Icon } from "@mini/kit";
import { validatePackagePath } from "./paths";
import { baseName, packageLine, readDrop } from "./drop";
import { PackageError, readPackage } from "../settings/packageRead";
import { examplePath } from "../common/hereWords";
import { current } from "../../state/environments";
import { typedPath } from "../../state/typedPath";

export type FileSource = { kind: "file"; path: string } | { kind: "bytes"; base64: string };
const appName = (file: string) => file.replace(/\.minipkg$/i, "") || "package";

export function FileDialog(props: { onClose: () => void; onInstall: (source: FileSource, name: string) => void }) {
  // One choice at a time: a path that was typed or dropped, or a file that was read. `waiting`: a new file is on its way, so the
  // earlier choice no longer counts.
  const [draft, paintDraft] = useState<{ path: string; waiting: boolean; file?: { name: string; base64: string } }>({ path: "", waiting: false });
  const currentDraft = useRef(draft);
  const { path, waiting } = draft;
  const set = (next: typeof draft) => { currentDraft.current = next; paintDraft(next); };
  const [err, setErr] = useState<string | undefined>();
  const [over, setOver] = useState(false);
  const [note, setNote] = useState("");
  const selection = useRef(0);
  const input = useRef<HTMLInputElement>(null);
  useLayoutEffect(() => () => { selection.current++; }, []);
  /** The picked package's name and size, shown under the drop area. */
  const [picked, setPicked] = useState<string | undefined>();
  const remote = current.value.kind === "remote";
  const go = () => {
    const now = currentDraft.current;
    if (now.waiting) return;
    if (now.file) return props.onInstall({ kind: "bytes", base64: now.file.base64 }, now.file.name);
    const e = validatePackagePath(now.path);
    if (e) return setErr(remote || now.path.trim() ? e : "Choose a .minipkg file first.");
    const at = now.path.trim();
    props.onInstall({ kind: "file", path: at }, appName(baseName(at)));
  };
  const begin = () => {
    // The earlier path stays to edit, but the new file must be usable before anything continues.
    set({ path: currentDraft.current.path, waiting: true });
    setNote(""); setOver(false); setErr(undefined); setPicked(undefined);
    return ++selection.current;
  };
  const take = async (file: File, mine = begin()) => {
    let got: Awaited<ReturnType<typeof readPackage>> | undefined, bad = "Mini could not read that file. Choose it again.";
    try { got = await readPackage(file); } catch (e) { if (e instanceof PackageError) bad = e.message; }
    if (selection.current !== mine) return;
    if (!got) { setErr(bad); return; }
    set({ path: "", waiting: false, file: { name: got.preview.name, base64: got.base64 } });
    setPicked(packageLine(file.name, file));
    setNote(`Ready to install ${got.preview.name}.`);
  };
  const onDragOver = (e: DragEvent) => {
    e.preventDefault();
    if (e.dataTransfer) e.dataTransfer.dropEffect = "copy";
    if (!over) setOver(true);
  };
  const onDragLeave = (e: DragEvent) => {
    const to = e.relatedTarget as Node | null;
    if (!to || !(e.currentTarget as HTMLElement).contains(to)) setOver(false);
  };
  const onDrop = async (e: DragEvent) => {
    e.preventDefault();
    const mine = begin();
    const got = readDrop(e.dataTransfer);
    if (got.kind === "path") {
      const bad = validatePackagePath(got.path);
      set({ path: got.path, waiting: !!bad });
      if (bad) { setErr(bad); return; }
      setPicked(packageLine(got.path, got.file));
      setNote(`Ready to install ${baseName(got.path)}.`);
      return;
    }
    if (got.kind === "file") return take(got.file, mine);
    setErr(got.kind === "remote-unsupported"
      ? `Installing from this computer isn't available in a remote environment. Type a path on ${current.value.name} instead.` : "Drop a .minipkg file.");
  };
  const pathField = (
    <Field label="Package path" value={path} onInput={(v) => { selection.current++; set({ path: typedPath(v), waiting: false }); setErr(undefined); setNote(""); setPicked(undefined); }}
      placeholder={examplePath("notes-1.0.0.minipkg")} mono autoFocus={remote} onEnter={() => go()} hint={remote ? `Path on ${current.value.name}` : "The full path of the file on this computer."} />
  );
  return (
    <Dialog title="Install from file" sub="Add an app someone sent you, or one you built. Mini shows its permissions first." width={500} onClose={props.onClose}
      footer={<><Button onClick={props.onClose}>Cancel</Button><Button kind="primary" disabled={waiting} onClick={() => go()}>Continue</Button></>}>
      <div role="group" aria-label="App package" class={`pkg-drop lib-pkg${over ? " over" : ""}`} onDragEnter={onDragOver} onDragOver={onDragOver} onDragLeave={onDragLeave} onDrop={(e) => void onDrop(e)} data-testid="pkg-drop">
        {!remote && <div class="pkg-zone">
          <Button icon="file" onClick={() => input.current?.click()}>Choose a file</Button>
          <span aria-hidden="true">{over ? "Drop to use this package" : "or drop a .minipkg here"}</span>
          <input ref={input} type="file" accept=".minipkg" hidden tabIndex={-1} aria-hidden="true"
            onChange={(e) => { const el = e.currentTarget as HTMLInputElement; const f = el.files?.[0]; el.value = ""; if (f) void take(f); }} />
        </div>}
        {picked && <div class="pkg-picked" data-testid="pkg-picked"><Icon name="file" size={14} /><span class="num">{picked}</span></div>}
        <ErrorNote error={err} />
        {remote ? pathField : <details class="set-disc"><summary>Type its path instead</summary>{pathField}</details>}
        <span class="sr-only" role="status" aria-live="polite">{note}</span>
        {note && !err && <div class="hint" aria-hidden="true">{note}</div>}
      </div>
    </Dialog>
  );
}
