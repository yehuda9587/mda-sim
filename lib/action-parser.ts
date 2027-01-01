// פרשנות פעולות מתוך הטקסט של המתרגל — מקור אמת אחד למנוע המדדים ולמעקב היחידות.
// עקרונות:
// 1. זיהוי לפי פסוקית, לא לפי ההודעה כולה — "אין פצע יציאה, מניח אשרמן" הוא פעולה.
// 2. שלילה נבדקת רק בתוך הפסוקית שלפני הפועל — "לא מניח אשרמן" אינו הנחה.
// 3. שאלה בלי פועל מבוצע אינה פעולה — "אשרמן?" או "צריך עירוי?" אינם ביצוע.
// 4. פעולה מחייבת פועל בגוף ראשון (או ניסוח סביל מפורש), לא רק מילת מפתח.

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

// מילות פתיחה שמסמנות שאלה
const INTERROGATIVE =
  /^(האם|מה|מהי|מהו|איזה|איזו|כמה|מתי|למה|מדוע|איך|כיצד|אפשר|אשפר|צריך|צריכה|יש\s|התוכל|תוכל|תוכלי|אתה\s+יכול|אני\s+יכול)/;

// פועל בגוף ראשון (יחיד או רבים, זכר או נקבה) שמעיד על ביצוע בפועל
const PERFORMED =
  /(מניח|מניחה|מניחים|הנחתי|הנחת|הנחנו|שמתי|שמנו|נותן|נותנת|נותנים|נתתי|מחבר|מחברת|מחברים|חיברתי|מתחיל|מתחילה|מתחילים|התחלתי|מרים|מרימה|מרימים|הרמתי|מסיר|מסירה|מסירים|הסרתי|פותח|פותחת|פותחים|פתחתי|מזעיק|מזעיקה|מזעיקים|הזעקתי|מזרים|מפשיט|מפשיטה|מפשיטים|הפשטתי|בודק|בודקת|בודקים|בדקתי|מעלה|מעלים|מפנה|מפנים|מעביר|מעבירה|מעבירים|מוסר|מוסרת|מוסרים|מבצע|מבצעת|קובע|קובעת|מאטם|מאטמת|מאטמים|אטמתי|מכסה|מדביק|מדביקה|מהדק|מושך|מוריד|מורידה|הורדתי|משחרר|משחררת|משחררים|שיחררתי|מנתק|מנתקת|ניתקתי|מפעיל|מפעילה|הפעלתי)/;

/** שאלה שאינה פעולה: מסתיימת ב-? ואין בה פועל מבוצע, או שהיא נפתחת במילת שאלה. */
// כוונה, תנאי או הכנה אינם ביצוע: "אם יחמיר אשים אשרמן", "בהמשך נותן חמצן", "מכין את האשרמן"
const NOT_YET = /(?:^|[\s,])(אם|כש|כאשר|בהמשך|אחר כך|אח\"כ|מכין|מתכונן|אניח|אתן|אשים|נמתין|נתכונן|הבא|לאחר מכן)/;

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
  const before = clause.slice(0, index);
  const cut = Math.max(before.lastIndexOf(','), before.lastIndexOf(';'), before.lastIndexOf(':'));
  const seg = (cut >= 0 ? before.slice(cut + 1) : before).slice(-window);
  // "לא רק מניח אשרמן" אינו שלילה
  const cleaned = seg.replace(/לא\s+רק/g, '');
  if (NEGATOR.test(' ' + cleaned)) return true;
  // שלילה שמגיעה אחרי הפעולה באותה פסוקית: "מניח אשרמן — לא, רגע"
  const after = clause.slice(index).slice(0, 30);
  return /(?:^|\s)(לא|בלי|בעצם לא)(?:\s|,|$)/.test(after);
}

