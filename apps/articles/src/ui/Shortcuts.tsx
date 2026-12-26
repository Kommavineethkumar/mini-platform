import { Dialog, formatShortcut, Kbd, keyNow } from "@mini/kit";
const KEYS: [string[], string][] = [
  [["J", "K"], "Next and previous post"],
  [["↓", "↑"], "Move through the list"],
  [["↵"], "Read the post"],
  [["esc"], "Back to the list"],
  [["S"], "Save, or remove from Saved"],
  [["M"], "Mark as read, or as unread"],
  [["Shift M"], "Mark all of this site as read"],
  [["F"], "Fewer like this"],
  [["O"], "Open the page in the Browser"],
  [["/"], "Search saved pages and posts"],
  [[formatShortcut("Mod+F")], "Find in the article"],
  [["H"], "Highlight the chosen words"],
  [["L"], "Read the article aloud, or pause"],
  [["R"], "Look for new posts"],
  [["T"], "Look: typeface, size, page colour"],
  [["+", "-"], "Text size"],
  [["?"], "Show these shortcuts"],
];
export const Shortcuts = ({ onClose }: { onClose: () => void }) => (
  <Dialog title="Keyboard shortcuts" width={360} onClose={onClose}>
    <dl class="keys">{KEYS.map(([keys, what]) => <div key={what}><dt>{keys.map((k) => <Kbd key={k}>{keyNow(k.replace("Shift ", "Shift+")).replace("Shift+", "Shift ")}</Kbd>)}</dt><dd>{what}</dd></div>)}</dl>
  </Dialog>
);
