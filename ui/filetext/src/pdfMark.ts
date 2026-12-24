// How a PDF is told from any other file: by its first bytes. Apart from pdf.ts, so a worker can ask without the PDF reader itself.

/** Some programs write a few lines before the mark. */
export const isPdf = (bytes: Uint8Array): boolean => {
  for (let i = 0; i + 5 <= Math.min(bytes.length, 1029); i++) if (bytes[i] === 0x25 && bytes[i + 1] === 0x50 && bytes[i + 2] === 0x44 && bytes[i + 3] === 0x46 && bytes[i + 4] === 0x2d) return true;
  return false;
};
