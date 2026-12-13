// Settings › Developer › Install from file, the drop zone and Choose… (flow SET-33). A .minipkg dropped on the page or picked
// with the file chooser is read here, in the page: its SHA-256 and the identity and permission lines of its manifest.json, the
// same lines the host's install preview (`POST /packages/inspect`) gives for a file on disk. A web page never learns a dropped
// file's path, so the package's bytes go to this computer's own host as the install source `{kind: "bytes"}` the host already
// takes; nothing is installed before the usual review. A package is a zip (crates/mini-host apps.rs `parse_package`): only the
// central directory and the one manifest entry are read, stored or deflated (DecompressionStream). Nothing is sent anywhere.
import { capabilityInfo } from "../common/capabilities";
import { AUTO_GRANTED } from "../common/touchMap";
import type { PackageInspect } from "../../api/client";

/** The host refuses a package over 50 MB (apps::MAX_PACKAGE_BYTES); say so before reading it. */
export const MAX_PACKAGE_BYTES = 50 * 1024 * 1024;
const MAX_MANIFEST_BYTES = 1024 * 1024;

export class PackageError extends Error {}

export interface PackageLine { id: string; title: string; reason?: string; asks: boolean }
export interface PackagePreview {
  appId: string; name: string; version: string; publisher: string; sha256: string;
  /** Every permission line, in the manifest's order; `asks` is false for one the host grants without asking. */
  lines: PackageLine[];
  /** How many of them need the person's yes. */
  grants: number;
  /** Where it came from: a file read in the page (no path), or the host's preview of a path. */
  from: "file" | "path";
}

/** The preview of the host's `inspectPackage` answer, for a path typed in the field. */
export function previewOfInspect(i: PackageInspect): PackagePreview {
  const lines = (i.capabilities ?? []).map((c) => lineOf(c.id, c.reason, c.label, !c.autoGranted));
  return { appId: i.appId, name: i.name || i.appId, version: i.version, publisher: i.publisher, sha256: i.sha256, lines, grants: lines.filter((l) => l.asks).length, from: "path" };
}
function lineOf(id: string, reason?: string, label?: string, asks = !AUTO_GRANTED.has(id)): PackageLine {
  return { id, title: label || capabilityInfo(id).title, ...(reason ? { reason } : {}), asks };
}

/** "No signature · publisher not verified · asks for 2 permissions". A file never carries a signature Mini can check. */
export function previewChip(p: Pick<PackagePreview, "grants">): string {
  const asks = p.grants === 0 ? "asks for nothing" : `asks for ${p.grants} ${p.grants === 1 ? "permission" : "permissions"}`;
  return `No signature · publisher not verified · ${asks}`;
}

/** What is wrong with a file before reading it, or null. */
export function fileProblem(f: { name: string; size: number }): string | null {
  if (!/\.minipkg$/i.test(f.name)) return "That is not a .minipkg file.";
  if (f.size <= 0) return "That file is empty.";
  if (f.size > MAX_PACKAGE_BYTES) return "That package is larger than 50 MB, which Mini does not install.";
  return null;
}

