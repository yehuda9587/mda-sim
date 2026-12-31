// מנוע מדדים דטרמיניסטי לפיילוט: פצע חודר בחזה.
// עיקרון: הפציעה מכתיבה את ההידרדרות; פעולה נכונה משנה את הקצב, לא את הכיוון.
// v3 (אחרי ביקורת Claude/GPT): חישוב צעד-צעד עם זמן לכל פעולה, זיהוי פעולות מובנה עם שלילה,
// מודל אשרמן עם מצב פתוח/חסום, התפתחות חזה אוויר בלחץ, ואין תקרת סטורציה מלאכותית.
export interface Vitals {
  minute: number;
  rr: number;
  hr: number;
  sys: number;
  dia: number;
  spo2: number;
  consciousness: string;
}

export interface ActionEvent {
  minute: number;
  text: string;
}

export interface EngineInput {
  seed: number;
  minutes: number;
  /** רשימת הודעות המשתמש. מחרוזות = מרווח 2 דקות בין הודעה להודעה (תאימות לאחור). */
  actions: string[] | ActionEvent[];
}

const BASE = { rr: 26, hr: 118, sys: 96, dia: 60, spo2: 89 };

// קצב התדרדרות בדקה לפני התפתחות לחץ, ואחריה
const RATE_OPEN = { rr: 0.7, hr: 1.5, sys: 0.3, spo2: 0.5 };
const RATE_TENSION = { rr: 1.0, hr: 2.0, sys: 1.5, spo2: 1.0 };

export function seedFromString(s: string): number {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return Math.abs(h);
}

/** מקדם התדרדרות בין 0.7 ל-1.3, נקבע פעם אחת לתרחיש */
export function progressionFactor(seed: number): number {
  const x = Math.sin(seed % 100000) * 10000;
  const frac = x - Math.floor(x);
  return 0.7 + frac * 0.6;
}

/** דקת התפתחות חזה אוויר בלחץ — קבועה לתרחיש, בין 15 ל-22 דקות */
export function tensionMinute(seed: number): number {
  const x = Math.sin((seed % 7919) * 1.7) * 10000;
  const frac = x - Math.floor(x);
  // חלון 15-22 דקות: trainee שעושה סקר מסודר (2+ דקות לתור) עדיין מספיק לאטום לפני התפתחות לחץ
  return 15 + Math.round(frac * 7);
}

// ── זיהוי פעולות ───────────────────────────────────────────────────────────
const NEG = /(לא|אין|בלי|טרם)[^.!?\n]{0,24}(מניח|הנחתי|שמתי|שם|מאטם|אוטם|מחבר|נותן|מרים|מסיר|מזעיק|אשרמן|שסתום)/;
const SEAL_ON = /(אשרמן|שסתום|אוטם|אטימה|מכסה את הפצע)/;
const SEAL_OFF = /(מרים|הרים|מסיר|הסיר|פותח|משחרר|מנתק|מוריד|הוריד|הורדתי|מורידה)[^.!?\n]{0,18}(אשרמן|שסתום|אטימה)/;
const OXYGEN = /חמצן/;
const OXYGEN_NEG = /(ללא|בלי|אין)\s+חמצן/;
const FLUIDS = /(עירוי|נוזלים|קו\s*וריד|פותח\s*וריד|מתחיל\s*נוזלים|מזרים)/;
const LEG_RAISE = /(מרים|הרים|הרמת|מגביה)[^.!?\n]{0,14}רגל/;
const EVAC = /(מעלה לאמבולנס|מתחיל לפנות|מפנה|פינוי לבית|מעלה לאלונקה|בדרך לבית החולים)/;

interface Parsed {
  oxygen?: number; // דקה ראשונה של חמצן
  sealOn?: number;
  sealOff?: number;
  fluids?: number;
  evac?: number;
}

function toEvents(actions: string[] | ActionEvent[]): ActionEvent[] {
  if (!actions.length) return [];
  if (typeof actions[0] === 'string') {
    return (actions as string[]).map((text, i) => ({ minute: i * 2, text }));
  }
  return actions as ActionEvent[];
}

export function parseActions(actions: string[] | ActionEvent[]): Parsed {
  const events = toEvents(actions);
  const p: Parsed = {};
  for (const e of events) {
    const txt = e.text || '';
    const negated = NEG.test(txt);
    if (p.oxygen === undefined && OXYGEN.test(txt) && !OXYGEN_NEG.test(txt)) p.oxygen = e.minute;
    if (SEAL_OFF.test(txt)) {
      if (p.sealOff === undefined) p.sealOff = e.minute;
      continue;
    }
    if (p.sealOn === undefined && !negated && SEAL_ON.test(txt)) p.sealOn = e.minute;
    if (p.fluids === undefined && !negated && FLUIDS.test(txt)) p.fluids = e.minute;
    if (p.evac === undefined && EVAC.test(txt)) p.evac = e.minute;
  }
  return p;
}

/** האם המנוע מנהל את התרחיש. שדה engine בתרחיש גובר על זיהוי לפי שם. */
export function engineApplies(scenario: any): boolean {
  if (scenario && typeof scenario.engine === 'string') return scenario.engine === 'penetrating-chest';
  const name = String(scenario?.name ?? '');
  return /פגיעה בחזה/.test(name);
}

