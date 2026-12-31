// מעקב יחידות שהוזעקו — נגזר מהודעות המשתמש, כך שהוא שורד לאורך כל התרחיש.
// v2: זיהוי לפי פסוקית (משפט), כדי ש"מעלה לאמבולנס" לא ייספר כהזעקת ניידת.
export interface Unit { kind: string; eta: number }

export interface UnitEvent { text: string; minute: number }

const REQUEST = /(מבקש|מזעיק|מזמין|קורא ל|קרא ל|תזעיק|להזעיק|הוזעק|תקפיץ|תזמין|תנייד|צריך|נזעיק|מזעיקה)/;
// שלילה: "לא מזעיק", "אין צורך באט\"ן", "בלי ניידת" — לא נספרות כהזעקה
const NEGATED = /(לא|אין|בלי|אל)\s+(\S+\s+){0,3}(מבקש|מזעיק|מזמין|קורא|תזעיק|להזעיק|תקפיץ|תזמין|תנייד|צריך|אשרמן)/;

const KINDS: { kind: string; re: RegExp; lead: number }[] = [
  { kind: 'אט"ן', re: /אט"ן|אטן|טיפול נמרץ|als/i, lead: 8 },
  { kind: 'ניידת', re: /ניידת|אמבולנס/, lead: 7 },
  { kind: 'משטרה', re: /משטרה/, lead: 5 },
  { kind: 'כיבוי', re: /כיבוי|כבאות/, lead: 5 },
];

function toEvents(texts: string[] | UnitEvent[]): UnitEvent[] {
  if (!texts.length) return [];
  if (typeof texts[0] === 'string') return (texts as string[]).map((text, i) => ({ text, minute: i * 2 }));
  return texts as UnitEvent[];
}

export function deriveUnits(input: string[] | UnitEvent[]): Unit[] {
  const out: Unit[] = [];
  for (const ev of toEvents(input)) {
    if (NEGATED.test(ev.text)) continue;
    // פיצול לפסוקיות: הזעקה נספרת רק כשהבקשה והסוג באותה פסוקית
    for (const clause of ev.text.split(/[.!?,;\n]|(?:\sו(?=\S))/)) {
      if (!REQUEST.test(clause)) continue;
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
