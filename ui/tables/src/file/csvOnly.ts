// A CSV or TSV file without the part that reads and writes Excel files, which needs a page: for an app's worker.

import { TableError, type TableFile } from "../types";
import { openCsv } from "./csv";
import { MAX_BYTES, tooBig } from "./limits";
import { Work } from "./work";

export { type Num, readNumber, readWhen } from "./values";
export { plainCell } from "./write";

/** As `openTable`, for a file that has to be a CSV. The first bytes of a workbook (.xlsx, .xls) or a PDF under a CSV's name are refused. */
export async function openCsvOnly(given: Uint8Array, dayFirst: boolean): Promise<TableFile> {
  const bytes = new Uint8Array(given.buffer, given.byteOffset, given.byteLength);
  if (bytes.length > MAX_BYTES) throw tooBig();
  if ([[0x50, 0x4b, 3, 4], [0xd0, 0xcf, 0x11, 0xe0], [0x25, 0x50, 0x44, 0x46]].some((head) => head.every((b, i) => bytes[i] === b))) throw new TableError("not-a-table", "This file is not a CSV file.");
  return openCsv(bytes, new Work(), dayFirst);
}
