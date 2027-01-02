// פרשנות פעולות מתוך הטקסט של המתרגל — מקור אמת אחד למנוע המדדים ולמעקב היחידות.
// עקרונות:
// 1. זיהוי לפי פסוקית, לא לפי ההודעה כולה — "אין פצע יציאה, מניח אשרמן" הוא פעולה.
// 2. שלילה נבדקת רק בתוך הפסוקית שלפני הפועל — "לא מניח אשרמן" אינו הנחה.
// 3. שאלה בלי פועל מבוצע אינה פעולה — "אשרמן?" או "צריך עירוי?" אינם ביצוע.
// 4. פעולה מחייבת פועל בגוף ראשון (או ניסוח סביל מפורש), לא רק מילת מפתח.
// 5. פסוקית מורכבת מפוצלת לתת-פסוקיות (פסיק, אבל/אך/אולם) לפני בדיקת שלילה,
//    כוונה או ביטול — "לא בטוח, מזעיק אט\"ן" היא הזעקה, "מזעיק אט\"ן, לא ניידת" היא אט"ן בלבד.

export interface ActionEvent {
  text: string;
  minute: number;
}

/** פיצול לפסוקיות. סימן פיסוק או שורה חדשה מסיימים פסוקית; הסימן נשמר כדי לזהות שאלה. */
export function clauses(text: string): string[] {
  const raw = String(text ?? '');
  const out: string[] = [];
  let buf = '';
  for (const ch of raw) {
    buf += ch;
    if ('.!?;:\n'.includes(ch)) {
      if (buf.trim()) out.push(buf.trim());
      buf = '';
    }
  }
  if (buf.trim()) out.push(buf.trim());
  return out;
}

// מילות חיבור שמתחילות מחשבה חדשה באותה פסוקית
const CONNECTOR = /\s+(?:אבל|אך|אולם)\s+/;
// ו החיבור בין שני פעלים: "לא ניידת ומזעיק אט\"ן", "לא מניח אשרמן ופותח קו וריד".
// הפיצול הוא לבדיקות שלילה/כוונה בלבד — זיהוי הפעולות עצמן עדיין רץ על הפסוקית המלאה
// (clauses), כדי ש"מרים ומניח מחדש" יישאר פסוקית אחת עם שני אירועים.
// רק לפני פועל ידוע — "קו וריד" או "בית חולים" אינם נחתכים
const VERB_AFTER_VAV =
  'מזעיק|מזעיקה|מזעיקים|מבקש|מבקשת|מבקשים|מזמין|מזמינה|מזמנים|נותן|נותנת|נותנים|פותח|פותחת|פותחים|מניח|מניחה|מניחים|מחבר|מחברת|מחברים|מזרים|מזרימה|מפשיט|מפשיטה|מפשיטים|מסיר|מסירה|מסירים|מרים|מרימה|מרימים|מעלה|מעלים|מפנה|מפנים|מעביר|מעבירה|מעבירים|מוסר|מוסרת|מוסרים|בודק|בודקת|בודקים|מתחיל|מתחילה|מתחילים|מפעיל|מפעילה|מאטם|מאטמת|מדביק|מדביקה|מכסה|משחרר|משחררת|מנתק|מנתקת|מוריד|מורידה|מגביה|מגביהה';
const CONJUNCTION = new RegExp(`\\s+ו(?=(?:${VERB_AFTER_VAV}))`);

/**
 * תת-פסוקיות: פסוקית מפוצלת בפסיק ובמילות חיבור.
 * משמש לבדיקות שלילה/כוונה/ביטול, שבהן "לא" בסוף פסוקית אחת אינו שולל פעולה בפסוקית שאחריה.
 * אין להשתמש בו לתבניות שמכוונות לחצות פסיק (למשל "אשרמן, מניח").
 */
export function segments(text: string): string[] {
  const out: string[] = [];
  for (const c of clauses(text)) {
    for (const part of c.split(',')) {
      for (const piece of part.split(CONNECTOR)) {
        for (const unit of piece.split(CONJUNCTION)) {
          const t = unit.trim();
          if (t) out.push(t);
        }
      }
    }
  }
  return out;
}

/**
 * גבולות תת-הפסוקית שמכילה את המיקום: פסיק/נקודתיים או ו החיבור.
 * שלילה או כוונה נבדקות רק בתוך הגבולות האלה — "לא מניח אשרמן ופותח קו וריד"
 * שולל את האשרמן אבל לא את פתיחת הקו.
 */
