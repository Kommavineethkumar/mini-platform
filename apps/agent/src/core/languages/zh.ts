// How rules are said in Chinese, simplified and traditional (person-rule-languages.ts).
// `ja.ts` shares the clock and the closing checks below: both languages put the hour before "before".
import type { RuleTable } from "./shared";

type Pairs = [string, string][];

// ---------------------------------------------------------------- shared with Japanese

/** A number of hours or money in Chinese numerals: "十点", "五百元", before what says it is one. */
const DIGITS = "一二三四五六七八九", NUMERAL = "[〇零一二两兩三四五六七八九十百千万萬\\d.]";
const numeral = (said: string, n: number | string, next: string): [string, string] => [`(?<!${NUMERAL})${said}(?=${next})`, String(n)];
export function numerals(hour: string, money: string): Pairs {
  const small = (n: number): string => (n < 10 ? DIGITS[n - 1] : `${n < 20 ? "" : "二"}十${n % 10 ? DIGITS[(n % 10) - 1] : ""}`);
  const tens = [..."十百千万"].flatMap((unit, u) => [...DIGITS].map((d, i): [string, string] => numeral(`${d === "二" ? "[二两兩]" : d}${unit === "万" ? "[万萬]" : unit}`, `${i + 1}${"0".repeat(u + 1)}`, money)));
  return [
    ...Array.from({ length: 24 }, (_x, i) => i + 1).map((n) => numeral(n === 2 ? "[二两兩]" : small(n), n, hour)), numeral("[零〇]", 0, hour),
    ...tens, numeral("一?百", 100, money), numeral("一?千", 1000, money), numeral("十", 10, money),
  ];
}
/** Hours said with a part of the day become the reader's: "9:30 pm". Where the part does not settle it, nothing is changed. */
export function clocks(part: { morning: string; noon: string; afternoon: string; dusk: string; evening: string; small: string; nextDay: string }, range: string, between: string): Pairs {
  const at = (said: string, hours: string, to: string): [string, string] => [`(?:${said}) ?0?(${hours}):(\\d\\d)(?! ?[ap]m)`, to];
  const list = (from: number, to: number) => Array.from({ length: Math.max(0, to - from + 1) }, (_x, i) => to - i).join("|");
  const R = ` ?(?:${range}) ?`, T = (h: string) => `0?(${h}):(\\d\\d)`, bare = "(?! ?[ap]m)";
  const out: Pairs = [
    [`(?:${part.nextDay}) ?(?=(?:${part.morning}|${part.small}))`, " "], at(part.nextDay, "1[01]|[1-9]", "$1:$2 am"),
    at(part.morning, "1[01]|[1-9]", "$1:$2 am"), at(part.noon, "12|[12]", "$1:$2 pm"), at(part.noon, "11", "$1:$2 am"),
    at(`${part.afternoon}|${part.dusk}|${part.evening}|${part.small}`, "1[3-9]|2[0-3]", "$1:$2"), at(part.afternoon, "1[01]|[1-9]", "$1:$2 pm"), at(part.afternoon, "0", "12:$2 pm"), at(part.dusk, "[3-8]", "$1:$2 pm"),
    at(`${part.evening}|${part.small}`, "12|24|0", "0:$2"), at(part.evening, "1[01]|[5-9]", "$1:$2 pm"), at(`${part.evening}|${part.small}`, "[1-4]", "$1:$2 am"), at(part.small, "[56]", "$1:$2 am"), at(part.small, "9|1[01]", "$1:$2 pm"), at(part.morning, "0", "0:$2"),
  ];
  // The second hour of a range is said without its half of the day: "下午2点到4点" ends at four in the afternoon.
  for (let a = 1; a <= 12; a++) {
    const one = `(?<!\\d)0?(${a}):(\\d\\d)`, h = a % 12;
    if (h < 11) out.push([`${one} pm${R}${T(list(h + 1, 11))}${bare}`, "between $1:$2 pm and $3:$4 pm"], [`${one}${R}${T(list(h + 1, 11))} ?am`, "between $1:$2 am and $3:$4 am"]);
    if (h >= 8) out.push([`${one} pm${R}${T(list(1, h - 1))}${bare}`, "between $1:$2 pm and $3:$4 am"]);
    if (h) out.push([`${one} am${R}${T("12")}${bare}`, "between $1:$2 am and 12:$4 pm"]);
    if (h > 1) out.push([`${one} am${R}${T(list(1, h - 1))}${bare}`, "between $1:$2 am and $3:$4 pm"]);
    if (h >= 6) out.push([`${one}${R}${T(list(1, h - 1))} ?am`, "between $1:$2 pm and $3:$4 am"]);
    if (h < 11) out.push([`${one} am${R}${T(list(h + 1, 11))}${bare}`, "between $1:$2 am and $3:$4 am"]);
  }
  const any = "(\\d{1,2}:\\d\\d(?: [ap]m)?)", end = ` ?(?:${between})?`;
  return [...out,
    [`(\\d{1,2}:\\d\\d [ap]m)${R}(\\d{1,2}:\\d\\d [ap]m)${end}`, "between $1 and $2"], [`(\\d{1,2}:\\d\\d [ap]m)${R}((?:1[3-9]|2\\d):\\d\\d)${end}`, "between $1 and $2"],
    [`(?<!\\d)((?:0|00|0?[7-9]|1[0-2]|1[89]|2\\d):\\d\\d)${R}(\\d{1,2}:\\d\\d pm)${end}`, "between $1 and $2"], [`(?<!\\d)((?:0|00|1[3-9]|2\\d):\\d\\d)${R}(\\d{1,2}:\\d\\d am)${end}`, "between $1 and $2"],
    [`(?<!\\d)((?:1[3-7]):\\d\\d)${R}((?:1[3-9]|2\\d):\\d\\d)${bare}${end}`, "between $1 and $2"], [`(?<!\\d)((?:\\d|0\\d|1[0-289]|2\\d):\\d\\d)${R}(\\d{1,2}:\\d\\d)${bare}${end}`, "between $1 and $2"],
    [`${any}${R}${any}`, "unread"], [`(between \\S+(?: [ap]m)? and \\S+(?: [ap]m)?) (?:${between})`, "$1"],
  ];
}
/** The days and times of the reader's English, one or several that go together ("on weekdays after 18:00"). */
const DAY = "(?:sun|mon|tues|wednes|thurs|fri|satur)day";
const WHEN = `(?:(?:before|after) (?:\\d{1,2}:\\d\\d(?: [ap]m)?|noon)|between \\d{1,2}:\\d\\d(?: [ap]m)? and \\d{1,2}:\\d\\d(?: [ap]m)?|on week(?:ends|days)|${DAY}(?: (?:to|or) ${DAY})*|in the (?:morning|afternoon|evening)|at night)`;
export const times = (of: string) => `${WHEN}(?: ?(?:${of})? ?${WHEN})*`;
const DOING = "(?:send|reply|contact|email|post|share|forward|buy|pay|spend|order|subscribe|book|delete|install|change|edit|create|open)";
/** What stands last in both lists: a sentence that says more than one check can hold goes to the agent ("unread" is no word of the reader's). */
export const CLOSING: Pairs = [
  // Another wish after the comma, or a second doing.
  [`(?<=\\b(?:never|only|${DOING.slice(3, -1)})\\b[^,;]*),(?!\\d{3})(?=[^,;]*\\b(?:never|only|${DOING.slice(3, -1)})\\b)`, ";"], [",(?! ?unless|\\d{3})", " "],
  ["\\bask me before(?=.*\\bnever\\b)|(?<=\\bnever\\b.*)\\bask me before", "unread"],
  // "Only" beside a "no" or a question can be meant either way round; hours that are said twice are two rules.
  ["^(?=.*\\bonly\\b)(?=.*\\b(?:ask me|without)\\b)", "unread"], ["\\b(?:before|after|between)\\b(?=.*\\bbetween\\b)|\\bbetween\\b(?=.*\\b(?:before|after)\\b)|\\bbefore\\b(?=.*\\bbefore\\b(?! *$))|\\bafter\\b(?=.*\\bafter\\b)", "unread"],
  ["\\b(?:in the|at night)\\b(?=.*\\b(?:in the|at night)\\b)", "unread"],
  // "After midnight" is no end of a day, and "only before 6" does not say which six.
  ["after (?:0?0:00|24:00|12:00 am)|midnight", "unread"], ["(?<=only (?:\\S+ )*)(?:before 0?[1-8]|after 0?[1-7]):\\d\\d(?! [ap]m)", "unread"],
  [`outside (${times("")})`, "only $1"],
  // A name nothing says a thing goes to: an app, a brand, somebody's mail.
  ["(?<!(?:to|with|or|but|reply|contact|email|book) )<p\\d>", "unread"], ["(?<=to anyone but .*)(?<!or )(?<!but )<p\\d>", "unread"],
  // "Ask me over 5000": money is spent.
  ["^(?!.*\\b(?:buy|pay|spend|order|purchase|subscribe|book|send|reply|contact|email|post|share|forward|delete|install|change|edit|open|meeting|message)\\b)(?=.*\\bover \\S*\\d)", "spend"],
];

