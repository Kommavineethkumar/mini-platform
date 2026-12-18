/**
 * Hands the person a file to save, through this frame's own downloads (the app frame allows them), on their press.
 * Nothing is written anywhere else and nothing is sent. False when this frame refuses.
 */
export function saveBlob(name: string, data: BlobPart, type: string): boolean {
  let url = "";
  let a: HTMLAnchorElement | null = null;
  try {
    url = URL.createObjectURL(new Blob([data], { type }));
    a = document.createElement("a");
    a.href = url;
    a.download = name;
    a.rel = "noopener";
    a.style.display = "none";
    document.body.appendChild(a);
    a.click();
    a.remove();
    // The download reads the blob as it starts, well within this.
    const done = url;
    setTimeout(() => URL.revokeObjectURL(done), 60_000);
    return true;
  } catch {
    a?.remove();
    if (url) URL.revokeObjectURL(url);
    return false;
  }
}

/** A plain text file to save. */
export function saveText(name: string, text: string): boolean {
  return saveBlob(name, text, "text/plain;charset=utf-8");
}
