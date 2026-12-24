// Saving a copy of the open PDF: the file name it is offered under, and handing the bytes to the browser as a download.

const MAX_NAME = 200;
const MAX_NAME_BYTES = 255;
const FALLBACK = "document";
/** How long the download's blob URL lives: the browser reads it when the download starts, well within this. */
const REVOKE_AFTER_MS = 60_000;

/** Control characters, the characters a file name cannot hold, and the invisible ones (zero-width, BOM, bidi controls). */
const DROPPED = /[\u0000-\u001f\u007f-\u009f<>:"|?*​﻿‪-‮⁦-⁩]/g;
const isEdge = (c: string) => c === "." || /\s/.test(c);
// Windows treats these stems as device names even when followed by an extension.
const DEVICE_STEM = /^(?:con|prn|aux|nul|(?:com|lpt)[1-9¹²³])(?:\.|$)/i;

/** `s` without white space and dots at its end (and at its start too unless `endOnly`). Linear, unlike `/[\s.]+$/`. */
function trimEdges(s: string, endOnly = false): string {
  let start = 0;
  let end = s.length;
  while (end > 0 && isEdge(s[end - 1]!)) end--;
  if (!endOnly) while (start < end && isEdge(s[start]!)) start++;
  return s.slice(start, end);
}

/**
 * A safe file name for the copy: the last path segment, ending in ".pdf", at most 200 UTF-16 units and 255 UTF-8 bytes. The part before
 * ".pdf" never starts or ends with white space or a dot, before or after the cut; if nothing is left it is "document".
 */
export function copyName(name: string): string {
  const cleaned = trimEdges((name.split(/[/\\]/).pop() ?? "").replace(DROPPED, ""), true);
  const hasExt = /\.pdf$/i.test(cleaned);
  const ext = hasExt ? cleaned.slice(-4) : ".pdf"; // an existing extension is kept as written
  let base = trimEdges(hasExt ? cleaned.slice(0, -4) : cleaned);
  if (DEVICE_STEM.test(base)) base = `_${base}`;
  if (base.length > MAX_NAME - ext.length) {
    base = base.slice(0, MAX_NAME - ext.length);
    if (/[\ud800-\udbff]$/.test(base)) base = base.slice(0, -1); // never keep half of a surrogate pair
    base = trimEdges(base);
  }
  const { read } = new TextEncoder().encodeInto(base, new Uint8Array(MAX_NAME_BYTES - ext.length));
  if (read < base.length) base = trimEdges(base.slice(0, read), true);
  return (base || FALLBACK) + ext;
}

/** Starts a download of `bytes` as `name`. False when the browser refuses. */
export function saveCopy(bytes: Uint8Array, name: string, type = "application/pdf"): boolean {
  let url = "";
  let a: HTMLAnchorElement | null = null;
  try {
    // The Reader's bytes always sit on a plain ArrayBuffer (a file read, a decoded host read, or one assembled array).
    url = URL.createObjectURL(new Blob([bytes as Uint8Array<ArrayBuffer>], { type }));
    a = document.createElement("a");
    a.href = url;
    a.download = name;
    a.rel = "noopener";
    a.style.display = "none";
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), REVOKE_AFTER_MS);
    return true;
  } catch {
    a?.remove();
    if (url) URL.revokeObjectURL(url);
    return false;
  }
}
