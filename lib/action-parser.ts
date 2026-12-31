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

// פועל בגוף ראשון שמעיד על ביצוע בפועל
const PERFORMED =
  /(מניח|הנחתי|הנחת|שמתי|נותן|נתתי|מחבר|חיברתי|מתחיל|התחלתי|מרים|הרמתי|מסיר|הסרתי|פותח|פתחתי|מזעיק|הזעקתי|מזרים|מפשיט|הפשטתי|בודק|בדקתי|מעלה|מפנה|מעביר|מוסר|מבצע|קובע|מאטם|אטמתי|מכסה|מדביק|מהדק|מושך|מוריד|הורדתי|משחרר|שיחררתי|מנתק|ניתקתי|מפעיל|הפעלתי)/;

/** שאלה שאינה פעולה: מסתיימת ב-? ואין בה פועל מבוצע, או שהיא נפתחת במילת שאלה. */
export function isQuestionOnly(clause: string): boolean {
  if (!clause.includes('?')) return false;
  if (INTERROGATIVE.test(clause.trim())) return true;
  return !PERFORMED.test(clause);
}

const NEGATOR = /(?:^|[\s,;:])(לא|אין|בלי|טרם|אל|אף)(?:\s|$)/;

/** האם יש שלילה בקטע הפסוקית שממש לפני המיקום (לא חוצה פסיק). */
export function negatedBefore(clause: string, index: number, window = 40): boolean {
  const before = clause.slice(0, index);
  const cut = Math.max(before.lastIndexOf(','), before.lastIndexOf(';'), before.lastIndexOf(':'));
  const seg = (cut >= 0 ? before.slice(cut + 1) : before).slice(-window);
  return NEGATOR.test(' ' + seg);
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
export const SEAL_ON =
  /(?:^|[\s,])(מניח|הנחתי|הנחת|שמתי|מאטם|אטמתי|מכסה|מדביק|מהדק|מחבר)[^.!?\n]{0,22}(אשרמן|שסתום|אטם|אטימה|חבישה אוטמת|את הפצע)|(אשרמן|שסתום|אטם|אטימה)[^.!?\n]{0,14}(הונח|הונחה|הודבק|הודבקה)/;

// הסרה/הרמה: פועל + אשרמן, או אשרמן + סביל
export const SEAL_OFF =
  /(?:^|[\s,])(מרים|הרים|הרמתי|מסיר|הסיר|הסרתי|פותח|פתחתי|משחרר|שיחררתי|מנתק|ניתקתי|מוריד|הורדתי)[^.!?\n]{0,20}(אשרמן|שסתום|אטם|אטימה)|(אשרמן|שסתום|אטם|אטימה)[^.!?\n]{0,20}(הוסר|הוסרה|הורם|הורמה|שוחרר|שוחררה|נפתח|נותק)/;

// ── חמצן ───────────────────────────────────────────────────────────────────
export type OxygenLevel = 'high' | 'mid' | 'low';

const OXY_VERB =
  /(?:^|[\s,])(נותן|נתתי|מחבר|חיברתי|מתחיל|התחלתי|מפעיל|הפעלתי|מזרים|מספק|מניח)[^.!?\n]{0,22}חמצן|חמצן[^.!?\n]{0,22}(נותן|נתתי|מחבר|חיברתי|מפעיל|מזרים)/;
const OXY_FLOW = /חמצן[^.!?\n\d]{0,28}(\d{1,2})\s*(?:ליטר|ל\/ד|ליטרים|L(?:\/min)?)/i;
const OXY_DEVICE = /(?:מסכת?\s*חמצן|חמצן[^.!?\n]{0,22}(?:מסכה|מסכת|נזלת|קנולה)|נזלת[^.!?\n]{0,10}חמצן)/;
const DEVICE_MASK = /(מסכה|מסכת|mask)/i;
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

export function oxygenMinute(events: ActionEvent[]): { minute: number; level: OxygenLevel } | undefined {
  for (const e of events) {
    for (const c of clauses(e.text)) {
      if (isQuestionOnly(c)) continue;
      if (!(OXY_VERB.test(c) || OXY_FLOW.test(c) || OXY_DEVICE.test(c))) continue;
      const m = OXY_VERB.exec(c) ?? OXY_FLOW.exec(c) ?? OXY_DEVICE.exec(c);
      if (m && negatedBefore(c, m.index)) continue;
      return { minute: e.minute, level: oxygenLevelOf(c) };
    }
  }
  return undefined;
}

// ── עירוי / נוזלים ─────────────────────────────────────────────────────────
// "וריד" לבדו או "צריך עירוי?" אינם פתיחת קו.
export const FLUIDS =
  /(?:^|[\s,])(פותח|פתחתי|מחבר|חיברתי|נותן|נתתי|מתחיל|התחלתי|מזרים)[^.!?\n]{0,22}(קו\s*וריד|עירוי|נוזלים|וריד)|(קו\s*וריד|עירוי|נוזלים)[^.!?\n]{0,14}(חובר|מחובר|פתוח|נתון|זורם)/;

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

/** האם הפסוקית הזו היא הנחת אשרמן בפועל (לא שאלה ולא שלילה) */
export function appliesSeal(text: string): boolean {
  return firstActionMinute([{ text: String(text ?? ''), minute: 0 }], SEAL_ON) !== undefined;
}

// ── הרמת רגליים ────────────────────────────────────────────────────────────
// מותרת ואינה חובה בפרוטוקול הטראומה, ולכן אינה משנה מדדים; מזוהה רק לצורך יומן האירועים.
export const LEG_RAISE = /(?:^|[\s,])(מרים|הרים|הרמתי|מגביה|הגבהתי)[^.!?\n]{0,16}רגל/;

// ── פינוי ──────────────────────────────────────────────────────────────────
export const EVAC =
  /(מעלה לאמבולנס|מעלה את המטופל|מתחיל לפנות|מתחיל פינוי|מתחיל בפינוי|מפנה|פינוי לבית|מעלה לאלונבה|מעלה לאלונקה|בדרך לבית החולים|לקראת חבירה|לחבירה)/;
