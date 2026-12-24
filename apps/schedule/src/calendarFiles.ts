// The files a person chose, as calendars: .ics files, a ZIP of them (what Google hands out, by itself or with everything else
// from Takeout) and a CSV from Outlook. Sizes are checked before anything is read. Runs in the window: unpacking needs it.
import type { BroughtFile } from "@mini/bring/drop";
import { decodeText, FileRefusal, fileTitle, readBytes, refusalWords } from "@mini/bring/text";
import { isZip, openZip } from "@mini/bring/unzip";
import { isCalendarCsv, parseCalendarCsv } from "./calendarCsv";
import type { Calendar } from "./calendarImport";
import { ICS_LIMITS, parseIcs } from "./ics";
import type { Person } from "./model";

export const FILE_LIMITS = {
  /** Most files or calendars taken at once. */
  count: 200,
  /** One ZIP file, and what it may unpack to. */
  zip: 100 * 1024 * 1024,
  unzipped: 200 * 1024 * 1024,
} as const;

/** Google names the files in its ZIP after the calendar and its address. */
const nameFrom = (path: string): string => fileTitle((path.split("/").pop() ?? path).replace(/\.(ics|csv|txt)$/i, "").replace(/(_[a-z0-9]+)?@(group|import)\.calendar\.google\.com$/i, ""), "Calendar");

export interface FilesRead { calendars: Calendar[]; /** Files that could not be used, each with its name and why. */ problems: string[] }

function calendarFrom(path: string, text: string, host: Person): Calendar | { problem: string } {
  const key = path;
  if (!/^\uFEFF?\s*BEGIN:VCALENDAR/i.test(text) && isCalendarCsv(text)) {
    const csv = parseCalendarCsv(text, { host });
    return "problem" in csv ? csv : { key, name: nameFrom(path), read: csv.read, csv: { text, dayFirst: csv.dayFirst, ...(csv.unsure ? { unsure: csv.unsure } : {}) } };
  }
  const read = parseIcs(text, { host });
  return "problem" in read ? read : { key, name: read.name ?? nameFrom(path), read };
}

export async function readCalendars(files: readonly BroughtFile[], host: Person): Promise<FilesRead> {
  const out: FilesRead = { calendars: [], problems: [] };
  const many = files.length > 1;
  const say = (path: string, words: string): void => { out.problems.push(many ? `${path}: ${words}` : words); };
  const take = (path: string, text: string): void => {
    const got = calendarFrom(path, text, host);
    if ("problem" in got) say(path, got.problem);
    else out.calendars.push({ ...got, key: `${out.calendars.length}:${got.key}` });
  };
  if (files.length > FILE_LIMITS.count) return { calendars: [], problems: [`Choose at most ${FILE_LIMITS.count} files at a time.`] };
  for (const { file, path } of files) {
    try {
      const bytes = await readBytes(file, /\.zip$/i.test(file.name) ? FILE_LIMITS.zip : ICS_LIMITS.bytes);
      if (!isZip(bytes)) { take(path, decodeText(bytes)); continue; }
      const inside = openZip(bytes, { each: ICS_LIMITS.bytes, total: FILE_LIMITS.unzipped }).entries.filter((e) => /\.ics$/i.test(e.name));
      if (!inside.length) { say(path, "There is no calendar in this ZIP file. A calendar's file ends in .ics."); continue; }
      if (inside.length + out.calendars.length > FILE_LIMITS.count) throw new FileRefusal(`This file has more than ${FILE_LIMITS.count} calendars in it. Unpack it and choose the ones you want.`, "too-many");
      for (const entry of inside) {
        // One damaged calendar does not cost the others.
        try { take(entry.path, await entry.text()); } catch (e) { out.problems.push(`${entry.path}: ${refusalWords(e)}`); }
      }
    } catch (e) {
      say(path, refusalWords(e));
    }
  }
  return out;
}

/** The same calendars with the dates of their CSV files read the other way round. */
export function withDayFirst(calendars: readonly Calendar[], dayFirst: boolean, host: Person): Calendar[] {
  return calendars.map((c) => {
    if (!c.csv?.unsure) return c;
    const again = parseCalendarCsv(c.csv.text, { host, dayFirst });
    return "problem" in again ? c : { ...c, read: again.read, csv: { text: c.csv.text, dayFirst: again.dayFirst, ...(again.unsure ? { unsure: again.unsure } : {}) } };
  });
}
