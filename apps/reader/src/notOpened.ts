// Why a file did not open as a PDF, from its first bytes, and what to do about it. The first sentence is the heading, the rest goes
// under it (App.tsx). Pure.

const text = (bytes: Uint8Array) => String.fromCharCode(...bytes.subarray(0, 1024));

/** `head`: the first bytes of the file, `size`: how long it is. */
export function notOpened(name: string, size: number, head: Uint8Array): string {
  const again = `Get ${name} again, then open it.`;
  if (!size) return `This file is empty. It may not have finished downloading. ${again}`;
  const start = text(head);
  if (/^\s*(\uFEFF|ï»¿)?\s*<(!doctype html|html|head|body|script|!--)/i.test(start)) return `This file is a web page, not a PDF. The site may want you to sign in before it gives you the PDF. ${again}`;
  // pdf.js takes a header anywhere in the first 1,024 bytes, as other readers do.
  if (start.includes("%PDF-")) return `This PDF could not be opened. Part of it may be missing or damaged. ${again}`;
  return "This file could not be opened as a PDF. It may be damaged or not a PDF.";
}
