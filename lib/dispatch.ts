// מעקב יחידות שהוזעקו — נגזר מהודעות המשתמש, כך שהוא שורד לאורך כל התרחיש.
// v3: זמני הגעה לפי שעון התרחיש (דקת ההודעה), זיהוי לפי פסוקית, שלילה ושאלה,
// ו"ניידת טיפול נמרץ" נחשבת אט"ן אחד בלבד — לא ניידת ואט"ן יחד.
import { ActionEvent, clauses, isQuestionOnly, negatedBefore } from './action-parser';

export interface Unit {
  kind: string;
  eta: number;
}

export interface UnitEvent {
  text: string;
  minute: number;
}

const REQUEST = /(מבקש|מבקשת|מבקשים|מזעיק|מזעיקה|מזעיקים|מזמין|מזמינה|קורא ל|קוראים ל|קרא ל|תזעיק|להזעיק|הוזעק|תקפיץ|תזמין|תנייד|צריך|צריכה|נזעיק|תקרא ל)/;
// שלילה: "לא מזעיק", "אין צורך באט\"ן", "בלי ניידת" — לא נספרות כהזעקה
const NEGATED = /(לא|אין|בלי|אל)\s+(\S+\s+){0,3}(מבקש|מזעיק|מזמין|קורא|תזעיק|להזעיק|תקפיץ|תזמין|תנייד|צריך|אשרמן)/;

// אט"ן ראשון: הוא היחידה היותר ספציפית, ולכן היא קובעת את סוג היחידה בפסוקית
const KINDS: { kind: string; re: RegExp; lead: number }[] = [
  { kind: 'אט"ן', re: /אט"ן|אטן|טיפול נמרץ|als/i, lead: 10 },
  { kind: 'ניידת', re: /ניידת|אמבולנס/, lead: 8 },
  { kind: 'משטרה', re: /משטרה/, lead: 5 },
  { kind: 'כיבוי', re: /כיבוי|כבאות/, lead: 5 },
];

function toEvents(texts: string[] | UnitEvent[], clock = 0): UnitEvent[] {
  if (!texts.length) return [];
  if (typeof texts[0] === 'string') {
    const arr = texts as string[];
    const span = clock > 0 ? clock : Math.max(0, (arr.length - 1) * 2);
    return arr.map((text, i) => ({
      text,
      minute: arr.length === 1 ? 0 : Math.round((span * i) / (arr.length - 1)),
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

export function deriveUnits(input: string[] | UnitEvent[], clock = 0): Unit[] {
  const out: Unit[] = [];
  for (const ev of toEvents(input, clock)) {
    for (const raw of clauses(ev.text)) {
      if (isQuestionOnly(raw)) continue;
      if (NOT_YET.test(raw)) continue;
      const clause = normalizeClause(raw);
      if (!REQUEST.test(clause)) continue;
      // שלילה נבדקת בפסוקית עצמה, לא בהודעה כולה
      const reqIdx = clause.search(REQUEST);
      if (reqIdx >= 0 && negatedBefore(clause, reqIdx, 24)) continue;
      if (NEGATED.test(clause)) continue;
      for (const { kind, re, lead } of KINDS) {
        if (!re.test(clause)) continue;
        if (!out.some((u) => u.kind === kind)) out.push({ kind, eta: ev.minute + lead });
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
const DISPATCH_VERB = /(מזעיק|מזעיקה|מזעיקים|מזמין|מזמינה|נזעיק|תזעיק|להזעיק|תקפיץ|תזמין|תנייד|קורא ל|קוראים ל)/;
// כוונה או תנאי אינם הזעקה: "אם נצטרך נזעיק"
const NOT_YET = /(?:^|[\s,])(אם|כש|כאשר|בהמשך|אחר כך|אח\"כ|מכין|מתכונן|נמתין|הבא|לאחר מכן)/;

/** האם ההודעה מבקשת להזעיק יחידה בלי לנקוב בשם שלה */
export function dispatchWithoutUnit(text: string): boolean {
  const asked = clauses(text).some((c) => !isQuestionOnly(c) && DISPATCH_VERB.test(c));
  if (!asked) return false;
  return !KINDS.some(({ re }) => re.test(normalizeClause(text)));
}
