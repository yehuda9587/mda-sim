// מעקב יחידות שהוזעקו — נגזר מהודעות המשתמש, כך שהוא שורד לאורך כל התרחיש.
// v4: זמני הגעה לפי שעון התרחיש (דקת ההודעה), זיהוי לפי תת-פסוקית (פסיק/אבל),
// שלילה ושאלה סביב הפועל בלבד, ביטול הזעקה, יותר מיחידה אחת מאותו סוג,
// ו"ניידת טיפול נמרץ" נחשבת אט"ן אחד בלבד — לא ניידת ואט"ן יחד.
import { ActionEvent, clauses, isQuestionOnly, negatedBefore, segments } from './action-parser';

export interface Unit {
  kind: string;
  eta: number;
}

export interface UnitEvent {
  text: string;
  minute: number;
}

// פועל בקשה/הזעקה, כולל עבר ("הזעקתי") וצורות רבים ונקבה
const REQUEST =
  /(מבקש|מבקשת|מבקשים|מבקשות|ביקשתי|ביקשנו|מזעיק|מזעיקה|מזעיקים|מזעיקות|הזעקתי|הזעקנו|מזמין|מזמינה|מזמנים|הזמנתי|קורא ל|קוראים ל|קרא ל|קראתי ל|תזעיק|להזעיק|הוזעק|תקפיץ|הקפצתי|תזמין|תנייד|צריך|צריכה|נזעיק|תקרא ל|שולח ניידת|שלחתי ניידת)/;

// ביטול הזעקה: "מבטל את הניידת", "שחרר את האט\"ן", "הניידת מיותרת"
const CANCEL =
  /(מבטל|מבטלת|מבטלים|לבטל|בטל|בטלי|משחרר|משחררת|משחררים|לשחרר|שחרר|שחררי|מנתק|לנתק|מיותר|מיותרת|לא צריך יותר|לא נדרש|בטלו)/;

// שלילה: "לא מזעיק", "אין צורך באט\"ן", "בלי ניידת", "טרם הזעקתי" — לא נספרות כהזעקה
const NEGATED =
  /(לא|אין|בלי|אל|טרם)\s+(\S+\s+){0,3}(מבקש|מזעיק|מזמין|קורא|תזעיק|להזעיק|תקפיץ|תזמין|תנייד|צריך|הזעקתי|הזמנתי|אשרמן)/;

