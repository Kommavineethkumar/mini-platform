// A calendar file names its time zones. Most write the IANA name ("Europe/Berlin"); Outlook and Exchange write Windows' own
// names, and some older tools put the IANA name at the end of a path. Here every one of those becomes the IANA name.
// From the Unicode "windowsZones" table (one place per name).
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
  // Fewer people live in these. They come after the others, which a clock described in a file is compared with first.
  "aleutian standard time": "America/Adak", "marquesas standard time": "Pacific/Marquesas", "pacific standard time (mexico)": "America/Tijuana", "mountain standard time (mexico)": "America/Mazatlan", "yukon standard time": "America/Whitehorse",
  "easter island standard time": "Pacific/Easter", "eastern standard time (mexico)": "America/Cancun", "haiti standard time": "America/Port-au-Prince", "cuba standard time": "America/Havana", "turks and caicos standard time": "America/Grand_Turk",
  "paraguay standard time": "America/Asuncion", "venezuela standard time": "America/Caracas", "central brazilian standard time": "America/Cuiaba", "tocantins standard time": "America/Araguaina", "sa eastern standard time": "America/Cayenne",
  "greenland standard time": "America/Godthab", "montevideo standard time": "America/Montevideo", "magallanes standard time": "America/Punta_Arenas", "saint pierre standard time": "America/Miquelon", "bahia standard time": "America/Bahia",
  "azores standard time": "Atlantic/Azores", "cape verde standard time": "Atlantic/Cape_Verde", "sao tome standard time": "Africa/Sao_Tome", "libya standard time": "Africa/Tripoli", "namibia standard time": "Africa/Windhoek",
  "sudan standard time": "Africa/Khartoum", "south sudan standard time": "Africa/Juba", "jordan standard time": "Asia/Amman", "syria standard time": "Asia/Damascus", "west bank standard time": "Asia/Hebron",
  "kaliningrad standard time": "Europe/Kaliningrad", "belarus standard time": "Europe/Minsk", "volgograd standard time": "Europe/Volgograd", "astrakhan standard time": "Europe/Astrakhan", "saratov standard time": "Europe/Saratov",
  "russia time zone 3": "Europe/Samara", "azerbaijan standard time": "Asia/Baku", "georgian standard time": "Asia/Tbilisi", "caucasus standard time": "Asia/Yerevan", "mauritius standard time": "Indian/Mauritius", "afghanistan standard time": "Asia/Kabul",
  "ekaterinburg standard time": "Asia/Yekaterinburg", "qyzylorda standard time": "Asia/Qyzylorda", "central asia standard time": "Asia/Bishkek", "omsk standard time": "Asia/Omsk", "n. central asia standard time": "Asia/Novosibirsk",
  "altai standard time": "Asia/Barnaul", "tomsk standard time": "Asia/Tomsk", "north asia standard time": "Asia/Krasnoyarsk", "w. mongolia standard time": "Asia/Hovd", "north asia east standard time": "Asia/Irkutsk", "ulaanbaatar standard time": "Asia/Ulaanbaatar",
  "north korea standard time": "Asia/Pyongyang", "aus central w. standard time": "Australia/Eucla", "transbaikal standard time": "Asia/Chita", "yakutsk standard time": "Asia/Yakutsk", "vladivostok standard time": "Asia/Vladivostok",
  "west pacific standard time": "Pacific/Port_Moresby", "lord howe standard time": "Australia/Lord_Howe", "bougainville standard time": "Pacific/Bougainville", "central pacific standard time": "Pacific/Guadalcanal", "norfolk standard time": "Pacific/Norfolk",
  "magadan standard time": "Asia/Magadan", "sakhalin standard time": "Asia/Sakhalin", "russia time zone 10": "Asia/Srednekolymsk", "russia time zone 11": "Asia/Kamchatka", "fiji standard time": "Pacific/Fiji", "chatham islands standard time": "Pacific/Chatham",
  "tonga standard time": "Pacific/Tongatapu", "samoa standard time": "Pacific/Apia", "line islands standard time": "Pacific/Kiritimati", "utc-11": "Pacific/Pago_Pago", "utc-09": "Pacific/Gambier", "utc-08": "Pacific/Pitcairn", "utc-02": "America/Noronha", "utc+12": "Pacific/Tarawa", "utc+13": "Pacific/Fakaofo",
  "coordinated universal time": "UTC", "tzone://microsoft/utc": "UTC",
});

/** The zone by its IANA name, or as it was written when it is not one of those above. */
export function ianaZone(zone: string): string {
  const name = zone.trim();
  return WINDOWS[name.toLowerCase()] ?? /^\/.*\/([A-Za-z_]+\/[A-Za-z_+\-/0-9]+)$/.exec(name)?.[1] ?? name;
}

/** The zones above, one for each clock people live by. */
export const zonesPeopleUse = (): string[] => [...new Set(Object.values(WINDOWS))];