// ---------------------------------------------------------------- Chinese

/** Simplified letters whose traditional form differs, in pairs: the lists are written in simplified ones and read both. */
const PAIRS = "问問确確认認请請从從现現开開后後记記绝絕远遠对對过過没沒经經许許应應该該给給与與联聯点點时時钟鐘间間个個周週礼禮万萬块塊钱錢币幣欧歐镑鎊东東费費购購买買订訂单單讯訊会會议議约約电電话話邮郵发發布佈贴貼转轉动動复復写寫删刪装裝软軟编編辑輯变變读讀访訪进進里裡别別仅僅总總无無须須权權紧緊况況让讓诉訴谁誰说說两兩账帳历曆阅閱预預网網为為严嚴获獲征徵见見输輸载載医醫术術诊診药藥产產试試资資贷貸离離职職辞辭员員猎獵头頭师師遗遺养養赡贍讼訟书書签簽证證疗療忧憂郁鬱怀懷脏髒种種调調临臨肿腫红紅爱愛车車债債涨漲体體检檢业業务務库庫备備还還项項组組队隊区區条條笔筆录錄帮幫据據结結构構选選择擇设設计計划劃报報标標题題实實际際码碼链鏈关關闭閉线線销銷统統达達办辦图圖习習惯慣将將级級样樣双雙观觀节節传傳这這视視频頻冲衝吗嗎连連随隨尽盡货貨门門监監护護补補减減丧喪辅輔导導询詢处處么麼号號规規评評审審论論汇彙启啟训訓准準旧舊专專闲閒饭飯杂雜场場团團抚撫态態价價额額测測验驗锁鎖们們页頁户戶简簡运運错錯语語览覽创創责責则則谢謝烦煩参參续續卖賣财財热熱觉覺纷紛继繼饰飾顾顧盘盤断斷声聲脑腦纪紀内內决決机機长長银銀质質层層讨討违違触觸馈饋纠糾采採挥揮".match(/../gu)!;
export const TRAD = new Map<string, string>();
for (const p of PAIRS) { const [a, b] = [...p]; if (a !== b) TRAD.set(a, b); }
TRAD.set("里", "裡裏"); TRAD.set("账", "帳賬"); TRAD.set("帖", "貼"); TRAD.set("复", "復複覆"); TRAD.set("周", "週");
/** The pattern for both ways of writing; "_" stands for a space that may be there. */
export const both = (p: string): string => { let set = false; return [...p].map((c, i, all) => { if (c === "[" && all[i - 1] !== "\\") set = true; else if (c === "]" && all[i - 1] !== "\\") set = false; else if (c === "_") return " ?"; const t = TRAD.get(c); return t ? (set ? c + t : `[${c}${t}]`) : c; }).join(""); };

