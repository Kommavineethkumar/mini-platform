// A calendar file names its time zones. Most write the IANA name ("Europe/Berlin"); Outlook and Exchange write Windows' own
// names, and some older tools put the IANA name at the end of a path. Here every one of those becomes the IANA name.
// From the Unicode "windowsZones" table (one place per name), kept to the zones people live in.
const WINDOWS: Record<string, string> = Object.assign(Object.create(null) as Record<string, string>, {
  "hawaiian standard time": "Pacific/Honolulu", "alaskan standard time": "America/Anchorage", "pacific standard time": "America/Los_Angeles",
  "us mountain standard time": "America/Phoenix", "mountain standard time": "America/Denver", "central standard time": "America/Chicago",
  "canada central standard time": "America/Regina", "central america standard time": "America/Guatemala", "central standard time (mexico)": "America/Mexico_City",
  "eastern standard time": "America/New_York", "us eastern standard time": "America/Indiana/Indianapolis", "sa pacific standard time": "America/Bogota",
  "atlantic standard time": "America/Halifax", "sa western standard time": "America/La_Paz", "pacific sa standard time": "America/Santiago",
  "newfoundland standard time": "America/St_Johns", "e. south america standard time": "America/Sao_Paulo", "argentina standard time": "America/Argentina/Buenos_Aires",
  "utc": "UTC", "gmt standard time": "Europe/London", "greenwich standard time": "Atlantic/Reykjavik", "morocco standard time": "Africa/Casablanca",
  "w. europe standard time": "Europe/Berlin", "central europe standard time": "Europe/Budapest", "romance standard time": "Europe/Paris",
  "central european standard time": "Europe/Warsaw", "w. central africa standard time": "Africa/Lagos", "gtb standard time": "Europe/Bucharest",
  "e. europe standard time": "Europe/Chisinau", "fle standard time": "Europe/Kiev", "egypt standard time": "Africa/Cairo", "south africa standard time": "Africa/Johannesburg",
  "israel standard time": "Asia/Jerusalem", "middle east standard time": "Asia/Beirut", "turkey standard time": "Europe/Istanbul", "russian standard time": "Europe/Moscow",
  "arab standard time": "Asia/Riyadh", "arabic standard time": "Asia/Baghdad", "e. africa standard time": "Africa/Nairobi", "iran standard time": "Asia/Tehran",
  "arabian standard time": "Asia/Dubai", "pakistan standard time": "Asia/Karachi", "west asia standard time": "Asia/Tashkent", "india standard time": "Asia/Kolkata",
  "sri lanka standard time": "Asia/Colombo", "nepal standard time": "Asia/Kathmandu", "bangladesh standard time": "Asia/Dhaka", "myanmar standard time": "Asia/Yangon",
  "se asia standard time": "Asia/Bangkok", "china standard time": "Asia/Shanghai", "singapore standard time": "Asia/Singapore", "taipei standard time": "Asia/Taipei",
  "w. australia standard time": "Australia/Perth", "tokyo standard time": "Asia/Tokyo", "korea standard time": "Asia/Seoul",
  "cen. australia standard time": "Australia/Adelaide", "aus central standard time": "Australia/Darwin", "e. australia standard time": "Australia/Brisbane",
  "aus eastern standard time": "Australia/Sydney", "tasmania standard time": "Australia/Hobart", "new zealand standard time": "Pacific/Auckland",
});

/** The zone by its IANA name, or as it was written when it is not one of those above. */
export function ianaZone(zone: string): string {
  const name = zone.trim();
  return WINDOWS[name.toLowerCase()] ?? /^\/.*\/([A-Za-z_]+\/[A-Za-z_+\-/0-9]+)$/.exec(name)?.[1] ?? name;
}

/** The zones above, one for each clock people live by. */
export const zonesPeopleUse = (): string[] => [...new Set(Object.values(WINDOWS))];
