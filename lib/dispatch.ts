// מעקב יחידות שהוזעקו — נגזר מהודעות המשתמש, כך שהוא שורד לאורך כל התרחיש
export interface Unit { kind: string; eta: number }

const VERBS = /(מבקש|מזעיק|מזמין|קורא|תזעיק|להזעיק|הוזעק|תקפיץ|תזמין|תנייד|קרא ל|צריך אט|צריך ניידת)/;
// שלילה: "לא מזעיק", "אין צורך באט\"ן", "בלי ניידת" — לא נספרות כהזעקה
const NEGATED = /(לא|אין|בלי|אל)\s+(\S+\s+){0,2}(מבקש|מזעיק|מזמין|קורא|תזעיק|להזעיק|תקפיץ|תזמין|תנייד|צריך)/;

export function deriveUnits(texts: string[]): Unit[] {
  const out: Unit[] = [];
  texts.forEach((txt, i) => {
    if (!VERBS.test(txt) || NEGATED.test(txt)) return;
    const add = (kind: string, lead: number) => {
      if (!out.some((u) => u.kind === kind)) out.push({ kind, eta: i * 2 + lead });
    };
    if (/אט"ן|אטן|als|טיפול נמרץ/i.test(txt)) add('אט"ן', 8);
    if (/אמבולנס|ניידת/.test(txt)) add('ניידת', 7);
    if (/משטרה/.test(txt)) add('משטרה', 5);
    if (/כיבוי|כבאות/.test(txt)) add('כיבוי', 5);
  });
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
  return `יחידות שהוזעקו (נתון מחייב, זכור אותן לאורך כל התרחיש): ${lines}. שעון התרחיש: דקה ${clock}.\n\n`;
}
