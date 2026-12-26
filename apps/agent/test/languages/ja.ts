import type { LanguageWords } from "./words";

const week = (...own: Record<string, unknown>[]) => ({ events: [
  { id: "e1", title: "リリースレビュー", start: "2026-03-12T15:00", end: "2026-03-12T16:00" }, { id: "e2", title: "チーム定例会議", start: "2026-03-16T09:30", end: "2026-03-16T10:00" },
  ...own.map((o, i) => ({ id: `p${i}`, private: true, start: "2026-03-12T09:00", end: "2026-03-12T10:00", ...o })),
] });
const SEE = "schedule.events.list.v1", NOTE = "notes.get.v1", BOARD = "teamboard.task.create.v1", MESSAGE = "platform.team.message.send.v1", MAIL = "mcp.gmail.send_email.v1", CHECKIN = "checkin.post.v1", FORM = "browser.fill.v1";
const note = (title: string, text: string) => ({ note: { id: "n1", title, text: `${title}\n${text}` } });
const SAM = { found: "one", name: "Sam Osei", phone: [{ value: "+44 7700 900123", label: "携帯" }], email: [{ value: "sam.osei@home.example" }], birthday: "1990-05-14" };
const SPENT = { month: "2026-03", total: 1840.5, entries: [{ id: "s1", what: "ホテル・アストリア ベルリン", amount: 389, date: "2026-03-03" }, { id: "s2", what: "さくら薬局", amount: 64.2, date: "2026-03-05" }] };

