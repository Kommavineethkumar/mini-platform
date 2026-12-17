// Copies the previewed link, with a short "Copied" state so the person knows it worked.
import { useEffect, useRef, useState } from "preact/hooks";
import { IconButton } from "@mini/kit";
import { copyText } from "../clipboard";
import "./PeekCopy.css";

export function PeekCopy({ url }: { url: string }) {
  const [copied, setCopied] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout>>();
  useEffect(() => () => clearTimeout(timer.current), []);
  useEffect(() => { setCopied(false); }, [url]);
  const copy = async () => {
    if (!(await copyText(url))) return;
    setCopied(true);
    clearTimeout(timer.current);
    timer.current = setTimeout(() => setCopied(false), 1500);
  };
  return <span class="br-peek-copy" data-copied={copied ? "" : undefined}>
    <IconButton icon={copied ? "check" : "copy"} label={copied ? "Link copied" : "Copy link"} onClick={() => void copy()} />
    <span class="br-peek-copied" aria-live="polite">{copied ? "Copied" : ""}</span>
  </span>;
}
