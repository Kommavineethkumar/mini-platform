// Live board: other people's writing (edits, a board read back) reaches the model only through here.
import { genericNotice, scanText, wrapUntrusted } from "../guard";

const CLOSING = /<\/untrusted>/gi;

/**
 * `body` wrapped as untrusted content from `source`, scanned for text aimed at the model. The scan's notice quotes what
 * it found, so a closing tag is defanged there as it is in the body: nothing a person wrote can end the block early.
 */
export function untrustedBlock(action: string, source: string, body: string): string {
  const scan = scanText(body);
  const notice = genericNotice(source, scan).replace(CLOSING, "<\\/untrusted>");
  return wrapUntrusted(action, { web: true, envelope: false, source, flagged: scan.flagged, reasons: scan.reasons, notice }, body);
}
