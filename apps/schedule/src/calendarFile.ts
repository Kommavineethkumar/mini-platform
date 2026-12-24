// Handing the person a calendar file to save, the way Mini's apps do (the same as Agent's chat export): a link to
// the text, pressed for them. Choosing a file to read is a hidden file input in the app (see App.tsx).

/** False when this frame cannot hand over a file. */
export function downloadText(name: string, text: string, type: string): boolean {
  try {
    const url = URL.createObjectURL(new Blob([text], { type }));
    const a = document.createElement("a");
    a.href = url;
    a.download = name;
    a.rel = "noopener";
    a.style.display = "none";
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    return true;
  } catch {
    return false;
  }
}

/** "3 events", "1 event". */
export const eventsSaid = (n: number): string => `${n.toLocaleString()} ${n === 1 ? "event" : "events"}`;
