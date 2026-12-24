// Copies plain text, also from a frame that has no clipboard permission.
export async function copyText(text: string): Promise<boolean> {
  try { await navigator.clipboard.writeText(text); return true; } catch { /* a frame without the clipboard permission: the older way */ }
  const area = document.createElement("textarea"), had = document.activeElement;
  area.value = text;
  area.setAttribute("aria-hidden", "true");
  area.className = "sr-only";
  document.body.append(area);
  area.select();
  let ok = false;
  try { ok = document.execCommand("copy"); } catch { /* not copied */ }
  area.remove();
  if (had instanceof HTMLElement) had.focus();
  return ok;
}
