// שער פלט קליל לבוחן — אכיפה בקוד של מה שאסור שייצא מהבוחן בכלל, מעבר להוראות בפרומפט.
// העקרון: מסירים משפט שלם ולא שורה שלמה, כדי לא לרוקן תשובה תקינה.
// מה שנאכף כאן בקוד: האזנה (בכל שלב), לימוד פרוטוקול באמצע תרחיש, ומספר מדד שאינו במצב המנוע.
// מה שנשאר באחריות הפרומפט בלבד: ניסוח, זיכוי, אי-האשמה על אשרמן שהונח מאוחר וכו'.

export const AUSCULTATION = /קולות נשימה|האזנה|מאזין|האזין|סטטוסקופ/;

// לימוד פרוטוקול/ציטוט מקור באמצע תרחיש — אסור; בסיכום מותר ואף נדרש
export const PROTOCOL_LECTURE =
  /(לפי האוגדן|לפי הספר|באוגדן|בספר|עמ'|עמוד\s*\d|הפרוטוקול (קובע|מחייב|אומר)|לפי הפרוטוקול|לפי הנהלים|בסמכות החובש|אסור לחובש|מותר לחובש|הנחיות מד"א)/;

const SPO2_CLAIM = /(?:סטורציה|סטורצייה|spO2|sp02|רוויון|חמצון)[^0-9\n]{0,14}(\d{2,3})/gi;
const SPO2_PCT = /(\d{2,3})\s*%/g;
const BP_CLAIM = /(?:לחץ\s*דם|ל["״']ד|סיסטולי|דיאסטולי)[^0-9\n]{0,16}(\d{2,3})(?:\s*\/\s*(\d{2,3}))?/g;
const BP_PAIR = /(\d{2,3})\s*\/\s*(\d{2,3})/g;
const HR_CLAIM = /(?:דופק|רדיאלי|פריפרי)[^0-9\n]{0,16}(\d{2,3})/g;
const RR_CLAIM = /(?:נשימות|קצב\s*נשימ)[^0-9\n]{0,16}(\d{1,2})/g;
const RR_UNIT = /(\d{1,2})\s*נשימות/g;

/** מספרי מדדים שהבוחן טוען להם במשפט (סטורציה, לחץ דם, דופק, נשימות). */
export function vitalsClaims(sentence: string): number[] {
  const out: number[] = [];
  const push = (re: RegExp, group = 1) => {
    re.lastIndex = 0;
    let m: RegExpExecArray | null;
    while ((m = re.exec(sentence))) {
      const v = parseInt(m[group], 10);
      if (Number.isFinite(v)) out.push(v);
    }
  };
  push(SPO2_CLAIM); push(SPO2_PCT); push(BP_CLAIM); push(BP_PAIR); push(HR_CLAIM); push(RR_CLAIM); push(RR_UNIT);
  // בלחץ דם "120/80" גם הדיאסטולי הוא ערך נמדד
  BP_CLAIM.lastIndex = 0;
  let m: RegExpExecArray | null;
  while ((m = BP_CLAIM.exec(sentence))) {
    if (m[2]) {
      const d = parseInt(m[2], 10);
      if (Number.isFinite(d)) out.push(d);
    }
  }
  return Array.from(new Set(out));
}

export interface GuardOptions {
  phase: 'scenario' | 'summary';
  /** ערכי מדדים מותרים (מבלוק מצב המנוע). undefined = אין אכיפת מספרים (תרחיש בלי מנוע). */
  allowed?: Set<number>;
}

export interface GuardResult {
  text: string;
  flags: string[];
}

function splitSentences(line: string): string[] {
  return line.split(/(?<=[.!?])\s+/);
}

/**
 * מנקה תשובת בוחן. מחזיר גם רשימת דגלים ללוג, כדי שאפשר יהיה לראות מה נחתך ולמה.
 */
export function guardText(text: string, opts: GuardOptions): GuardResult {
  const flags: string[] = [];
  const lines = text.split('\n').map((line) => {
    if (!line.trim()) return line;
    const kept: string[] = [];
    for (const sentence of splitSentences(line)) {
      if (AUSCULTATION.test(sentence)) {
        flags.push('auscultation');
        continue;
      }
      if (opts.phase !== 'summary' && PROTOCOL_LECTURE.test(sentence)) {
        flags.push('protocol-lecture');
        continue;
      }
      if (opts.phase !== 'summary' && opts.allowed) {
        const claims = vitalsClaims(sentence);
        if (claims.some((n) => !opts.allowed!.has(n))) {
          flags.push('invented-vitals');
          continue;
        }
      }
      kept.push(sentence);
    }
    return kept.join(' ').trim();
  });
  return { text: lines.filter((l, i) => l.trim().length > 0 || lines[i] === '').join('\n'), flags };
}
