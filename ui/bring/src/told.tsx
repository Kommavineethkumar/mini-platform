// What came of reading a file, for a screen reader. A status that enters the page with its words already in it is often not read, so
// the words follow a moment after the line does.
import { useEffect, useState } from "preact/hooks";

export function Told({ text }: { text: string }) {
  const [said, say] = useState("");
  useEffect(() => { const t = setTimeout(() => say(text), 150); return () => clearTimeout(t); }, [text]);
  return <span class="sr-only" role="status">{said}</span>;
}