export function segmentBounds(clause: string, index: number): [number, number] {
  let start = 0;
  let end = clause.length;
  const re = new RegExp(`[,;:]|\\s+ו(?=(?:${VERB_AFTER_VAV}))`, 'g');
  let m: RegExpExecArray | null;
  while ((m = re.exec(clause))) {
    const bEnd = m.index + m[0].length;
    // גבול שמתחיל לפני הפעולה נחשב "לפניה" גם אם הפעולה מתחילה בתוך ה-ו ("ופותח")
    if (m.index < index) start = bEnd;
    else {
      end = m.index;
      break;
    }
  }
  return [start, end];
}

/** תת-הפסוקית שמכילה את המיקום — כדי להחיל שלילה/כוונה/ביטול רק על מה שמסביב לפעולה. */
export function segmentAt(clause: string, index: number): string {
  const before = clause.slice(0, index);
  const start = Math.max(before.lastIndexOf(','), before.lastIndexOf(';'), before.lastIndexOf(':'));
  const rest = clause.slice(index);
  const endIdx = rest.search(/[,;:]/);
  const end = endIdx >= 0 ? index + endIdx : clause.length;
  return clause.slice(start + 1, end).trim();
}

// מילות פתיחה שמסמנות שאלה
const INTERROGATIVE =
  /^(האם|מה|מהי|מהו|איזה|איזו|כמה|מתי|למה|מדוע|איך|כיצד|אפשר|אשפר|צריך|צריכה|יש\s|התוכל|תוכל|תוכלי|אתה\s+יכול|אני\s+יכול)/;

// פועל בגוף ראשון (יחיד או רבים, זכר או נקבה) שמעיד על ביצוע בפועל
const PERFORMED =
  /(מניח|מניחה|מניחים|הנחתי|הנחת|הנחנו|שמתי|שמנו|נותן|נותנת|נותנים|נתתי|מחבר|מחברת|מחברים|חיברתי|מתחיל|מתחילה|מתחילים|התחלתי|מרים|מרימה|מרימים|הרמתי|מסיר|מסירה|מסירים|הסרתי|פותח|פותחת|פותחים|פתחתי|מזעיק|מזעיקה|מזעיקים|הזעקתי|מזרים|מפשיט|מפשיטה|מפשיטים|הפשטתי|בודק|בודקת|בודקים|בדקתי|מעלה|מעלים|מפנה|מפנים|מעביר|מעבירה|מעבירים|מוסר|מוסרת|מוסרים|מבצע|מבצעת|קובע|קובעת|מאטם|מאטמת|מאטמים|אטמתי|מכסה|מדביק|מדביקה|מהדק|מושך|מוריד|מורידה|הורדתי|משחרר|משחררת|משחררים|שיחררתי|מנתק|מנתקת|ניתקתי|מפעיל|מפעילה|הפעלתי|מבטל|מבטלת|מבטלים)/;

