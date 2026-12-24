// Hands the person a file to save, through this frame's own downloads, on their press. Nothing is written anywhere else and
// nothing is sent. False when this frame refuses.
export function saveFile(name: string, data: BlobPart, type: string): boolean {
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

export const saveCsv = (name: string, text: string): boolean => saveFile(name, text, "text/csv;charset=utf-8");
export const saveIcs = (name: string, text: string): boolean => saveFile(name, text, "text/calendar;charset=utf-8");
export const saveJson = (name: string, value: unknown): boolean => saveFile(name, `${JSON.stringify(value, null, 2)}\n`, "application/json");
export const saveMarkdown = (name: string, text: string): boolean => saveFile(name, text, "text/markdown;charset=utf-8");
export const saveZip = (name: string, bytes: Uint8Array<ArrayBuffer>): boolean => saveFile(name, bytes, "application/zip");