/** החיפוש הראשון של פעולה לפי ביטוי, עם דילוג על שאלות ושלילות. */
export function firstActionMinute(
  events: ActionEvent[],
  re: RegExp,
  opts: { skipQuestions?: boolean } = {}
): number | undefined {
  const skipQuestions = opts.skipQuestions !== false;
  for (const e of events) {
    for (const c of clauses(e.text)) {
      if (skipQuestions && isQuestionOnly(c)) continue;
      if (NOT_YET.test(c)) continue;
      const m = re.exec(c);
      if (!m) continue;
      if (negatedBefore(c, m.index)) continue;
      return e.minute;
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
  `(?:^|[\\s,])${SEAL_VERB}[^.!?\\n]{0,22}${SEAL_NOUN}` +          // פועל ואז מושא
  `|${SEAL_NOUN}[^.!?\\n]{0,14}(הונח|הונחה|הודבק|הודבקה)` +          // סביל
  `|(?:^|[\\s,])(אטמתי|מאטם|מאטמת|אוטם)[^.!?\\n]{0,12}את\\s+הפצע` + // אטימת הפצע בלי שם האטם
  `|${SEAL_NOUN}[^.!?\\n]{0,6},\\s*(מניח|שמתי|אטמתי|הדבקתי)`          // מושא לפני הפועל
);

// הסרה/הרמה: פועל + אשרמן, או אשרמן + סביל
export const SEAL_OFF =
  /(?:^|[\s,])(מרים|מרימה|מרימים|הרים|הרמתי|מסיר|מסירה|מסירים|הסיר|הסרתי|פותח|פותחת|פותחים|פתחתי|משחרר|משחררת|משחררים|שיחררתי|מנתק|מנתקת|ניתקתי|מוריד|מורידה|הורדתי|להרים|להסיר|לפתוח|לשחרר)[^.!?\n]{0,20}(אשרמן|שסתום|אטם|אטימה)|(אשרמן|שסתום|אטם|אטימה)[^.!?\n]{0,20}(הוסר|הוסרה|הורם|הורמה|שוחרר|שוחררה|נפתח|נותק)/;

// ── חמצן ───────────────────────────────────────────────────────────────────
export type OxygenLevel = 'high' | 'mid' | 'low';

const OXY_VERB =
  /(?:^|[\s,])(נותן|נותנת|נותנים|נתתי|מחבר|מחברת|מחברים|חיברתי|מתחיל|מתחילה|מתחילים|התחלתי|מפעיל|מפעילה|הפעלתי|מזרים|מספק|מניח|מניחה|שם|שמה|לתת|לחבר|להפעיל|להניח|לשים|מעביר|העברתי|מעבירה)[^.!?\n]{0,22}חמצן|חמצן[^.!?\n]{0,22}(נותן|נתתי|מחבר|חיברתי|מפעיל|מזרים)/;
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
      if (isQuestionOnly(c) || NOT_YET.test(c)) continue;
      if (!(OXY_VERB.test(c) || OXY_FLOW.test(c) || OXY_CANNULA.test(c))) continue;
      const m = OXY_VERB.exec(c) ?? OXY_FLOW.exec(c) ?? OXY_CANNULA.exec(c);
      if (m && negatedBefore(c, m.index)) continue;
      out.push({ minute: e.minute, level: oxygenLevelOf(c) });
      break;
    }
  }
  return out.sort((a, b) => a.minute - b.minute);
}

export function oxygenMinute(events: ActionEvent[]): { minute: number; level: OxygenLevel } | undefined {
  for (const e of events) {
    for (const c of clauses(e.text)) {
      if (isQuestionOnly(c)) continue;
      // התקן לבדו ("מסכת חמצן בתיק") אינו מתן; צריך פועל או קצב זרימה מפורש
      if (!(OXY_VERB.test(c) || OXY_FLOW.test(c) || OXY_CANNULA.test(c))) continue;
      const m = OXY_VERB.exec(c) ?? OXY_FLOW.exec(c) ?? OXY_CANNULA.exec(c);
      if (m && negatedBefore(c, m.index)) continue;
      return { minute: e.minute, level: oxygenLevelOf(c) };
    }
  }
  return undefined;
}

// ── עירוי / נוזלים ─────────────────────────────────────────────────────────
// "וריד" לבדו או "צריך עירוי?" אינם פתיחת קו.
export const FLUIDS =
  /(?:^|[\s,])(פותח|פותחת|פותחים|פתחתי|מחבר|מחברת|מחברים|חיברתי|נותן|נותנת|נותנים|נתתי|מתחיל|מתחילה|מתחילים|התחלתי|מזרים|לפתוח|לחבר|לתת|להתחיל)[^.!?\n]{0,22}(קו\s*וריד|עירוי|נוזלים|וריד)|(קו\s*וריד|עירוי|נוזלים)[^.!?\n]{0,14}(חובר|מחובר|פתוח|נתון|זורם)/;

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

/** כל אירועי האטם לפי הסדר — הנחה, הרמה, הנחה מחדש */
export function sealTimeline(events: ActionEvent[]): { minute: number; on: boolean }[] {
  const out: { minute: number; on: boolean }[] = [];
  for (const e of events) {
    for (const c of clauses(e.text)) {
      if (isQuestionOnly(c) || NOT_YET.test(c)) continue;
      const off = SEAL_OFF.exec(c);
      if (off && !negatedBefore(c, off.index)) {
        out.push({ minute: e.minute, on: false });
        continue;
      }
      const on = SEAL_ON.exec(c);
      if (on && !negatedBefore(c, on.index)) out.push({ minute: e.minute, on: true });
    }
  }
  return out.sort((a, b) => a.minute - b.minute);
}

/** האם הפסוקית הזו היא הנחת אשרמן בפועל (לא שאלה ולא שלילה) */
export function appliesSeal(text: string): boolean {
  return firstActionMinute([{ text: String(text ?? ''), minute: 0 }], SEAL_ON) !== undefined;
}

// ── הרמת רגליים ────────────────────────────────────────────────────────────
// מותרת ואינה חובה בפרוטוקול הטראומה, ולכן אינה משנה מדדים; מזוהה רק לצורך יומן האירועים.
export const LEG_RAISE = /(?:^|[\s,])(מרים|מרימה|מרימים|הרים|הרמתי|מגביה|מגביהה|הגבהתי|להרים|להגביה)[^.!?\n]{0,16}רגל/;

// ── פינוי ──────────────────────────────────────────────────────────────────
export const EVAC =
  /(מעלה לאמבולנס|מעלה את המטופל|מתחיל לפנות|מתחיל פינוי|מתחיל בפינוי|מפנה|פינוי לבית|מעלה לאלונבה|מעלה לאלונקה|בדרך לבית החולים|לקראת חבירה|לחבירה)/;