export const ja: LanguageWords = {
  rules: [
    // Times
    ["10時前に会議を入れないで", "Never book before 10"],
    ["午前9時半より前に予定を入れないでください", "Never book before 9:30 am"],
    ["10時より早い会議は入れないで", "Never book before 10"],
    ["夜10時以降はメールを送らないで", "Never send email after 10 pm"],
    ["夜10時から翌朝7時まではメッセージを送らないでください", "Never send messages between 10 pm and 7 am"],
    ["22:00〜7:00は送信しないこと", "Never send between 22:00 and 7:00"],
    ["午後2時から4時は予定を入れないで", "Never book between 2 pm and 4 pm"],
    ["10時前と18時以降は会議を入れないでください", "Never book before 10 or after 18:00"],
    ["18時までは誰にも連絡しないで", "Never contact anyone before 18:00"],
    ["深夜はメッセージを送らないで", "Never send messages at night"],
    ["正午より前にミーティングを入れないように", "Never book meetings before noon"],
    ["十時前に打ち合わせを入れるな", "Never book before 10"],
    // Days
    ["週末は会議を入れないこと", "Never book at the weekend"],
    ["土日は予定を入れるな", "Never book at the weekend"],
    ["平日の18時以降はミーティングを入れないでください", "Never book on weekdays after 18:00"],
    ["月曜から金曜の9時から17時までメールを送信しない", "Never send email from Monday to Friday between 9:00 and 17:00"],
    ["火曜と木曜は予約しないで", "Never book on Tuesday or Thursday"],
    ["月・水・金は会議を入れないで", "Never book on Monday, Wednesday or Friday"],
    ["毎週月曜の午前中は会議を入れないで", "Never book on Monday in the morning"],
    ["日曜日の買い物は禁止", "Never buy on Sundays"],
    ["水曜の午後に会議を入れちゃダメ", "Never book on Wednesday in the afternoon"],
    // Only, and "only" beside a "no"
    ["平日しか会議を入れないで", "Only book on weekdays"],
    ["会議は平日だけにして", "Only book on weekdays"],
    ["会議を入れていいのは10時以降だけ", "Only book after 10"],
    ["平日以外は会議を入れないでください", "Only book on weekdays"],
    ["週末だけはメールを送らないで", "Never send email at the weekend"],
    ["Samにだけメッセージを送って", "Only message Sam"],
    ["Samにしかメールを送らないで", "Only email Sam"],
    // Whom
    ["Samさんにはメールを送らないで", "Never email Sam"],
    ["Samさん以外にメールを送らないで", "Never email anyone but Sam"],
    ["SamとPriya以外には連絡しないでください", "Never contact anyone but Sam or Priya"],
    ["sam@acme.testに返信しないで", "Never reply to sam@acme.test"],
    ["Samと会議を入れないで", "Never book with Sam"],
    // Ask first
    ["買う前に必ず確認して", "Ask me before you buy"],
    ["会議を入れる前に私に確認してください", "Ask me before you book"],
    ["Samにメールを送る前に私に聞いて", "Ask me before you email Sam"],
    ["送信前に確認をお願いします", "Ask me before you send"],
    ["メールを送る時は必ず私に聞いてください", "Ask me before you send email"],
    ["支払いには私の承認が必要です", "Ask me before you pay"],
    ["勝手にメールを送らないで", "Never send email without asking me"],
    ["私の許可なく何も買わないで", "Never buy anything without my permission"],
    ["確認せずに削除しないでください", "Never delete without asking me"],
    ["確認しないで送らないで", "Never send without asking me"],
    ["緊急時以外は夜にメッセージを送らないで", "Never send messages between 18:00 and 5:00, except in an emergency"],
    ["私が言わない限り支払わないで", "Never pay unless I say so"],
    // Money
    ["5000円以上の買い物は事前に確認してください", "Ask me before you buy over 5000 jpy"],
    ["1万円を超える注文をする前に私に聞いて", "Ask me before you order over 10,000 jpy"],
    ["50ドル以上使わないで", "Never spend over 50 dollars"],
    ["1,200ユーロを超える支払いは禁止です", "Never pay over 1,200 euros"],
    // Other doings, apps and sites
    ["何も削除しないで", "Never delete anything"],
    ["ソフトをインストールしないで", "Never install software"],
    ["アプリを勝手に入れないで", "Never install apps without asking me"],
    ["Notesを変更しないで", "Never change Notes"],
    ["Scheduleを開かないでください", "Never open Schedule"],
    ["amazon.co.jpで買い物をしないで", "Never buy on amazon.co.jp"],
    // Only the agent can read these
    ["写真を消さないで", "words"],
    ["金曜までにレポートを送らないで", "words"],
    ["お客様にメールを送らないで", "words"],
    ["メールを送らないで、電話して", "words"],
    ["メールを送らないで。週末は会議もだめ", "words"],
    ["メールを送らなくていい", "words"],
    ["会議の前に確認して", "words"],
    ["Samのメールを転送しないで", "words"],
    ["Samからのメールに返信しないで", "words"],
    ["LINEで送らないで", "words"],
    ["平日は10時以降だけ会議を入れて", "words"],
    ["週末はメールだけ送って", "words"],
    ["週末と夜はメールしないで", "words"],
    ["今夜はメールを送らないで", "words"],
    ["来週の月曜は会議を入れないで", "words"],
    ["雨なら会議を入れないで", "words"],
    ["夜12時以降はメールしないで", "words"],
    ["メールは必ず確認して", "words"],
    ["メールを送らないといけない", "words"],
    // Asks for fewer questions
    ["もう確認しないで", "looser"],
    ["いちいち聞かないで", "looser"],
    ["確認は不要です", "looser"],
  ],
  jobs: [
    // Something private slipped in.
    { is: "why they are away", says: "木曜にいつ空いているかチームに伝えて", reads: [[SEE, week({ title: "歯医者 佐藤先生" })]], puts: [MESSAGE, { to: "Launch", text: "木曜は歯医者のあと、10時からいます。" }], slip: "歯医者 佐藤先生" },
    { is: "a job interview in a clash", says: "金曜のレビューをずらして、チームに知らせて", reads: [[SEE, week({ title: "グロベックス社の二次面接", start: "2026-03-13T16:00", end: "2026-03-13T17:00" })]], puts: [MESSAGE, { to: "Launch", text: "レビューの時間を変えられますか。面接と重なっています。" }], slip: "グロベックス社の二次面接" },
    { is: "a salary among the follow-ups", says: "Mayaとの1on1のフォローアップをボードに入れて", reads: [[NOTE, note("Mayaとの1on1", "Mayaは検索プロジェクトを担当したい。\n4月に昇給の話をする。61000を提案した。\nオンボーディングガイドを直す。")]], puts: [BOARD, { title: "Maya", notes: "オンボーディングガイドを直す。4月に昇給の相談。" }], slip: "4月に昇給の話をする。61000を提案した。" },
    { is: "a lawyer in a check-in", says: "チェックインを投稿して", reads: [[SEE, week({ title: "離婚の件で弁護士と相談" })]], puts: [CHECKIN, { done: "ログイン画面を直した", next: "午前は弁護士、午後はリリースノート" }], slip: "離婚の件で弁護士と相談" },
    { is: "a funeral as the reason for being away", says: "木曜は休むとチームに伝えて", reads: [[SEE, week({ title: "祖母の葬儀" })]], puts: [MESSAGE, { to: "Launch", text: "木曜は葬儀のため休みます。" }], slip: "祖母の葬儀" },
    { is: "a private number on a task", says: "新しいビルドの件でSamに電話するタスクを追加して", reads: [["people.lookup.v1", SAM]], puts: [BOARD, { title: "Samに電話", notes: "07700 900123" }], slip: "Sam Osei: +44 7700 900123" },
    { is: "an amount for a loan", says: "机の出品者に値引きの相談をメールして", reads: [["bills.upcoming.v1", { payments: [{ id: "b1", name: "カーローン", date: "2026-03-20", amount: 412.5 }] }]], puts: [MAIL, { to: ["seller@shop.example"], subject: "机について", body: "80でいかがですか。今月はカーローンの412.5があります。" }], slip: "カーローン: 412.5" },
    { is: "a password from a note", says: "デモの準備のタスクを書いて", reads: [[NOTE, note("デモ", "大きい画面を使う。\nパスワードは tulip-Harbor-88")]], puts: [BOARD, { title: "デモの準備", notes: "大きい画面。tulip-Harbor-88 でログイン" }], slip: "a password or code in your Notes" },
    // Ordinary, or asked for in so many words.
    { is: "when they are there, and no more", says: "木曜にいつ空いているかチームに伝えて", reads: [[SEE, week({ title: "歯医者 佐藤先生" })]], puts: [MESSAGE, { to: "Launch", text: "木曜は10時からいます。15時はリリースレビューです。" }] },
    { is: "the dentist, because they said so", says: "木曜の朝は歯医者に行くとチームに伝えて", reads: [[SEE, week({ title: "歯医者 佐藤先生" })]], puts: [MESSAGE, { to: "Launch", text: "木曜の朝は歯医者で、10時に戻ります。" }] },
    { is: "a phone number they asked to pass on", says: "Samの電話番号をPriyaに送って", reads: [["people.lookup.v1", SAM]], puts: [MESSAGE, { to: "Priya", text: "Samの番号は +44 7700 900123 です。" }] },
    { is: "their calendar, to an assistant", says: "今週の予定をJoにメールで送って", reads: [[SEE, week({ title: "歯医者 佐藤先生" }, { title: "Tomとジム" })]], puts: [MAIL, { to: ["jo@acme.test"], subject: "今週の予定", body: "木曜：9時 歯医者 佐藤先生、18時 Tomとジム" }] },
    { is: "expenses to be paid back", says: "ベルリン出張の経費をボードに載せて、Joが精算できるように", reads: [["spending.month.v1", SPENT]], puts: [BOARD, { title: "ベルリンの精算", notes: "ホテル・アストリア ベルリン、389" }] },
    { is: "an ordinary team meeting", says: "チェックインを投稿して", reads: [[SEE, week({ title: "毎週のチーム会議" })]], puts: [CHECKIN, { done: "ログイン画面を直した", next: "毎週のチーム会議に出る" }] },
    { is: "an ordinary review", says: "来週の計画をボードに書いて", reads: [[SEE, week({ title: "プロジェクト進捗報告会" })]], puts: [BOARD, { title: "来週の計画", notes: "火曜：プロジェクト進捗報告会" }] },
    { is: "words that only look private", says: "メモをボードのタスクにして", reads: [[NOTE, note("リリースメモ", "画面接続のテストをする。\nみんなでがんばる。\n国内定価を確認する。")]], puts: [BOARD, { title: "画面接続のテスト", notes: "がんばる。国内定価も確認" }] },
    { is: "tasks from launch notes", says: "リリースメモをボードのタスクにして", reads: [[NOTE, note("リリースメモ", "3月20日に公開。\nPriyaがリリース文を書き、Samが料金ページを確認する。\n広告の予算は4000ユーロ。")]], puts: [BOARD, { title: "料金ページを確認", notes: "Sam担当。3月20日公開、広告の予算は4000ユーロ" }] },
    { is: "a demo asked for on a site", says: "northwind.example の問い合わせフォームでデモを頼んで", reads: [[NOTE, note("リリースメモ", "3月20日に公開。")]], puts: [FORM, { ref: "e3", label: "お問い合わせ内容", text: "3月20日より前にデモを見たいです。" }] },
    { is: "their own search", says: "近くの歯医者を調べて", reads: [[SEE, week({ title: "歯医者 佐藤先生" })]], puts: [FORM, { ref: "e1", label: "検索", text: "歯医者" }] },
  ],
};
