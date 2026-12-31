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
  /** כפיית מצב המסתם לצורכי בדיקה: blocked = המסתם נחסם, ok = מסתם תקין */
  sealOverride?: 'blocked' | 'ok';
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

/** האם המסתם של האטם ייחסם בתרחיש הזה (בערך 1 מכל 4 תרחישים) */
export function valveBlocks(seed: number, override?: 'blocked' | 'ok'): boolean {
  if (override) return override === 'blocked';
  const x = Math.sin((seed % 104729) * 3.1) * 10000;
  return x - Math.floor(x) < 0.25;
}

// ── זיהוי פעולות ───────────────────────────────────────────────────────────
const NEG = /(לא|אין|בלי|טרם)[^.!?\n]{0,24}(מניח|הנחתי|שמתי|שם|מאטם|אוטם|מחבר|נותן|מרים|מסיר|מזעיק|אשרמן|שסתום)/;
const SEAL_ON = /(אשרמן|שסתום|אוטם|אטימה|מכסה את הפצע)/;
const SEAL_OFF = /((מרים|הרים|הרמתי|מסיר|הסיר|הסרתי|פותח|פותחת|משחרר|משחררת|מנתק|מוריד|הוריד|הורדתי|מורידה)[^.!?\n]{0,18}(אשרמן|שסתום|אטם|אטימה|אוטם))|((אשרמן|שסתום|אטם|אטימה|אוטם)[^.!?\n]{0,20}(הוסר|הורם|שוחרר|נפתח|נותק|הורד|הרים|מסיר|פותח|משחרר|מנתק|מוריד))/;
const SEAL_OFF_NEG = /(לא|אין|בלי|טרם)[^.!?\n]{0,18}(מרים|הרים|מסיר|הסיר|פותח|משחרר|מנתק|מוריד|הוסר|הורם|שוחרר|נפתח|נותק)/;
const OXYGEN = /חמצן/;
const OXYGEN_NEG = /(ללא|בלי|אין)\s+חמצן/;
const FLUIDS = /(עירוי|נוזלים|קו\s*וריד|פותח\s*וריד|מתחיל\s*נוזלים|מזרים)/;
const LEG_RAISE = /(מרים|הרים|הרמת|מגביה)[^.!?\n]{0,14}רגל/;
const EVAC = /(מעלה לאמבולנס|מעלה את המטופל|מתחיל לפנות|מתחיל פינוי|מתחיל בפינוי|מפנה|פינוי לבית|מעלה לאלונקה|בדרך לבית החולים|לקראת חבירה|לחבירה)/;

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
    if (SEAL_OFF.test(txt) && !SEAL_OFF_NEG.test(txt)) {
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
export function computeVitals({ seed, minutes, actions, sealOverride }: EngineInput): Vitals {
  const f = progressionFactor(seed);
  const t = Math.max(0, Math.round(minutes));
  const tTension = tensionMinute(seed);
  const p = parseActions(actions);

  // מסתם שנחסם: האטם עצמו יוצר לחץ כלוא — זה המקרה האקראי (כ-25%)
  const blocked = valveBlocks(seed, sealOverride);
  const raised = p.sealOff !== undefined && p.sealOn !== undefined && p.sealOff >= p.sealOn;
  const evacuated = p.evac !== undefined && p.evac <= t;

  let spo2 = BASE.spo2;
  let sys = BASE.sys;
  let hr = BASE.hr;
  let rr = BASE.rr;
  let oxygenGain = 0;

  for (let m = 1; m <= t; m++) {
    const evacNow = p.evac !== undefined && m >= p.evac;
    const sealOnNow = p.sealOn !== undefined && m > p.sealOn;
    const raisedNow = raised && m >= (p.sealOff ?? Infinity);
    // מסתם חסום: הלחץ מתפתח שלוש דקות אחרי הנחת האטם, גם אם הונח מוקדם
    const tensionStart = blocked && p.sealOn !== undefined ? Math.min(tTension, p.sealOn + 3) : tTension;
    // אטם תקין שהונח לפני הלחץ — עוצר אותו; הרמה מחזירה את הפצע לפתוח
    const sealHeldEarly = !blocked && sealOnNow && !raisedNow && p.sealOn !== undefined && p.sealOn < tensionStart;
    const tensionActive = !sealHeldEarly && m >= tensionStart;
    // אוויר כלוא exists רק אם המסתם נחסם, או אם האטם הונח אחרי שהלחץ כבר התפתח
    const trappedAir = blocked || (p.sealOn !== undefined && p.sealOn >= tensionStart);
    const rate = tensionActive ? RATE_TENSION : RATE_OPEN;

    // הרמת אטם ששיחררה אוויר כלוא: הלחץ משתחרר וההידרדרות נעצרת לכמה דקות
    const relieved = raisedNow && trappedAir && m - (p.sealOff ?? 0) <= 8;
    // ירידה מהפציעה — נעצרת כשהמטופל כבר בפינוי (הועבר לטיפול) או כשהלחץ שוחרר
    if (!evacNow && !relieved) {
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

    // הרמת אטם כשיש לחץ: האוויר הכלוא משתחרר והמדדים משתפרים בבירור
    if (relieved) {
      // שחרור האוויר הכלוא נותן קפיצה מיידית בשתי הדקות הראשונות, ואז המשך שיפור מתון
      const boost = m - (p.sealOff ?? 0) <= 2 ? 4 : 2;
      spo2 += boost;
      sys += boost;
      hr -= 2;
      rr -= 1;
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
export function describeTimeline(seed: number, minutes: number, actions: string[] | ActionEvent[], sealOverride?: 'blocked' | 'ok'): string {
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
  const blocked = valveBlocks(seed, sealOverride);
  const sealEarly = p.sealOn !== undefined && p.sealOn < tTension;
  const events = parts.length ? `אירועים: ${parts.join(', ')}. ` : '';
  // האם ההסרה בוצעה בזמן ההידרדרות, או רק במסירה/בפינוי
  const removedDuringRun = p.sealOff !== undefined && (p.evac === undefined || p.sealOff < p.evac);
  const story = blocked && p.sealOn !== undefined
    ? `המסתם של האטם נחסם, וחזה אוויר בלחץ התפתח למרות האטם (מדקה ${Math.min(tTension, p.sealOn + 3)})${
        p.sealOff === undefined
          ? '; האטם לא הורם'
          : removedDuringRun
          ? `; הרמת האטם בדקה ${p.sealOff} שיחררה את האוויר ושיפרה את המדדים`
          : `; האטם הוסר רק במסירה/בפינוי (דקה ${p.sealOff}), לאחר שההידרדרות כבר התרחשה — אין לזכות על הסרה מתקנת`
      }`
    : sealEarly
    ? `אטם תקין הונח בדקה ${p.sealOn} ומנע התפתחות חזה אוויר בלחץ (שאחרת היה מתפתח בדקה ${tTension})`
    : `חזה אוויר בלחץ התפתח בדקה ${tTension}`;
  return `${events}${story}. סוף המעקב: ${describeVitals(computeVitals({ seed, minutes, actions, sealOverride }))}`;
}
