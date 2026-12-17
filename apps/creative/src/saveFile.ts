// Save as file: the recap handed to the person as a Markdown file, through this frame's own downloads (the app frame
// allows them), on their press. Nothing is written anywhere else and nothing is sent.

/** Characters a file name may not hold on some system. */
const REFUSED = '<>:"/\\|?*';

/** A file name from a session's title: the characters no file system takes are dropped, and it ends in ".md". */
export function recapFileName(title: string): string {
  const kept = [...title].map((ch) => (ch.charCodeAt(0) < 32 || ch.charCodeAt(0) === 127 || REFUSED.includes(ch) ? " " : ch)).join("");
  const base = kept.replace(/\s+/g, " ").trim().replace(/^\.+/, "").slice(0, 80).trim();
  return `${base || "Session recap"}.md`;
}

/** Starts the download of `text` as `name`. False when this frame refuses it. */
export function saveText(name: string, text: string): boolean {
  let url = "";
  let a: HTMLAnchorElement | null = null;
  try {
    url = URL.createObjectURL(new Blob([text], { type: "text/markdown;charset=utf-8" }));
    a = document.createElement("a");
    a.href = url;
    a.download = name;
    a.rel = "noopener";
    a.hidden = true;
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
