// Local workspace form validation (pure, unit tested).
export interface WsForm { name: string; folder: string }

export function validateWorkspace(f: WsForm, existing: string[] = [], editingName?: string): Partial<Record<keyof WsForm, string>> {
  const e: Partial<Record<keyof WsForm, string>> = {};
  const n = f.name.trim();
  if (!n) e.name = "Give the workspace a name.";
  else if (n.length > 60) e.name = "Keep the name under 60 characters.";
  else if (existing.some((x) => x.toLowerCase() === n.toLowerCase() && x !== editingName)) e.name = "You already have a workspace with that name.";
  const p = f.folder.trim();
  if (p && (p.includes("\0") || /[\r\n]/.test(p) || !/^(\/|~\/|[A-Za-z]:[\\/])/.test(p))) e.folder = "Use a full folder path, starting with / or ~/ .";
  return e;
}