const ME = "我们?", OK = "(?:同意|许可|允许|确认|批准|授权|点头)", ASK = `(?:问过?(?:一下|一声|一问)?${ME}(?!的(?!情况))(?:一下|一声)?|问问${ME}(?!的)|(?:跟|和|向|同|与)${ME}(?:先)?(?:确认|商量|请示|核实)(?:一下|一声)?|请示${ME}|(?:征求|征得|得到|取得|获得|经过?|获)(?:得)?${ME}的?(?:同意|许可|允许|意见|确认|批准|授权)|(?:让|由|等|请|给)${ME}(?:先)?(?:确认|同意|批准|过目)(?:一下)?)`;
const W = times("的|在"), PEOPLE = "<p\\d>(?:_(?:和|跟|与|及|以及|或|或者|还是|、|,|&)_<p\\d>)*", TO = "(?:给|跟|和|与|向|对|同)", SOMEONE = "(?:的)?_(?:任何|其他|其它|别的|所有)?(?:人|谁)?";
const T = "(\\d{1,2}:\\d\\d(?: [ap]m)?)", MONEY = "(?<![\\d:.])([¥$€£₹]?\\d[\\d,.]*)_(万|千)?_(?:(元|块钱?|人民币)|(美元|欧元|日元|英镑|卢比))?";
const DAYS: Pairs = ([["一", "monday"], ["二", "tuesday"], ["三", "wednesday"], ["四", "thursday"], ["五", "friday"], ["六", "saturday"], ["[日天]", "sunday"]] as const).map(([c, d]) => [c, d]);
const NOT = "(?:不要再|别再|不再|不要|不准|不许|不得|不能|不可以|不可|不应该?|不该|不允许|请勿|切勿|勿|禁止|严禁|切忌|绝不|决不|从不|永不|别(?!人|的|处|墅|名)|不(?!要|同意))";

