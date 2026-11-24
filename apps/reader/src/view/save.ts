// Saving a copy of the open PDF: the file name it is offered under, and handing the bytes to the browser as a download.

const MAX_NAME = 200;
const FALLBACK = "document";
/** How long the download's blob URL lives: the browser reads it when the download starts, well within this. */
const REVOKE_AFTER_MS = 60_000;

/** A safe file name for the copy: the last path segment, ending in ".pdf", at most 200 characters. */
export function copyName(name: string): string {
  const cleaned = (name.split(/[/\\]/).pop() ?? "")
    .replace(/[\u0000-\u001f\u007f-\u009f<>:"|?*]/g, "")
    .trim()
    .replace(/[\s.]+$/, "");
  const hasExt = /\.pdf$/i.test(cleaned);
  const ext = hasExt ? cleaned.slice(-4) : ".pdf"; // an existing extension is kept as written
  let base = hasExt ? cleaned.slice(0, -4) : cleaned;
  if (base.length > MAX_NAME - ext.length) {
    base = base.slice(0, MAX_NAME - ext.length);
    if (/[\ud800-\udbff]$/.test(base)) base = base.slice(0, -1); // never keep half of a surrogate pair
  }
  return (base || FALLBACK) + ext;
}

/** Starts a download of `bytes` as `name`. False when the browser refuses. */
export function saveCopy(bytes: Uint8Array, name: string): boolean {
  let url = "";
  let a: HTMLAnchorElement | null = null;
  try {
    // The Reader's bytes always sit on a plain ArrayBuffer (a file read, a decoded host read, or one assembled array).
    url = URL.createObjectURL(new Blob([bytes as Uint8Array<ArrayBuffer>], { type: "application/pdf" }));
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
