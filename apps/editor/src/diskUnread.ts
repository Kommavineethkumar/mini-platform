// A file that changed on disk into something the Editor can't show: another app saved a picture, an archive or an older text form
// under its name, or it grew past what Mini reads. The draft is all there is to work with then, so the words say what is on the
// disk now and how to keep the draft, in place of the host's own ("read it with encoding base64"). Pure.
import { isNotText } from "./files";
import { looksBinary } from "./paths";

/** Why the version on disk can't be shown beside the draft or loaded over it, or null when it can, or when the failure is of another kind. */
export function diskUnread(name: string, read: { text: string } | { error: unknown }): string | null {
  const e = "error" in read ? read.error as { code?: string; message?: string } | null : null;
  const large = e?.code === "invalid_input" && /larger than/i.test(e.message ?? "");
  if (!large && !("text" in read ? looksBinary(read.text) : isNotText(read.error))) return null;
  const now = large ? "is now too large to read here" : "can’t be read as text any more: another app may have saved something else under its name";
  return `The disk version of ${name} ${now}. Your draft is still open. To keep it, choose Save a copy. Then close ${name} and open it again to see what it is now.`;
}