const said: Pairs = [
  ["(?<=\\S)\\s*\\n\\s*(?=\\S)", "; "], ["(?:[哦喔啊吧呀啦哈]|谢谢|多谢|感谢|拜托了?|好吗)*[。!~]*\\s*$", " "],
  ["^(?:请|麻烦|拜托|规则:|记住[:,]?|从现在(?:开始|起)[,]?|从今(?:天|以)后[,]?|以后|今后[,]?|往后|以后都|你|mini)+", " "], ["(?<![邀申聘])请(?![示假客教])|麻烦你?", " "],
  // Asks to be asked less.
  [`(?:不要|别|不用|不必|无需|无须|不需要)_(?:再|每次都?|总是?|老是?|一直|都|事事都?|什么都)*_(?:来)?(?:${ASK}|${ME}确认|${ME}(?:的)?(?:同意|批准)|确认(?=$|[,。]|了))了?`, "never ask me again"],
  // "Without asking me".
  [`(?:在)?_(?:没有?(?:经过|得到|征得|获得|取得)?|未(?:经过?|得到|征得|获得|取得)?|不经过?)_(?:${ME}的?)?(?:事先|提前)?(?:的)?${OK}(?:的情况下|之前|以前|前)?_[,]?_就?`, "without asking me"],
  [`(?:在)?_(?:没有?|未|不)(?:先|事先|提前)?${ASK}(?:的情况下|之前|以前|前)?_[,]?_就?`, "without asking me"], [`(?:在)?${ME}(?:没有?|还没有?|未)?(?:明确)?(?:${OK}|说可以|说行)(?:之前|以前|前)_[,]?`, "without asking me"], ["擅自|私自|自作主张", "without asking me"],
  // Not a "no", or not of this kind.
  ["(?:要不要|是不是|能不能|可不可以|会不会|需不需要|不_(?:超过|高于|多于|大于|超出))|不(?:用|必|需要|一定|是|管|论|但|仅|光|只|止|过(?!问)|同(?!意)|知道|想|太|少于|到|行|好|会|错|如|同样|然|久|断|时|足|小心|清楚)|无需|无须", "unread"],
  // Exceptions: the reader makes them a question.
  ["^除非([^,;。]+),_(?:否则|不然|要不然?)?_(.+)$", "$2 , unless so"], ["[,]?_除非[^。;]*$", ", unless so"], ["一律|一概", " "], ["[,(]?_(?:紧急|特殊)情况(?:除外|例外)\\)?$|[,(]?_急事(?:除外|例外)\\)?$", ", unless so"],
  ["^(?:除了?_)(?:紧急|特殊)(?:情况|事件)_(?:以外|之外|外)?_[,]?_(.+)$", "$1 , unless so"], ["^(?:紧急|特殊)(?:情况|事件)(?:除外|例外|以外|之外)_[,]?_(.+)$", "$1 , unless so"],
  // Ask first.
  [`(?<!(?<!(?:安排|预约|预定|预订|约|接受|添加|创建|新建)[^,。;]{0,8})(?:会议?|日程|见面)_)(?<!(?:点|分|\\d|[日天一二三四五六末])_)(?:之前|以前|前)_[,]?_(?:都|也|请|你|一定|务必|必须|需要?|要|得|应该?|记得|麻烦|最好)*_(?:先|事先|提前)?_(?:${ASK}|通过${ME}|(?<=要|得|需|须)_${ME}的?${OK})_(?:才行|才可以|再说)?`, "ask me before"],
  [`(?:都|也|一定|务必|必须|需要?|要|得|应该?|记得|只有)*_(?:先|事先|提前)_(?:${ASK})_(?:之后|以后|后)?_[,]?_(?:再|才能|才可以|才|然后)?`, "ask me before"],
  [`(?:都|一定|务必|必须|只有|需要?|要|得)*_(?:在)?(?:${ASK}|${ME}${OK})_(?:之后|以后|后|了)?_[,]?_(?:再|才能|才可以|才准|才)`, "ask me before"], [`(?:都|一定|务必|必须|需要?|要|得|应该?|记得)+_(?:${ASK}|${ME}的?${OK})_(?:才行|才可以)?$`, "ask me before"],
  // Whom.
  ["(?<=<p\\d>)_(?:先生|女士|小姐|太太|老师|经理|同学|总)", " "],
  [`除了?_(${PEOPLE})_(?:以外|之外|外)?${SOMEONE}_[,]?(?=_(?:的|都|谁|别的|其他|任何|所有|${TO}|${NOT}|发|安排|在|只|$|\\S*ask|without))`, "to anyone but $1"], [`${TO}?_(${PEOPLE})_(?:以外|之外)${SOMEONE}`, "to anyone but $1"], [`[,(]?_(${PEOPLE})_(?:除外|例外)\\)?`, "to anyone but $1"],
  [`(?:只|仅)_(?:能|可以|可|许|准|允许|限)?_((?:发送|发|回复|分享|转发|联系|安排|约)?(?:邮件|消息|信息|会议)?)_(?:给|跟|和|与|向|同)?_(${PEOPLE})(?!_的)`, "$1 only to $2"],
  ["(?:用|通过|从|来自|在|上)_<p\\d>|<p\\d>_(?:上|里|群|频道|平台|公司|团队|部门|账号|账户|们|家)", "unread"], ["(<p\\d>)_(?:和|跟|与|及|以及|或|或者|还是|、|,|&)_(?=<p)", "$1 or"],
  [`${TO}_(<p\\d>)_的_(?=会|日程|约会|电话会议|见面)`, "to $1"], ["(?<=回复?_)(<p\\d>)_的_(?=邮件|消息|信息|短信|电子邮件)", "to $1"], [`${TO}_(?=<p)`, "to"], ["<p\\d>_的", "unread"],
  // Hours.
  ...numerals("_(?:点|时(?!候|间|常))", "_(?:元|块|美元|欧元|人民币|英镑|卢比|日元)"),
  ["(?<![\\d:.])(\\d{1,2})_(?:点钟?|时)_半", "$1:30"], ["(?<![\\d:.])(\\d{1,2})_(?:点|时)_一刻", "$1:15"], ["(?<![\\d:.])(\\d{1,2})_(?:点|时)_三刻", "$1:45"], ["(?<![\\d:.])(\\d{1,2})_(?:点|时)_三十分?", "$1:30"], ["(?<![\\d:.])(\\d{1,2})_(?:点|时)_([0-5]\\d)_分?(?![\\d元块])", "$1:$2"], ["(?<![\\d:.])(\\d{1,2})_(?:点钟?|时(?!候|间|常))整?", "$1:00"],
  ["(?<![\\d:.,¥$€£])(\\d{1,2})_(到|至|-|~|〜)_(?=(?:\\S{2,3}_)?\\d{1,2}:\\d\\d)", "$1:00 $2"],
  ...clocks({ morning: "上午|早上|早晨|清晨|清早|一早|早", noon: "中午", afternoon: "下午|午后", dusk: "傍晚", evening: "晚上|晚间|夜晚|夜里|晚", small: "凌晨|深夜|半夜|午夜", nextDay: "第二天|次日|隔天|翌日" }, "到|至|-|~|〜", "之间|期间|这段时间|这个时间段"),
  [`早于_${T}|${T}_(?:之前|以前|前(?!后|天|台))`, "before $1$2"], [`晚于_${T}|(?:过了?_)?${T}_(?:之后|以后|过后|往后|后(?!天|台))|过了?_${T}|从_${T}_(?:开始|起)(?!的)|${T}_(?:起|开始)_?(?=,|就|便)`, "after $1$2$3$4$5"],
  ["正?中午_(?:12:00 pm)?_(?:之前|以前|前)|正午_(?:之前|以前|前)", "before noon"], ["正?中午_(?:之后|以后|后)|正午_(?:之后|以后|后)", "after noon"],
  ["上午|早上|早晨|清晨|每天早上", "in the morning"], ["下午|午后", "in the afternoon"], ["傍晚|晚上|晚间|夜晚", "in the evening"], ["深夜|大半夜|半夜|夜间|夜里", "at night"], ["每天_的?_(?=in the|at night|before|after|between)", " "],
  // Days.
  ["每个?_(?=[周星礼工双])", " "], ["(?:周|星期|礼拜)六_[、和跟与及]?_(?:周|星期|礼拜)?[日天](?!程|记)|周末|双休日", "on weekends"], ["工作日|平日", "on weekdays"],
  ...DAYS.map(([c, d]): [string, string] => [`(?:周|星期|礼拜)${c}(?![程记期]|[周星]期)`, d]),
  ...DAYS.flatMap(([c, d]): Pairs => [[`(?<=day)_(?:到|至|-|~|〜)_${c}(?![一二三四五六点定起程记])`, `to ${d}`], [`(?<=day)_、?_${c}(?![定起点直个次些切般旦下向\\d]|_\\d)`, `or ${d}`]]), [`(?<=day)_(?:到|至|-|~|〜)_(?=${"(?:sun|mon|tues|wednes|thurs|fri|satur)"}day)`, "to"], ["(?:从)_(?=\\w+day to )", " "],
  ["(?<=day|weekends|weekdays)_(?:之前|以前|前)", "unread"], ["(?<=day|weekends|weekdays)_(?:之后|以后|后)", "unread"],
  // Money. "Not over 100" stays a "no" beside it.
  [`(?:单笔|单次|每次|每笔|一次性?)?_(?:(?:超过了?|大于|高于|多于|超出)_${MONEY}|${MONEY}_以上)`, "over $1$5$2$6 <$3$7>$4$8"], ["<(?:[元圆]|[块塊][钱錢]?|人民[币幣])>", "cny"], ["<>", " "],
  // Doings.
  ["(?:预订|预约|预定|安排|排(?=_(?:在|到|会|日程|before|after|between))|(?<![大合节条违契邀制])约(?!会(?!议)|束|定|好))(?:了|上)?", "book"], ["(?:接受|答应|同意)(?=.*(?:邀请|会议|约会))", "book"], ["(?:新建|创建|添加|增加|新增|加)", "create"],
  ["(?:电话|视频|线上)?会议(?:邀请)?(?!室|纪要|记录)|(?:开|约)会(?!时|的时|议)|日程(?!表)|会面|见面|活动(?=$|[,。]|_(?:before|after|between|安排))|通话", "meeting"], ["(?<=book (?:\\S+ )*)会(?!员|计|长|场|馆|话|费)|(?<=的)_会(?=_?(?:$|[,。]|都|book))", "meeting"],
  ["(?:写|寄|传|(?<![转群])发送?)_(?:电子邮件|电邮|邮件|信息|消息|短信|简讯|讯息|微信|私信|e-?mail|信)", "send message"], ["(?:发送|发布|发表|发帖|发出|转发|分享|群发)(?!会)", "send"], ["(?:回复|回信|回(?=_?(?:to|<p|邮件|消息|信息|短信|微信|信)))", "reply"], ["联系(?!人|方式)", "contact"], ["(?<![开出头理批研沙触激爆突先启])发(?![票现生展货型起挥烧明言呆财热票达育觉])(?:到|去)?", "send"], ["(?:电子邮件|电邮|邮件|消息|信息|短信|简讯|讯息|私信|帖子|贴文|e-?mail)(?!箱|列|来源)", "message"],
  ["(?:购买|购物|采购|买(?!家|卖|单)|付款|支付|付钱|付费|下单|订购|结账|下订单|付(?!出))", "buy"], ["订阅", "subscribe"], ["花(?:费|钱|掉)|消费(?!者)|开销|费用|支出|开支|花_(?=over|任何钱|我?的?钱|\\d)", "spend"], ["订单", "order"], ["钱", "money"],
  ["(?:删除|删掉|删|移除|清除)", "delete"], ["(?:安装|装(?!修|饰|备|载))", "install"], ["(?:修改|更改|编辑|改动|改(?!天|成|为|到|期|变|进|善|用|签)|更新)", "change"], ["写_?(?:东西|入|进)?(?=.*<k\\d>)|(?<=<k\\d>.*)写_?(?:东西|入|进)?", "edit"], ["(?:打开|访问|浏览|使用|(?<!应)用(?!户|品|途|来|于|餐)|读取|读|查看|看(?!到|来|病|医)|进入|碰|动(?!态|作|画))", "open"],
  ["(?:电脑)?(?:软件|程序|软体|程式)", "software"], ["应用(?:程序|程式)?", "app"], ["日历|行事历", "calendar"], ["(?:任何|什么|啥)_?(?:东西|事情?|内容)?(?:都|也)?(?=_(?:never|book|buy|send|delete|spend|install|change|open|pay|order|message|money|meeting|$|[,。]|不|别|没))", "anything"], ["(?:任何|其他|其它|别的)人|别人|谁(?=也|都|\\s)", "anyone"], ["任何_?(?:东西|事情?|内容)", "anything"], ["东西|事情|商品|物品", "things"], ["任何|所有(?=_(?:over|order))", "any"],
  // "No", and "only" where it stands with a day or an hour.
  [`(?:永远|绝对|千万|一定|从来|再也|再|都|也|就|务必|必须)*_${NOT}`, "never"],
  [`(?:只有_)?(?:在_)?(${W})_的?(?:时候|时间)?_才_(?:能|可以|会|允许|准|许)?`, "only $1"], [`(?:只|仅)_(?:能|可以|可|许|准|允许|限|会)?_((?:(?:book|meeting|message|send|buy|pay|spend|order) )+)(?:在|于|到)_(${W})`, "$1 only $2"], [`(?:只|仅)_(?:能|可以|可|许|准|允许|限|会)?_(?:在|于)?_(${W})`, "only $1"],
  [`(?:除了?_)(${W})_(?:以外|之外|外)?_的?(?:时间|日子)?_[,]?`, "outside $1"], [`(?:在)?_(${W})_(?:以外|之外)_的?(?:时间|日子)?`, "outside $1"], [`(?<=never .*),_(${W})_(?:除外|例外)`, "outside $1"],
  // An hour or a day said before "only" may stand outside it.
  [`(?<=(?:before|after|between|weekends|weekdays|day|morning|afternoon|evening|night)\\b.*)\\bonly\\b`, "unread"], ["^(?=.*\\bonly\\b)(?=.*\\bnever\\b)", "unread"],
  ["(?<=day|days|ends)_(?:全天|整天|一整天)", " "], ["(?<=\\bover\\b.*)_的?时候?(?=_,?_ask)", " "], ["(?:每次|单次|每笔|单笔)的?(?=_(?:spend|buy|order|message|send|book|over))", " "],
  // What joins, and what says nothing here.
  ["(?<=day|days|ends) ?,(?=_(?:before|after|between))", " "], [`(?<=(?:day|days|ends|\\d|am|pm|noon|morning|afternoon|evening|night) ?),(?=_(?:${W}))`, "or"], ["或者|或是|以及|还有|还是|[或和跟与及、]", "or"], ["也(?=_never)", " "],
  [`(?<=\\b(?:book(?: \\S+)* meeting|book|buy|pay|send|message|reply|delete|install|spend|order)_)的?(?:时候?)(?=_(?:,|never|ask|$))`, " "], ["去_(?=<k\\d>(?!.*(?:buy|send|order|post)))", "go to"], ["(?<=<k\\d>|calendar)_(?:里面?|中|上|内)", " "], ["(?:我的?)(?=_(?:calendar|money|<k|meeting))", "my"], ["给我", "to me"], ["帮我|替我|为我", " "], ["新_的?_(?=meeting|software|app)", "new"],
  ["(?:这个?|那个?)_(?=<k|app)", " "], ["的事$", " "], ["[的在把将给向去]", " "], ["了_(?=$|[,;]|ask|or)|(?<=delete|book|send|buy)_了", " "], ["[。;](?=_\\S)", ";"], ["。", " "],
];
export const rules: RuleTable = {
  code: "zh", name: "Chinese", joined: true, sign: new RegExp(both(`(?:${NOT}|无需|无须|不用|不必|不需要|问|擅自|私自|未经|没经|没有|除非|除了|只|仅|才|确认|同意|批准|征求|征得|许可|商量|请示|过目)`)),
  words: [...said.map(([p, to]): [string, string] => [both(p), to]), ...CLOSING],
};
