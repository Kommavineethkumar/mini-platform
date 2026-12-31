// Opening a table file and saving it again. `openTable` tells what a file is by its bytes, its name only helps with words;
// `withCells` is the sheet with what the person typed over it.

import { TableError, type TableFile } from "../types";
import { openCsv } from "./csv";
import { MAX_BYTES, tooBig } from "./limits";
import { localDayFirst } from "./values";
import { Work } from "./work";
import { openXlsx } from "./xlsx";
import { locked } from "./zip";

export { cellsOf, type Changed, countFilled, type Filled, withCells, withChanges } from "./sheet";
export { type Making, newTable, pastedTable } from "./made";
export { countRows, cut, put, rowsIn, runsOf, within } from "./runs";
export { asNumber } from "./typed";
export { localDayFirst, onlyWritten, readWhen } from "./values";
export { Work } from "./work";
export { csvBytes, holdsAnything, plainCell, type Written, xlsxBytes } from "./write";

export interface OpenOptions {
  /** Stops the opening, and the reading of a sheet later on, with a TableError "stopped". A save is never stopped half way. */
  signal?: AbortSignal;
  /** Whether 03/04/2026 is the third of April where the file itself does not tell. Left out: as this computer writes a day. */
  dayFirst?: boolean;
  /** 0 to 1. A CSV is read by `openTable`; each sheet of a workbook is read, and told about, when it is asked for. */
  onProgress?: (done: number) => void;
}

const starts = (bytes: Uint8Array, with_: readonly number[]): boolean => with_.every((b, i) => bytes[i] === b);

export async function openTable(given: Uint8Array, name: string, opts: OpenOptions = {}): Promise<TableFile> {
  // The same bytes as a plain array of them: a relative of it, such as Node's Buffer, may copy differently.
  const bytes = new Uint8Array(given.buffer, given.byteOffset, given.byteLength);
  if (bytes.length > MAX_BYTES) throw tooBig();
  const work = new Work(opts.signal, opts.onProgress), dayFirst = opts.dayFirst ?? localDayFirst();
  work.check();
  if (starts(bytes, [0x50, 0x4b, 3, 4]) || starts(bytes, [0x50, 0x4b, 5, 6])) return openXlsx(bytes, work, dayFirst);
  if (starts(bytes, [0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1])) {
    if (holdsPackage(bytes)) throw locked();
    throw new TableError("not-a-table", "This is an older Excel file (.xls). Save a copy as .xlsx in Excel, then open that file.");
  }
  if (starts(bytes, [0x25, 0x50, 0x44, 0x46])) throw new TableError("not-a-table", "This file is a PDF, not a table. Tables opens .csv and .xlsx files.");
  if (!bytes.length) throw new TableError("not-a-table", "This file is empty.");
  // A name that promises a workbook over bytes that are none: most often a download that broke off.
  if (/\.xlsx$/i.test(name) && bytes.subarray(0, 4096).includes(0)) throw new TableError("damaged", "This file is damaged, so it can't be opened.");
  return openCsv(bytes, work, dayFirst);
}

/** Excel puts a workbook with a password inside an older kind of file, as a stream called "EncryptedPackage". */
function holdsPackage(bytes: Uint8Array): boolean {
  const name = "EncryptedPackage";
  // Names stand at every 128th byte.
  outer: for (let i = 512; i + name.length * 2 <= bytes.length; i += 128) {
    for (let k = 0; k < name.length; k++) if (bytes[i + k * 2] !== name.charCodeAt(k) || bytes[i + k * 2 + 1] !== 0) continue outer;
    return true;
  }
  return false;
}
