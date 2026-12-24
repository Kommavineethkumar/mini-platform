// Install from file: the host reads the path, so the field takes a path on this computer. A .minipkg can also be
// dropped on the dialog (PL-14); see drop.ts for where the path comes from. A drop that carries the file says its name and size
// (LIB-05). There is no "Choose file…": neither the SDK nor the host has a file picker that returns a path, and the engine's own
// file input gives a name without one.
import { useLayoutEffect, useRef, useState } from "preact/hooks";
import { Button, Dialog, Field, Icon, fileManagerName } from "@mini/kit";
import { onLinux } from "../../state/desktopWords";
import { validatePackagePath } from "./paths";
import { baseName, packageLine, readDrop, sniffPackage } from "./drop";
import { current } from "../../state/environments";
import { pathExample, typedPath } from "../../state/typedPath";

export function FileDialog(props: { onClose: () => void; onInstall: (path: string) => void }) {
  const [draft, paintDraft] = useState({ path: "", needsPath: false });
  const currentDraft = useRef(draft);
  const { path, needsPath } = draft;
  const setPath = (path: string, needsPath = false) => {
    currentDraft.current = { path, needsPath };
    paintDraft(currentDraft.current);
  };
  const [err, setErr] = useState<string | undefined>();
  const [over, setOver] = useState(false);
  const [note, setNote] = useState("");
  const selection = useRef(0);
  useLayoutEffect(() => () => { selection.current++; }, []);
  /** What the last drop carried: the package's name and size, shown under the drop area while the path is the dropped one. */
  const [picked, setPicked] = useState<{ path: string; line: string } | undefined>();
  const go = () => {
    const { path: p, needsPath } = currentDraft.current;
    if (needsPath) return;
    const e = validatePackagePath(p);
    if (e) return setErr(e);
    props.onInstall(p.trim());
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
    const selected = ++selection.current;
    // Keep the previous text editable, but the new drop must supply a usable path before it can continue.
    setPath(currentDraft.current.path, true);
    setNote("");
    setOver(false);
    setErr(undefined);
    const got = readDrop(e.dataTransfer);
    setPicked(undefined);
    if (got.kind === "path") {
      const bad = validatePackagePath(got.path);
      setPath(got.path, !!bad);
      if (bad) { setErr(bad); return; }
      setPicked({ path: got.path, line: packageLine(got.path, got.file) });
      setNote(`Ready to install ${baseName(got.path)}.`);
      return;
    }
    if (got.kind === "file") {
      const pkg = /\.minipkg$/i.test(got.file.name) && (await sniffPackage(got.file));
      if (selection.current !== selected) return;
      setErr(pkg
        ? `Mini got ${got.file.name} but not where it is on disk. Drag it from ${fileManagerName()}, or paste its full path.`
        : `${got.file.name} is not a Mini package (.minipkg).`);
      return;
    }
    if (got.kind === "remote-unsupported") {
      setErr(`Installing from this computer isn't available in a remote environment. Type a path on ${current.value.name} instead.`);
      return;
    }
    setErr("Drop a .minipkg file.");
  };
  const remote = current.value.kind === "remote";
  return (
    <Dialog title="Install from file" sub="Install a .minipkg you built or received. Mini shows its permissions first." width={500} onClose={props.onClose}
      footer={<><Button onClick={props.onClose}>Cancel</Button><Button kind="primary" disabled={needsPath} onClick={() => go()}>Continue</Button></>}>
      <div class={`pkg-drop${over ? " over" : ""}`} onDragEnter={onDragOver} onDragOver={onDragOver} onDragLeave={onDragLeave} onDrop={(e) => void onDrop(e)} data-testid="pkg-drop">
        <div class="pkg-zone" aria-hidden="true">
          <Icon name="download" size={18} />
          <span>{over ? "Drop to use this package" : "Drop a .minipkg here"}</span>
        </div>
        {picked && picked.path === path && <div class="pkg-picked" data-testid="pkg-picked"><Icon name="file" size={14} /><span class="num">{picked.line}</span></div>}
        <Field label="Package path" value={path} onInput={(v) => { selection.current++; setPath(typedPath(v)); setErr(undefined); setNote(""); setPicked(undefined); }} placeholder={pathExample("/Users/you/builds/notes-1.0.0.minipkg")} mono autoFocus onEnter={() => go()}
          error={err} hint={remote ? `Path on ${current.value.name}` : "The host reads this file from disk. Type its path or drop the file above."} />
        <span class="sr-only" role="status" aria-live="polite">{note}</span>
        {note && !err && <div class="hint" aria-hidden="true">{note}</div>}
      </div>
    </Dialog>
  );
}
