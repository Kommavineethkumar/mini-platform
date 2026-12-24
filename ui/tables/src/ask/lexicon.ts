// The English a question is typed in: which words mean the same, which carry no meaning of their own, and which are so ordinary
// that they must never be taken for a misspelt column. Kept apart from read.ts so that a word is added here and nowhere else.

const say = (to: string, words: string): [string, string][] => words.split(" ").map((w) => [w, to]);

/** Words that ask for the same thing, as the one word the grammar knows. */
export const SAME = new Map<string, string>([
  ...say("average", "average averages averaged avg mean ave"),
  ...say("median", "median midpoint"),
  ...say("total", "total totl toal totals totalled totaled sum sums summed tot"),
  ...say("highest", "highest biggest largest greatest maximum max"),
  ...say("lowest", "lowest smallest minimum min"),
  ...say("fewest", "fewest least"),
  ...say("latest", "latest newest"),
  ...say("earliest", "earliest oldest"),
  ...say("different", "different distinct unique"),
  ...say("over", "over above exceeding exceeds exceed >"),
  ...say("under", "under below <"),
  ...say("more", "more greater higher bigger larger"),
  ...say("less", "less fewer lower smaller"),
  ...say("atleast", ">="),
  ...say("atmost", "<="),
  ...say("is", "is are was were be been equals equal ="),
  ...say("except", "except unless excluding exclude ignoring besides excepting"),
  ...say("until", "until till through thru"),
  ...say("empty", "empty blank missing unknown"),
  ...say("contains", "contains contain containing mentions mention mentioning including includes include"),
  ...say("versus", "vs versus v against"),
  ...say("compare", "compare comparing compared comparison"),
  ...say("per", "per each every"),
  ...say("has", "has have had having got"),
  ...say("percent", "percent percentage percentages pct"),
  ...say("share", "share shares proportion fraction portion"),
  ...say("youngest", "youngest"),
  ...say("busiest", "busiest"),
  ...say("quietest", "quietest slowest"),
]);

/** Words a question can hold without asking for anything more by them. Every other word has to be understood. */
export const QUIET = new Set(("a an the of in on at for to with and , ; f F is has do did does i we me my our us you your they them their he she his her it its there these those that " +
  "please show tell give see can could would will want need know like just only also all everything overall altogether together so then now what as from here whole entire been being any some hey hi ok pls plz thanks thank by-f ever does'nt exactly really actually live lives living column").split(" "));

/** Words of the grammar and of plain talk. Never a misspelt column, and a value of the table only right after its column ("status is open") or in quotation marks. */
export const COMMON = new Set([...SAME.keys(), ...QUIET, ...("who whom whose which how much many when where why while if or not no none nor without apart other others than between before after since during within up down out off into onto over " +
  "count counting number often times time add adding most least top bottom first last next past previous current this today yesterday tomorrow day days week weeks month months quarter quarters year years daily weekly monthly quarterly yearly annual annually " +
  "group grouped split broken breakdown sort sorted descending ascending alphabetical alphabetically common frequent popular expensive cheap cheapest spend spent spending cost costs pay paid paying money worth value values " +
  "typical increase decrease rise drop normally usually recent recently weekend weekends weekday weekdays dayofweek things stuff ones goes went comes came takes makes " +
  "monday mondays tuesday tuesdays wednesday wednesdays thursday thursdays friday fridays saturday saturdays sunday sundays " +
  "yes true false filled but only least half ratio difference trend change growth still already yet one two three").split(" ")]);

/** One small slip away from a word people do put at the head of a column, and a real word itself: "county" is not a misspelt "country". */
export const REAL = new Set("county country contract contact prize price produce product state stage store score stone grade trade grape place plate plane rating ration mouth month moth course coarse source quality quantity costume custom customs party parts seller cellar teller holder folder order border older owner tower total totem sales scales sale scale house hours horse units unite items times title tithe tasks tanks teams terms notes votes cause clause region reason season session person parson prison device advice advise detail retail marked market manger manager meeting meting fleeting income outcome".split(" "));

/** Single rows of a table, whatever the table is about. */
export const ROW = new Set("row entry record line transaction".split(" "));
/** What a row may stand for. Counted as rows only when the table shows some sign of being about them. */
export const ROW_OF = new Set("order purchase payment expense sale invoice bill receipt booking visit task ticket job response respondent answer reply shipment delivery appointment meeting trip call request issue contact".split(" "));
export const MONEY_ROW = new Set("order purchase payment expense sale invoice bill receipt booking".split(" "));

/** Verbs and nouns that point at the money of a table going out. */
export const SPENDING = new Set("spend spent spending spendings cost costs costed pay paid paying money expense expenses payments purchases worth buy bought".split(" "));

/** Other names people give a column. Words of one line stand for each other. */
export const ALIKE: string[][] = [
  "customer client buyer".split(" "), "employee staff worker colleague".split(" "), "product item article".split(" "), "category type kind".split(" "),
  "quantity qty unit piece".split(" "), "city town".split(" "), "shop store merchant vendor supplier payee seller".split(" "), "department dept".split(" "),
  "country nation".split(" "), "rating score stars".split(" "), "description detail what".split(" "), "company organisation organization business".split(" "), "hour hr".split(" "),
  "salary wage".split(" "), "email mail".split(" "), "phone telephone mobile".split(" "),
];
/** People by what they are, in a table that only calls them by name. */
export const MEMBERS = new Set("employee staff worker colleague member student guest attendee participant player volunteer patient".split(" "));
export const PEOPLE = new Set("person people everybody everyone somebody someone who".split(" "));

export const NUMBERS = new Map("two three four five six seven eight nine ten eleven twelve".split(" ").map((w, i) => [w, i + 2]));
