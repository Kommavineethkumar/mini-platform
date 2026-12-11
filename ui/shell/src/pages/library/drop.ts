// Dropping a .minipkg on the install dialog (PL-14). The host installs from a path, so the drop has to yield one:
// a `file://` URL in `text/uri-list` (WebKit, WebView2 and Finder drags), a native `path` on the File (CEF and desktop
// hosts that expose it), or a typed path dropped as text. A bare File without a path is read (FileReader) only to check
// that it is a package, and the person is asked for its location. In a remote window only the typed path is taken.
import { current } from "../../state/environments";
import { bytes } from "../common/format";

/** `file:///Users/me/a%20b.minipkg` → `/Users/me/a b.minipkg`; `file:///C:/x.minipkg` → `C:/x.minipkg`. */
export function fileUrlToPath(url: string): string | null {
  const s = url.trim();
  if (!/^file:\/\//i.test(s)) return null;
  try {
    const u = new URL(s);
    let p = decodeURIComponent(u.pathname);
    if (/^\/[A-Za-z]:[\\/]/.test(p)) p = p.slice(1); // Windows drive
    if (u.host && u.host !== "localhost") p = `//${u.host}${p}`; // UNC share
    return p || null;
  } catch { return null; }
}

/** The first usable path in a `text/uri-list` (comments start with #). */
export function pathFromUriList(list: string): string | null {
  for (const line of list.split(/\r?\n/)) {
    const l = line.trim();
    if (!l || l.startsWith("#")) continue;
    const p = fileUrlToPath(l);
    if (p) return p;
  }
  return null;
}

/** A dropped string that already is a path. */
export function pathFromText(text: string): string | null {
  const s = text.trim().split(/\r?\n/)[0]?.trim() ?? "";
  if (/^file:\/\//i.test(s)) return fileUrlToPath(s);
  return /^(\/|~\/|[A-Za-z]:[\\/])/.test(s) ? s : null;
}

export type DropResult =
  | { kind: "path"; path: string; file?: File }
  | { kind: "file"; file: File }
  | { kind: "remote-unsupported" }
  | { kind: "none" };

interface DataLike { getData(type: string): string; files?: ArrayLike<File> | null; items?: ArrayLike<{ kind: string }> | null; types?: readonly string[] }

/** Whether the drop carries something that lives on this computer's disk: a file, or a `file://` URI. */
function carriesLocalFile(dt: DataLike): boolean {
  if (dt.files?.length) return true;
  if (dt.items && Array.from(dt.items).some((i) => i.kind === "file")) return true;
  if (pathFromUriList(safeGet(dt, "text/uri-list"))) return true;
  return /^file:\/\//i.test(safeGet(dt, "text/plain").trim().split(/\r?\n/)[0]?.trim() ?? "");
}

/** What a drop carries, best source first. In a remote window a path is the server's, so nothing from this computer's disk is taken. */
export function readDrop(dt: DataLike | null | undefined): DropResult {
  if (!dt) return { kind: "none" };
  if (current.value.kind === "remote" && carriesLocalFile(dt)) return { kind: "remote-unsupported" };
  const file = dt.files && dt.files.length ? dt.files[0] : undefined;
  const native = file && typeof (file as File & { path?: unknown }).path === "string" ? (file as File & { path: string }).path : "";
  if (native && file) return { kind: "path", path: native, file };
  // The engine's File, when the drop carries one beside the path, gives the dialog the file's name and size (LIB-05).
  const withFile = (path: string): DropResult => (file && baseName(path) === file.name ? { kind: "path", path, file } : { kind: "path", path });
  const fromUri = pathFromUriList(safeGet(dt, "text/uri-list"));
  if (fromUri) return withFile(fromUri);
  const fromText = pathFromText(safeGet(dt, "text/plain"));
  if (fromText) return withFile(fromText);
  return file ? { kind: "file", file } : { kind: "none" };
}

/** The last part of a path, `/` or `\\` separated. */
export const baseName = (p: string) => p.split(/[\\/]/).pop() ?? p;

/** "notes-1.0.0.minipkg · 38 KB": a chosen package's name and, when the engine gave the file, its size. */
export function packageLine(path: string, file?: Pick<File, "size"> | null): string {
  const name = baseName(path.trim());
  return file && Number.isFinite(file.size) ? `${name} · ${bytes(file.size)}` : name;
}

function safeGet(dt: DataLike, type: string): string {
  try { return dt.getData(type) ?? ""; } catch { return ""; }
}

/** A .minipkg is a zip: it starts with "PK\x03\x04". */
export const isZipHeader = (b: Uint8Array) => b.length >= 4 && b[0] === 0x50 && b[1] === 0x4b && b[2] === 0x03 && b[3] === 0x04;

/** Read the first bytes of a dropped File with FileReader and say whether it looks like a package. */
export function sniffPackage(file: Blob): Promise<boolean> {
  return new Promise((resolve) => {
    try {
      const r = new FileReader();
      r.onload = () => resolve(r.result instanceof ArrayBuffer && isZipHeader(new Uint8Array(r.result)));
      r.onerror = () => resolve(false);
      r.readAsArrayBuffer(file.slice(0, 4));
    } catch { resolve(false); }
  });
}