// ── סימולציה צעד-צעד ───────────────────────────────────────────────────────
export function computeVitals({ seed, minutes, actions }: EngineInput): Vitals {
  const f = progressionFactor(seed);
  const t = Math.max(0, Math.round(minutes));
  const tTension = tensionMinute(seed);
  const p = parseActions(actions);

  // האם האטם הונח לפני שהתפתח לחץ — ואז הלחץ לא מתפתח; אחרת הוא ממשיך עד פינוי
  const sealedEarly = p.sealOn !== undefined && p.sealOn < tTension;
  const raised = p.sealOff !== undefined && p.sealOn !== undefined && p.sealOff >= p.sealOn;
  const sealed = p.sealOn !== undefined && !raised && (p.sealOff === undefined || p.sealOff > t);
  const evacuated = p.evac !== undefined && p.evac <= t;

  let spo2 = BASE.spo2;
  let sys = BASE.sys;
  let hr = BASE.hr;
  let rr = BASE.rr;
  let oxygenGain = 0;

  for (let m = 1; m <= t; m++) {
    const evacNow = p.evac !== undefined && m >= p.evac;
    // הרמת אטם שהונח מוקדם מחזירה את הפצע לפתוח — ההידרדרות חוזרת
    const sealHeldEarly = sealedEarly && !(raised && m > (p.sealOff ?? Infinity));
    const tensionActive = !sealHeldEarly && m >= tTension;
    const rate = tensionActive ? RATE_TENSION : RATE_OPEN;

    // ירידה מהפציעה — נעצרת כשהמטופל כבר בפינוי (הועבר לטיפול)
    if (!evacNow) {
      spo2 -= rate.spo2 * f;
      sys -= rate.sys * f;
      hr += rate.hr * f;
      rr += rate.rr * f;
    }

    // חמצן: עלייה של 3-4 נקודות תוך דקה-שתיים, ואז שמירה (בלי תקרה קשיחה)
    if (p.oxygen !== undefined && m > p.oxygen && oxygenGain < 4) {
      spo2 += 2;
      oxygenGain += 2;
    }

    // אטם שהונח לפני התפתחות לחץ: ההידרדרות נעצרת והמדדים מתייצבים
    if (sealHeldEarly && p.sealOn !== undefined && m > p.sealOn) {
      // האטם עוצר את הדליפה; המדדים מטפסים בחזרה לערכי הבסיס ואז מתייצבים — לא משתפרים מעבר להם
      if (spo2 < BASE.spo2 + 3) spo2 += RATE_OPEN.spo2 * f + (m - p.sealOn <= 4 ? 0.6 : 0);
      if (sys < BASE.sys - 1) sys += RATE_OPEN.sys * f;
      if (hr > BASE.hr + 4) hr -= RATE_OPEN.hr * f;
      if (rr > BASE.rr + 2) rr -= RATE_OPEN.rr * f;
    }

    // הרמת אטם כשיש לחץ: האוויר הכלוא משתחרר והמדדים משתפרים
    if (raised && !sealedEarly && m > (p.sealOff ?? Infinity) && m - (p.sealOff ?? 0) <= 6) {
      spo2 += 1.5;
      sys += 1.5;
      hr -= 1.2;
      rr -= 0.8;
    }

    // נוזלים: רק כשיש ירידה בלחץ
    if (p.fluids !== undefined && m > p.fluids && sys < 90 && !evacNow) {
      sys += 0.8;
    }

    // פינוי: עצירת ההידרדרות והתאוששות חלקית — הפתרון ברמת BLS
    if (evacNow) {
      if (spo2 < BASE.spo2 + 3) spo2 += 0.6;
      if (sys < BASE.sys - 1) sys += 0.8;
      if (hr > BASE.hr + 4) hr -= 0.8;
      if (rr > BASE.rr + 2) rr -= 0.5;
    }
  }

  spo2 = Math.min(97, Math.max(70, spo2));
  sys = Math.min(110, Math.max(60, sys));
  hr = Math.min(150, Math.max(60, hr));
  rr = Math.min(40, Math.max(8, rr));
  const dia = Math.max(35, Math.min(70, Math.round(sys * 0.62)));

  // הכרה נגזרת גם מסטורציה וגם מלחץ דם — לא מלחץ דם בלבד
  const consciousness =
    spo2 < 80 || sys < 75 ? 'מגיב לכאב (P)' : spo2 < 88 || sys < 90 ? 'מגיב לקול (V)' : 'ערני (A)';

  return {
    minute: t,
    rr: Math.round(rr),
    hr: Math.round(hr),
    sys: Math.round(sys),
    dia,
    spo2: Math.round(spo2),
    consciousness,
  };
}

export function describeVitals(v: Vitals): string {
  return `דקה ${v.minute}: נשימות ${v.rr} בדקה, דופק ${v.hr}, לחץ דם ${v.sys}/${v.dia}, סטורציה ${v.spo2}%, הכרה ${v.consciousness}`;
}

/** יומן אירועים שהקוד מייצר — הבסיס להסבר סיבתיות בסיכום */
export function describeTimeline(seed: number, minutes: number, actions: string[] | ActionEvent[]): string {
  const p = parseActions(actions);
  const parts: string[] = [];
  const mark = (label: string, m?: number) => {
    if (m !== undefined) parts.push(`${label} בדקה ${m}`);
  };
  mark('חמצן', p.oxygen);
  mark('אשרמן', p.sealOn);
  mark('הרמת אשרמן', p.sealOff);
  mark('נוזלים', p.fluids);
  mark('פינוי', p.evac);
  const tTension = tensionMinute(seed);
  const sealedEarly = p.sealOn !== undefined && p.sealOn < tTension;
  const events = parts.length ? `אירועים: ${parts.join(', ')}. ` : '';
  return `${events}חזה אוויר בלחץ ${sealedEarly ? 'נמנע (אטם לפני דקה ' + tTension + ')' : 'התפתח בדקה ' + tTension}. סוף המעקב: ${describeVitals(computeVitals({ seed, minutes, actions }))}`;
}