/** שאלה שאינה פעולה: מסתיימת ב-? ואין בה פועל מבוצע, או שהיא נפתחת במילת שאלה. */
// כוונה, תנאי או הכנה אינם ביצוע: "אם יחמיר אשים אשרמן", "בהמשך נותן חמצן", "מכין את האשרמן"
// "טרם"/"עוד לא" אינם כוונה אלא שלילה, ולכן אינם כאן — הם בטיפול השלילה.
export const NOT_YET =
  /(?:^|[\s,])(אם|כש|כאשר|בהמשך|אחר כך|אח\"כ|מכין|מכינה|מתכונן|מתכוננת|אניח|אתן|אשים|נמתין|נתכונן|הבא|לאחר מכן|בעתיד|מתישהו|בעתיד הקרוב)/;

export function isQuestionOnly(clause: string): boolean {
  if (!clause.includes('?')) return false;
  if (INTERROGATIVE.test(clause.trim())) return true;
  return !PERFORMED.test(clause);
}

// שם הפועל: "לשים אשרמן", "לתת חמצן" — ניסוח מקובל של מתרגל ממהר
const INFINITIVE =
  /(?:^|[\s,])(להניח|לשים|לתת|לפתוח|לחבר|להרים|להסיר|לאטום|לאטום|לכסות|להדביק|להפעיל|להתחיל|להזעיק|לפנות|להעלות|להעביר|למסור|להפשיט|לבדוק)/;

const NEGATOR = /(?:^|[\s,;:])(לא|אין|בלי|טרם|אל|אף)(?:\s|$)/;

/** האם יש שלילה בקטע הפסוקית שממש לפני המיקום (לא חוצה פסיק). */
export function negatedBefore(clause: string, index: number, window = 40): boolean {
  const [start, end] = segmentBounds(clause, index);
  const seg = clause.slice(start, index).slice(-window);
  // "לא רק מניח אשרמן" אינו שלילה
  const cleaned = seg.replace(/לא\s+רק/g, '');
  if (NEGATOR.test(' ' + cleaned)) return true;
  // שלילה שמגיעה אחרי הפעולה באותה תת-פסוקית: "מניח אשרמן — לא"
  // שלילה שאחרי פסיק או אחרי ו החיבור שייכת לפעולה הבאה ("מניח אשרמן, לא ניידת")
  const after = clause.slice(index, end).slice(0, 30);
  return /(?:^|\s)(לא|בלי|בעצם לא)(?:\s|$)/.test(after);
}

export interface ActionOptions {
  skipQuestions?: boolean;
  /** תבנית שמסמנת שהפעולה היא תכנון/כוונה — נבדקת רק על תת-הפסוקית של ההתאמה */
  exclude?: RegExp;
}

/**
 * התאמה בפסוקית: שאלה, כוונה ושלילה נבדקות סביב הפעולה בלבד.
 * כל מופעי התבנית נבדקים, לא רק הראשון — "לא מניח אשרמן ופותח קו וריד" מכיל התאמה
 * שלילית של "מניח" והתאמה תקינה של "ופותח קו וריד", והפעולה כן בוצעה.
 */
function matchesAction(clause: string, re: RegExp, opts: ActionOptions): boolean {
  if (opts.skipQuestions !== false && isQuestionOnly(clause)) return false;
  const global = new RegExp(re.source, re.flags.includes('g') ? re.flags : re.flags + 'g');
  let pos = 0;
  while (pos <= clause.length) {
    global.lastIndex = pos;
    const m = global.exec(clause);
    if (!m) break;
    // התאמה שלילית לא "בולעת" את שאר הפסוקית — ממשיכים סריקה מהתו שאחרי תחילתה
    if (m[0].length === 0) {
      pos = m.index + 1;
      continue;
    }
    if (negatedBefore(clause, m.index)) {
      pos = m.index + 1;
      continue;
    }
    // "אם"/"בהמשך" לפני הפעולה = כוונה. אחרי הפעולה ("מניח אשרמן אם צריך") אינה שוללת ביצוע.
    const [segStart, segEnd] = segmentBounds(clause, m.index);
    if (NOT_YET.test(' ' + clause.slice(segStart, m.index))) {
      pos = m.index + 1;
      continue;
    }
    if (opts.exclude && opts.exclude.test(clause.slice(segStart, segEnd))) {
      pos = m.index + 1;
      continue;
    }
    return true;
  }
  return false;
}

/** החיפוש הראשון של פעולה לפי ביטוי, עם דילוג על שאלות, כוונות ושלילות. */
export function firstActionMinute(
  events: ActionEvent[],
  re: RegExp,
  opts: ActionOptions = {}
): number | undefined {
  for (const e of events) {
    for (const c of clauses(e.text)) {
      if (matchesAction(c, re, opts)) return e.minute;
    }
  }
  return undefined;
}

// ── אשרמן ──────────────────────────────────────────────────────────────────
// הנחה: פועל + אשרמן/שסתום/אטם, או אשרמן + ניסוח סביל מפורש. "אוטם" לבדו אינו פעולה.
const SEAL_NOUN = '(אשרמן|שסתום|אטם|אטימה|חוסם|חבישה אוטמת|כיסוי אטום)';
const SEAL_VERB =
  '(מניח|מניחה|מניחים|הנחתי|הנחת|הנחנו|שמתי|שמנו|שם|שמה|שמים|מאטם|מאטמת|מאטמים|אטמתי|מכסה|מדביק|מדביקה|הדבקתי|מהדק|מחבר|מחברת|להניח|לשים|לאטום|לכסות|להדביק)';
export const SEAL_ON = new RegExp(
  `(?:^|[\\s,]|ו)${SEAL_VERB}[^.!?\\n]{0,22}${SEAL_NOUN}` +          // פועל ואז מושא
  `|${SEAL_NOUN}[^.!?\\n]{0,14}(הונח|הונחה|הודבק|הודבקה)` +          // סביל
  `|(?:^|[\\s,])(אטמתי|מאטם|מאטמת|אוטם)[^.!?\\n]{0,12}את\\s+הפצע` + // אטימת הפצע בלי שם האטם
  `|${SEAL_NOUN}[^.!?\\n]{0,6},\\s*(מניח|שמתי|אטמתי|הדבקתי)`          // מושא לפני הפועל
);

// הסרה/הרמה: פועל + אשרמן, או אשרמן + סביל
export const SEAL_OFF =
  /(?:^|[\s,]|ו)(מרים|מרימה|מרימים|הרים|הרמתי|מסיר|מסירה|מסירים|הסיר|הסרתי|פותח|פותחת|פותחים|פתחתי|משחרר|משחררת|משחררים|שיחררתי|מנתק|מנתקת|ניתקתי|מוריד|מורידה|הורדתי|להרים|להסיר|לפתוח|לשחרר)[^.!?\n]{0,20}(אשרמן|שסתום|אטם|אטימה)|(אשרמן|שסתום|אטם|אטימה)[^.!?\n]{0,20}(הוסר|הוסרה|הורם|הורמה|שוחרר|שוחררה|נפתח|נותק)|(אשרמן|שסתום|אטם|אטימה)[^.!?\n]{0,10}(ומרים|ומסיר|ומשחרר|ומרימה)[^.!?\n]{0,8}(אותו|אותה)/;

// ── חמצן ───────────────────────────────────────────────────────────────────
export type OxygenLevel = 'high' | 'mid' | 'low';

const OXY_VERB =
  /(?:^|[\s,]|ו)(נותן|נותנת|נותנים|נתתי|מחבר|מחברת|מחברים|חיברתי|מתחיל|מתחילה|מתחילים|התחלתי|מפעיל|מפעילה|הפעלתי|מזרים|מספק|מניח|מניחה|שם|שמה|לתת|לחבר|להפעיל|להניח|לשים|מעביר|העברתי|מעבירה)[^.!?\n]{0,22}חמצן|חמצן[^.!?\n]{0,22}(נותן|נתתי|מחבר|חיברתי|מפעיל|מזרים)/;
// "שמתי קנולה" / "העברתי לנזלת" — התקן חמצן בלי המילה חמצן
const OXY_CANNULA = /(?:^|[\s,])(שמתי|שם|שמה|מניח|מניחה|מחבר|חיברתי|מעביר|העברתי)[^.!?\n]{0,14}(קנולה|נזלת)/;
const OXY_FLOW = /חמצן[^.!?\n\d]{0,28}(\d{1,2})\s*(?:ליטר|ל\/ד|ליטרים|L(?:\/min)?)/i;
const OXY_DEVICE = /(?:מסכת?\s*חמצן|חמצן[^.!?\n]{0,22}(?:מסכה|מסכת|נזלת|קנולה)|נזלת[^.!?\n]{0,10}חמצן)/;
const DEVICE_MASK = /(מסכה|מסכת|מסיכה|מסיכת|mask)/i;
const DEVICE_NASAL = /(נזלת|קנולה|nasal|פרונג)/i;

/**
 * קצב הזרימה והתקן קובעים כמה החמצן עוזר.
 * ברירת מחדל (בלי מספר) = מסכה 15 ליטר, כפי שהפרוטוקול מחייב במטופל במצוקה נשימתית.
 */
export function oxygenLevelOf(clause: string): OxygenLevel {
  const flow = OXY_FLOW.exec(clause);
  if (flow) {
    const lpm = parseInt(flow[1], 10);
    if (lpm >= 10) return 'high';
    if (lpm >= 6) return 'mid';
    return 'low';
  }
  if (DEVICE_MASK.test(clause)) return 'high';
  if (DEVICE_NASAL.test(clause)) return 'low';
  return 'high';
}

/** כל אירועי החמצן לפי הסדר — כך העלאה מ-2 ליטר ל-15 ליטר נספרת */
export function oxygenTimeline(events: ActionEvent[]): { minute: number; level: OxygenLevel }[] {
  const out: { minute: number; level: OxygenLevel }[] = [];
  for (const e of events) {
    for (const c of clauses(e.text)) {
      if (!(OXY_VERB.test(c) || OXY_FLOW.test(c) || OXY_CANNULA.test(c))) continue;
      if (!matchesAction(c, OXY_VERB.test(c) ? OXY_VERB : OXY_FLOW.test(c) ? OXY_FLOW : OXY_CANNULA, {})) continue;
      out.push({ minute: e.minute, level: oxygenLevelOf(c) });
      break;
    }
  }
  return out.sort((a, b) => a.minute - b.minute);
}

export function oxygenMinute(events: ActionEvent[]): { minute: number; level: OxygenLevel } | undefined {
  for (const e of events) {
    for (const c of clauses(e.text)) {
      // התקן לבדו ("מסכת חמצן בתיק") אינו מתן; צריך פועל או קצב זרימה מפורש
      const re = OXY_VERB.test(c) ? OXY_VERB : OXY_FLOW.test(c) ? OXY_FLOW : OXY_CANNULA.test(c) ? OXY_CANNULA : undefined;
      if (!re) continue;
      if (!matchesAction(c, re, {})) continue;
      return { minute: e.minute, level: oxygenLevelOf(c) };
    }
  }
  return undefined;
}

// ── עירוי / נוזלים ─────────────────────────────────────────────────────────
// גישה ורידית אינה מתן נוזלים. "פותח קו וריד" = פתיחת גישה בלבד, בלי נוזלים שניתנו,
// ולכן היא נרשמת ביומן בנפרד ואינה משפרת לחץ דם. נוזלים נספרים רק כשנאמרו נוזלים/עירוי/שקית.
const IV_VERB =
  '(פותח|פותחת|פותחים|פתחתי|פתחנו|מחבר|מחברת|מחברים|חיברתי|מתחיל|מתחילה|מתחילים|התחלתי|מניח|מניחה|שם|שמה|לפתוח|לחבר|להתחיל|להניח)';
const IV_NOUN = '(קו\\s*וריד|וריד\\s*היקפי|עירוי|עירוי\\s*ורידי)';
export const IV_ACCESS = new RegExp(
  `(?:^|[\\s,]|ו)${IV_VERB}[^.!?\\n]{0,22}${IV_NOUN}` +
  `|${IV_NOUN}[^.!?\\n]{0,14}(נפתח|פתוח|חובר|מחובר|הונח)`
);

const FLUID_NOUN = '(נוזלים|עירוי|רינגר|רינגר\\s*לקטט|סליין|פלזמה|500\\s*מ["״]ל|1000\\s*מ["״]ל|מ["״]ל\\s*נוזלים)';
export const FLUIDS = new RegExp(
  `(?:^|[\\s,]|ו)${IV_VERB}[^.!?\\n]{0,26}${FLUID_NOUN}` +
  `|(?:^|[\\s,]|ו)(נותן|נותנת|נותנים|נתתי|נתנו|מזרים|מזרימה|מזרימים|הזרמתי|מעביר|העברתי)[^.!?\\n]{0,26}${FLUID_NOUN}` +
  `|${FLUID_NOUN}[^.!?\\n]{0,16}(נתן|נתנה|נתנו|נותן|מחובר|זורם|הוזרם|רץ)`
);

const ACTION_NOUN = /(אשרמן|שסתום|אטם|אטימה|חמצן|עירוי|נוזלים|קו\s*וריד|רגל)/;
const PERMISSION = /(מותר|אפשר|צריך|צריכה|בסמכות|רשאי|אסור)/;

/**
 * האם כל ההודעה היא שאלה על פעולה ("אשרמן?", "עירוי?") ולא ביצוע שלה.
 * משמש כשער: הבוחן לא מאשר פעולה שלא בוצעה.
 */
export function isActionQuestion(text: string): boolean {
  const cs = clauses(text);
  if (!cs.length) return false;
  if (!cs.every((c) => isQuestionOnly(c))) return false;
  return ACTION_NOUN.test(text);
}

/** שאלת הרשאה/פרוטוקול בתוך התרחיש — נדחית לסיכום */
export function isPermissionQuestion(text: string): boolean {
  return text.includes('?') && PERMISSION.test(text);
}

/** כל אירועי האטם לפי הסדר — הנחה, הרמה, הנחה מחדש (כולל "מרים ומניח מחדש" בפסוקית אחת) */
export function sealTimeline(events: ActionEvent[]): { minute: number; on: boolean }[] {
  const out: { minute: number; on: boolean }[] = [];
  for (const e of events) {
    for (const c of clauses(e.text)) {
      if (isQuestionOnly(c)) continue;
      const off = SEAL_OFF.exec(c);
      const on = SEAL_ON.exec(c);
      const offOk = !!off && !negatedBefore(c, off.index) && !NOT_YET.test(' ' + c.slice(0, off.index));
      const onOk = !!on && !negatedBefore(c, on.index) && !NOT_YET.test(' ' + c.slice(0, on.index));
      if (offOk && onOk && off && on) {
        // שני אירועים באותה פסוקית — לפי הסדר בטקסט, כדי ש"מרים ומניח מחדש" יישאר אטום
        if (off.index < on.index) {
          out.push({ minute: e.minute, on: false });
          out.push({ minute: e.minute, on: true });
        } else {
          out.push({ minute: e.minute, on: true });
          out.push({ minute: e.minute, on: false });
        }
        continue;
      }
      if (offOk) {
        out.push({ minute: e.minute, on: false });
        continue;
      }
      if (onOk) out.push({ minute: e.minute, on: true });
    }
  }
  return out.sort((a, b) => a.minute - b.minute);
}

/** האם הפסוקית הזו היא הנחת אשרמן בפועל (לא שאלה ולא שלילה) */
export function appliesSeal(text: string): boolean {
  return firstActionMinute([{ text: String(text ?? ''), minute: 0 }], SEAL_ON) !== undefined;
}

// ── איתור הפצע (שער ההפשטה) ───────────────────────────────────────────────
// ראיות לכך שהמתרגל חשף ובדק את בית החזה. נבדקות לפי תת-פסוקית, כדי ש"לא מפשיט,
// מניח אשרמן" לא ייחשב כאילו הפשיט.
export const EXPOSURE_EVIDENCE =
  /(הפשט|מפשיט|מפשיטה|מפשיטים|להפשיט|חשפתי|חושף|חזה חשוף|מאתר|איתרתי|מצאתי|מוצא|רואה פצע|בודק את בית החזה|בודק את החזה|בודק חזה|בודק את כל הגוף|בודק גם את הגב|בדיקה מלאה|כל הגוף|גם הגב|(בדקתי|בדקנו|בדק|בדקה|בדקו|בודק|בודקת|בודקים)[^.!?\n]{0,16}(חזה|בית\s*החזה|בית חזה)|(?:^|[\s,])(בדקתי|בדקנו)(?![^.!?\n]{0,12}(דופק|לחץ|סוכר|אישון|אישונים|נשימ)))/;

/** האם יש ראית הפשטה/בדיקה שאינה שלילה או כוונה ("לא מפשיט" / "בהמשך אפשיט" אינן ראיה). */
export function exposureEvidence(text: string): boolean {
  for (const c of clauses(String(text ?? ''))) {
    if (isQuestionOnly(c)) continue;
    for (const seg of [c, ...segments(c)]) {
      const m = EXPOSURE_EVIDENCE.exec(seg);
      if (!m) continue;
      if (negatedBefore(seg, m.index)) continue;
      if (NOT_YET.test(' ' + seg.slice(0, m.index))) continue;
      return true;
    }
  }
  return false;
}

// ── הרמת רגליים ────────────────────────────────────────────────────────────
// מותרת ואינה חובה בפרוטוקול הטראומה, ולכן אינה משנה מדדים; מזוהה רק לצורך יומן האירועים.
export const LEG_RAISE = /(?:^|[\s,]|ו)(מרים|מרימה|מרימים|הרים|הרמתי|מגביה|מגביהה|הגבהתי|להרים|להגביה)[^.!?\n]{0,16}רגל/;

// ── פינוי ──────────────────────────────────────────────────────────────────
export const EVAC =
  /(מעלה לאמבולנס|מעלה את המטופל|מתחיל לפנות|מתחיל פינוי|מתחיל בפינוי|מפנה|פינוי לבית|מעלה לאלונבה|מעלה לאלונקה|בדרך לבית החולים|לקראת חבירה|לחבירה)/;

// תכנון פינוי אינו פינוי: "מתכנן פינוי", "שוקל לפנות", "בהמשך אפנה"
export const EVAC_PLAN =
  /(?:^|[\s,])(מתכנן|מתכננת|מתכננים|שוקל|שוקלת|אפנה|נפנה|תכנון|בתכנון|מתכננת|מחשב מסלול|בהמשך|אחר כך|אח\"כ|אם|כש|כאשר|לאחר מכן|בעתיד)/;