export async function sha256Hex(bytes: Uint8Array): Promise<string> {
  const d = await crypto.subtle.digest("SHA-256", bytes as unknown as ArrayBuffer);
  return [...new Uint8Array(d)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

export function toBase64(bytes: Uint8Array): string {
  const native = (bytes as Uint8Array & { toBase64?: () => string }).toBase64;
  if (typeof native === "function") return native.call(bytes);
  let s = "";
  const CHUNK = 0x8000;
  for (let i = 0; i < bytes.length; i += CHUNK) s += String.fromCharCode(...bytes.subarray(i, i + CHUNK));
  return btoa(s);
}

/** The bytes of one entry of a zip, by name, from its central directory. Null when the archive has no such entry. */
export async function zipEntry(bytes: Uint8Array, want: string): Promise<Uint8Array | null> {
  const v = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  // End of central directory: the last 22 bytes, or up to 64 KB earlier when the archive has a comment.
  let eocd = -1;
  for (let i = bytes.length - 22; i >= Math.max(0, bytes.length - 22 - 0xffff); i--) if (v.getUint32(i, true) === 0x06054b50) { eocd = i; break; }
  if (eocd < 0) throw new PackageError("This is not a valid .minipkg archive.");
  const entries = v.getUint16(eocd + 10, true);
  let p = v.getUint32(eocd + 16, true);
  const dec = new TextDecoder();
  for (let n = 0; n < entries; n++) {
    if (p + 46 > bytes.length || v.getUint32(p, true) !== 0x02014b50) throw new PackageError("This .minipkg archive is damaged.");
    const method = v.getUint16(p + 10, true);
    const csize = v.getUint32(p + 20, true), usize = v.getUint32(p + 24, true);
    const nlen = v.getUint16(p + 28, true), xlen = v.getUint16(p + 30, true), clen = v.getUint16(p + 32, true);
    const local = v.getUint32(p + 42, true);
    const name = dec.decode(bytes.subarray(p + 46, p + 46 + nlen));
    p += 46 + nlen + xlen + clen;
    if (name !== want) continue;
    if (usize > MAX_MANIFEST_BYTES) throw new PackageError("Its manifest.json is too large.");
    if (local + 30 > bytes.length || v.getUint32(local, true) !== 0x04034b50) throw new PackageError("This .minipkg archive is damaged.");
    const start = local + 30 + v.getUint16(local + 26, true) + v.getUint16(local + 28, true);
    const data = bytes.subarray(start, start + csize);
    if (method === 0) return data;
    if (method === 8) return inflateRaw(data);
    throw new PackageError("Its manifest.json is packed in a way Mini cannot read here.");
  }
  return null;
}

async function inflateRaw(data: Uint8Array): Promise<Uint8Array> {
  if (typeof DecompressionStream === "undefined") throw new PackageError("This window cannot unpack the package to preview it.");
  const stream = new Blob([data as unknown as BlobPart]).stream().pipeThrough(new DecompressionStream("deflate-raw"));
  const out = new Uint8Array(await new Response(stream).arrayBuffer());
  if (out.length > MAX_MANIFEST_BYTES) throw new PackageError("Its manifest.json is too large.");
  return out;
}

const str = (v: unknown) => (typeof v === "string" ? v : "");

/** Read a picked or dropped package: the preview, and the bytes to install from. */
export async function readPackage(file: Pick<File, "name" | "size" | "arrayBuffer">): Promise<{ preview: PackagePreview; base64: string }> {
  const bad = fileProblem(file);
  if (bad) throw new PackageError(bad);
  const bytes = new Uint8Array(await file.arrayBuffer());
  const raw = await zipEntry(bytes, "manifest.json");
  if (!raw) throw new PackageError("This package has no manifest.json at its root.");
  let m: Record<string, unknown>;
  try { m = JSON.parse(new TextDecoder().decode(raw)) as Record<string, unknown>; } catch { throw new PackageError("Its manifest.json is not valid JSON."); }
  if (!m || typeof m !== "object" || !str(m.id)) throw new PackageError("Its manifest.json names no app id.");
  const pub = m.publisher && typeof m.publisher === "object" ? str((m.publisher as Record<string, unknown>).name) : str(m.publisher);
  const caps = Array.isArray(m.capabilities) ? (m.capabilities as unknown[]) : [];
  const lines = caps.flatMap((c) => {
    const o = c && typeof c === "object" ? (c as Record<string, unknown>) : null;
    return o && str(o.id) ? [lineOf(str(o.id), str(o.reason) || undefined)] : [];
  });
  const preview: PackagePreview = {
    appId: str(m.id), name: str(m.name) || str(m.id), version: str(m.version), publisher: pub || "Unknown publisher", sha256: await sha256Hex(bytes),
    lines, grants: lines.filter((l) => l.asks).length, from: "file",
  };
  return { preview, base64: toBase64(bytes) };
}
