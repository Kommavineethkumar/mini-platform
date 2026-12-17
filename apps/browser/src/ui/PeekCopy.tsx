// Copies the previewed link, with a short "Copied" state so the person knows it worked.
import { useLayoutEffect, useRef, useState } from "preact/hooks";
import { IconButton } from "@mini/kit";
import { copyText } from "../clipboard";
import "./PeekCopy.css";

export function PeekCopy({ url, tabId, isCurrent }: { url: string; tabId: string; isCurrent(): boolean }) {
  const [copied, setCopied] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout>>();
  const visit = useRef<symbol>();
  useLayoutEffect(() => {
    visit.current = Symbol();
    setCopied(false);
    return () => { visit.current = undefined; clearTimeout(timer.current); };
  }, [tabId, url]);
  const copy = async () => {
    const source = visit.current;
    // A delayed clipboard reply belongs to this preview, not a replacement (even one with the same address).
    const owns = () => source !== undefined && source === visit.current && isCurrent();
    if (!(await copyText(url, owns)) || !owns()) return;
    setCopied(true);
    clearTimeout(timer.current);
    timer.current = setTimeout(() => setCopied(false), 1500);
  };
  return <span class="br-peek-copy" data-copied={copied ? "" : undefined}>
    <IconButton icon={copied ? "check" : "copy"} label={copied ? "Link copied" : "Copy link"} onClick={() => void copy()} />
    <span class="br-peek-copied" aria-live="polite">{copied ? "Copied" : ""}</span>
  </span>;
}