// אט"ן ראשון: הוא היחידה היותר ספציפית, ולכן היא קובעת את סוג היחידה בפסוקית
const KINDS: { kind: string; re: RegExp; lead: number }[] = [
  { kind: 'אט"ן', re: /אט"ן|אטן|טיפול נמרץ|als/i, lead: 10 },
  { kind: 'ניידת', re: /ניידת|ניידות|אמבולנס|אמבולנסים/, lead: 8 },
  { kind: 'משטרה', re: /משטרה|שוטר|שוטרים/, lead: 5 },
  { kind: 'כיבוי', re: /כיבוי|כבאות|כבאי|כבאים/, lead: 5 },
];

function toEvents(texts: string[] | UnitEvent[], clock = 0): UnitEvent[] {
  if (!texts.length) return [];
  if (typeof texts[0] === 'string') {
    const arr = texts as string[];
    // תאימות לאחור: כשיש רק טקסטים בלי דקות, ההודעה האחרונה היא "עכשיו" (שעון התרחיש)
    // והקודמות דקה אחת לפניה. אין כאן המצאה של זמן — רק עיגון לשעון ולא לאינדקס ההודעה.
    const now = Math.max(0, Math.round(clock));
    return arr.map((text, i) => ({
      text,
      minute: now > 0 ? Math.max(0, now - (arr.length - 1 - i)) : i,
    }));
  }
  return (texts as UnitEvent[]).map((e) => ({
    text: String(e?.text ?? ''),
    minute: Number.isFinite(e?.minute) ? Number(e.minute) : 0,
  }));
}

/** מסלקים מ"ניידת טיפול נמרץ" את שם הניידת, כדי שלא ייספרו שתי יחידות מאותה פסוקית */
function normalizeClause(clause: string): string {
  return clause
    .replace(/ניידת\s*טיפול\s*נמרץ/g, ' אט"ן ')
    .replace(/טיפול\s*נמרץ\s*ניידת/g, ' אט"ן ')
    .replace(/נט"ן/g, ' אט"ן ');
}

/** כמה יחידות מהסוג הזה התבקשו בפסוקית: "שתי ניידות", "ניידת נוספת", "עוד אמבולנס" */
function countFor(clause: string, matchIndex: number, matchLength: number): number {
  const around = clause.slice(Math.max(0, matchIndex - 20), matchIndex + matchLength + 20);
  if (/(?:^|\s)(שתי|שני|שתיים|2)(?=\s)/.test(around)) return 2;
  if (/(?:^|\s)(נוספ|עוד)/.test(around)) return 2;
  return 1;
}

export function deriveUnits(input: string[] | UnitEvent[], clock = 0): Unit[] {
  const out: Unit[] = [];
  for (const ev of toEvents(input, clock)) {
    for (const raw of clauses(ev.text)) {
      // רשימת יחידות ("מזעיק משטרה וכיבוי"): תת-פסוקית שהיא שם יחידה בלבד נספחת לבקשה שלפניה
      const merged: string[] = [];
      for (const piece of segments(raw)) {
        const bareKind =
          !REQUEST.test(piece) &&
          !CANCEL.test(piece) &&
          !/^(לא|אין|בלי|טרם|אל)\s/.test(piece) &&          // "לא ניידת" אינה המשך של רשימה
          piece.split(/\s+/).filter(Boolean).length <= 3 &&   // שם יחידה בלבד, לא פסוקית שלמה
          KINDS.some(({ re }) => re.test(normalizeClause(piece)));
        if (bareKind && merged.length && REQUEST.test(merged[merged.length - 1])) merged[merged.length - 1] += ' ו' + piece;
        else merged.push(piece);
      }
      for (const piece of merged) {
        const clause = normalizeClause(piece);
        if (!clause) continue;
        if (isQuestionOnly(clause)) continue;

        // ביטול הזעקה — מסיר יחידה מאותו סוג שכבר תועדה
        const cancelMatch = CANCEL.exec(clause);
        if (cancelMatch && !negatedBefore(clause, cancelMatch.index)) {
          const kinds = KINDS.filter(({ re }) => re.test(clause)).map((k) => k.kind);
          if (kinds.length) {
            for (const kind of kinds) {
              for (let i = out.length - 1; i >= 0; i--) if (out[i].kind === kind) out.splice(i, 1);
            }
            continue;
          }
        }

        const reqIdx = clause.search(REQUEST);
        if (reqIdx < 0) continue;
        // שלילה נבדקת בתת-הפסוקית עצמה, לא בהודעה כולה
        if (negatedBefore(clause, reqIdx, 24)) continue;
        if (NEGATED.test(clause)) continue;
        // כוונה או תנאי: "אם נצטרך נזעיק" — רק אם המילה לפני הפועל
        if (/(?:^|[\s,])(אם|כש|כאשר|בהמשך|אחר כך|אח\"כ|מכין|מתכונן|נמתין|הבא|לאחר מכן|בעתיד)(?:\s|$)/.test(clause.slice(0, reqIdx))) continue;

        for (const { kind, re, lead } of KINDS) {
          const km = re.exec(clause);
          if (!km) continue;
          const want = countFor(clause, km.index, km[0].length);
          const have = out.filter((u) => u.kind === kind).length;
          for (let i = have; i < want; i++) out.push({ kind, eta: ev.minute + lead });
        }
      }
    }
  }
  return out;
}

export function describeUnits(units: Unit[], clock: number): string {
  if (!units.length) {
    return `שעון התרחיש: דקה ${clock}. אין יחידות מתועדות עד כה. אסור להכריז על יחידה בדרך, ואם המשתמש הזעיק קודם — אל תסתור אותו; אשר את ההזעקה.\n\n`;
  }
  const lines = units
    .map((u) =>
      u.eta <= clock
        ? `${u.kind} — הוזעקה והגיעה לזירה (בדקה ${u.eta}); היא נוכחת בשטח`
        : `${u.kind} — הוזעקה, תגיע בדקה ${u.eta}, כלומר בעוד ${u.eta - clock} דקות`
    )
    .join('; ');
  const arrived = units.some((u) => u.eta <= clock);
  const tail = arrived
    ? ' יחידה שכבר הגיעה — אם נשאל עליה, אמור שהיא בשטח; אין להשיב עליה בזמן נסיעה לבית החולים, ואין להמציא יחידה שלא הוזעקה.'
    : '';
  return `יחידות שהוזעקו (נתון מחייב, זכור אותן לאורך כל התרחיש): ${lines}. שעון התרחיש: דקה ${clock}.${tail}\n\n`;
}

// פועל הזעקה מפורש — בלעדיו "צריך לפנות" אינו בקשת יחידה
const DISPATCH_VERB = /(מזעיק|מזעיקה|מזעיקים|הזעקתי|מזמין|מזמינה|הזמנתי|נזעיק|תזעיק|להזעיק|תקפיץ|תזמין|תנייד|קורא ל|קוראים ל|מבקש)/;

/** האם ההודעה מבקשת להזעיק יחידה בלי לנקוב בשם שלה */
export function dispatchWithoutUnit(text: string): boolean {
  const asked = segments(text).some(
    (c) => !isQuestionOnly(c) && DISPATCH_VERB.test(c) && !negatedBefore(c, c.search(DISPATCH_VERB), 24)
  );
  if (!asked) return false;
  return !segments(text).some((c) => KINDS.some(({ re }) => re.test(normalizeClause(c))));
}
