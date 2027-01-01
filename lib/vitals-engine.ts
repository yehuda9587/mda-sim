// מנוע מדדים דטרמיניסטי לפיילוט: פצע חודר בחזה.
// עיקרון: הפציעה מכתיבה את ההידרדרות; פעולה נכונה משנה את הקצב, לא את הכיוון.
// v4: לכל פעולה יש דקת תרחיש אמיתית (לא אינדקס הודעה), זיהוי פעולות לפי פועל/שלילה/שאלה,
// וחמצן לפי קצב זרימה והתקן — 2 ליטר בנזלת אינו 15 ליטר במסכה.
import {
  ActionEvent,
  EVAC,
  EVAC_PLAN,
  firstActionMinute,
  FLUIDS,
  IV_ACCESS,
  LEG_RAISE,
  OxygenLevel,
  oxygenMinute,
  oxygenTimeline,
  SEAL_OFF,
  SEAL_ON,
  sealTimeline,
} from './action-parser';

export type { ActionEvent };

export interface Vitals {
  minute: number;
  rr: number;
  hr: number;
  sys: number;
  dia: number;
  spo2: number;
  consciousness: string;
}

export interface EngineInput {
  seed: number;
  minutes: number;
  /** רשימת פעולות עם דקת תרחיש. מחרוזות = תאימות לאחור בלבד (מרווח 2 דקות). */
  actions: string[] | ActionEvent[];
  /** כפיית מצב המסתם לצורכי בדיקה: blocked = המסתם נחסם, ok = מסתם תקין */
  sealOverride?: 'blocked' | 'ok';
  /** שעון התרחיש — משמש רק כשהפעולות נמסרו כמחרוזות בלי זמנים */
  clock?: number;
}

const BASE = { rr: 26, hr: 118, sys: 96, dia: 60, spo2: 89 };

// קצב התדרדרות בדקה לפני התפתחות לחץ, ואחריה
const RATE_OPEN = { rr: 0.7, hr: 1.5, sys: 0.3, spo2: 0.5 };
const RATE_TENSION = { rr: 0.8, hr: 1.4, sys: 0.7, spo2: 0.7 };

// מודל לחץ לא-לינארי (אושר ע"י יהודה, 31.12.2026): בזמן חזה אוויר בלחץ הקצב
// מוכפל ב-1 + דקות מתחילת הלחץ / 10, עד פי 2.5. מטופל שמאטמא מאוחר מדרדר מהר.
const TENSION_ACCEL_MINUTES = 10;
const TENSION_MAX_MULTIPLIER = 2.5;
export function tensionMultiplier(minutesSinceTension: number): number {
  if (minutesSinceTension <= 0) return 1;
  return Math.min(TENSION_MAX_MULTIPLIER, 1 + minutesSinceTension / TENSION_ACCEL_MINUTES);
}

// ── מודל החמצן (אושר ע"י יהודה 31.12.2026 כגורמים; המספרים הם בחירה שלי) ──
// העלייה תלויה בארבעה דברים: קצב הזרימה וההתקן, מצב הפציעה (פצע אטום/פתוח/לחץ פעיל),
// הסטורציה שממנה מתחילים, וזמן — עלייה הדרגתית עד תקרה. חמצן אינו מתקן פצע פתוח.
const OXY_DEVICE: Record<OxygenLevel, number> = { high: 1, mid: 0.6, low: 0.3 };
// 6 נקודות עלייה מקסימלית בתמיכה מלאה בפצע אטום; פצע פתוח 0.4 ממנה; לחץ פעיל 0.15
const OXY_INJURY = { sealed: 1, open: 0.4, tension: 0.15 };
const OXY_MAX_GAIN = 6;
// קצב ההתקרבות לתקרה לכל דקה (עלייה הדרגתית, לא קפיצה)
const OXY_RATE = 0.5;

// ── התייצבות אחרי טיפול נכון: עוצרת את ההידרדרות, משפרת במעט, ולא מחזירה לבריאות ──
const STABILIZE_EARLY = { spo2: 3, sys: 3, hr: 4, rr: 2 };   // אטם לפני התפתחות לחץ
const STABILIZE_RELIEF = { spo2: 4, sys: 4, hr: 5, rr: 3 };   // שחרור אוויר כלוא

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

export interface Parsed {
  sealEvents?: { minute: number; on: boolean }[];
  oxygenEvents?: { minute: number; level: OxygenLevel }[];
  oxygen?: number;
  oxygenLevel?: OxygenLevel;
  sealOn?: number;
  sealOff?: number;
  fluids?: number;
  ivAccess?: number;
  legRaise?: number;
  evac?: number;
}

/**
 * המרת קלט האירועים לרשומה עם דקה.
 * כשמגיעות מחרוזות בלי זמנים — מפזרים על שעון התרחשיון במקום מרווח קבוע של 2 דקות.
 */
function toEvents(actions: string[] | ActionEvent[], clock = 0): ActionEvent[] {
  if (!actions.length) return [];
  if (typeof actions[0] === 'string') {
    // תאימות לאחור בלבד: דקה אחת לפעולה, קבועה — לא מתפזרת מחדש כשהשעון מתקדם
    return (actions as string[]).map((text, i) => ({ text, minute: i }));
  }
  return (actions as ActionEvent[])
    .map((a) => ({
      text: String(a?.text ?? ''),
      minute: Number.isFinite(a?.minute) ? Number(a.minute) : 0,
    }))
    .sort((x, y) => x.minute - y.minute);
}

export function parseActions(actions: string[] | ActionEvent[], clock = 0): Parsed {
  const events = toEvents(actions, clock);
  const p: Parsed = {};
  p.oxygenEvents = oxygenTimeline(events);
  const oxy = p.oxygenEvents[0];
  if (oxy) {
    p.oxygen = oxy.minute;
    p.oxygenLevel = oxy.level;
  }
  p.sealEvents = sealTimeline(events);
  p.sealOff = firstActionMinute(events, SEAL_OFF);
  p.sealOn = firstActionMinute(events, SEAL_ON);
  // גישה ורידית (פתיחת קו) אינה מתן נוזלים — היא נרשמת בנפרד ואינה משנה מדדים
  p.ivAccess = firstActionMinute(events, IV_ACCESS);
  p.fluids = firstActionMinute(events, FLUIDS);
  p.legRaise = firstActionMinute(events, LEG_RAISE);
  // "מתכנן פינוי" אינו פינוי בפועל
  p.evac = firstActionMinute(events, EVAC, { exclude: EVAC_PLAN });
  return p;
}

/** האם המנוע מנהל את התרחיש. תג engine בתרחיש גובר; שם הוא רק גיבוי לאחור. */
export function engineApplies(scenario: any): boolean {
  if (scenario && typeof scenario.engine === 'string') return scenario.engine === 'penetrating-chest';
  const name = String(scenario?.name ?? '');
  return /פגיעה בחזה/.test(name);
}

// ── סימולציה צעד-צעד ───────────────────────────────────────────────────────
export function computeVitals({ seed, minutes, actions, sealOverride, clock }: EngineInput): Vitals {
  const f = progressionFactor(seed);
  const t = Math.max(0, Math.round(minutes));
  const tTension = tensionMinute(seed);
  const p = parseActions(actions, clock ?? t);

  // מסתם שנחסם: האטם עצמו יוצר לחץ כלוא — זה המקרה האקראי (כ-25%)
  const blocked = valveBlocks(seed, sealOverride);
  const sealEvents = p.sealEvents ?? [];
  const firstSealOn = sealEvents.find((e) => e.on)?.minute ?? p.sealOn;
  const evacuated = p.evac !== undefined && p.evac <= t;

  let spo2 = BASE.spo2;
  let sys = BASE.sys;
  let hr = BASE.hr;
  let rr = BASE.rr;
  const oxygenEvents = p.oxygenEvents ?? [];
  const oxygenStart = oxygenEvents[0]?.minute ?? p.oxygen;
  // הסטורציה שממנה החמצן התחיל — התקרה נמדדת ממנה, לא מערך בסיס קבוע
  let satAtOxygenStart: number | undefined;
  // תמונת מצב ברגע הטיפול: היציבות נמדדת ממנה, ולכן הטיפול משפר במעט ולא מחזיר לבריאות
  let atSeal: { spo2: number; sys: number; hr: number; rr: number } | undefined;
  let atRelief: { spo2: number; sys: number; hr: number; rr: number } | undefined;
  let atEvac: { spo2: number; sys: number; hr: number; rr: number } | undefined;
  let fluidGain = 0;

  for (let m = 1; m <= t; m++) {
    const evacNow = p.evac !== undefined && m > p.evac;
    // מצב האטם לפי האירוע האחרון לפני הדקה הזו — כך הרמה והנחה מחדש עובדות
    const lastSeal = [...sealEvents].reverse().find((e) => e.minute < m);
    const sealOnNow = lastSeal ? lastSeal.on : false;
    const liftedNow = sealEvents.some((e) => !e.on && e.minute < m);
    const raisedNow = liftedNow && !sealOnNow;
    // מסתם חסום: הלחץ מתפתח שלוש דקות אחרי הנחת האטם, גם אם הונח מוקדם
    const tensionStart = blocked && firstSealOn !== undefined ? Math.min(tTension, firstSealOn + 3) : tTension;
    // אטם תקין שהונח לפני הלחץ — עוצר אותו; הרמה מחזירה את הפצע לפתוח
    const sealHeldEarly = !blocked && sealOnNow && firstSealOn !== undefined && firstSealOn < tensionStart;
    const tensionActive = !sealHeldEarly && m >= tensionStart;
    // אוויר כלוא exists רק אם המסתם נחסם, או אם האטם הונח אחרי שהלחץ כבר התפתח
    const trappedAir = blocked || (firstSealOn !== undefined && firstSealOn >= tensionStart);
    // קצב הלחץ מאיץ עם הזמן; הקצב הפתוח נשאר לינארי
    // הרמת אטם ששיחררה אוויר כלוא: הלחץ משתחרר — ההידרדרות נעצרת ומתייצבת
    const relieved = raisedNow && trappedAir;
    const pressureActive = tensionActive && !relieved;
    const accel = pressureActive ? tensionMultiplier(m - tensionStart) : 1;
    const rate = pressureActive
      ? { rr: RATE_TENSION.rr * accel, hr: RATE_TENSION.hr * accel, sys: RATE_TENSION.sys * accel, spo2: RATE_TENSION.spo2 * accel }
      : RATE_OPEN;

    // ירידה מהפציעה — נעצרת בפינוי, כשהפצע נאטם לפני שהלחץ התפתח, או כשהלחץ שוחרר
    if (!evacNow && !relieved && !sealHeldEarly) {
      spo2 -= rate.spo2 * f;
      sys -= rate.sys * f;
      hr += rate.hr * f;
      rr += rate.rr * f;
    }

    // תמונות המצב נלכדות אחרי הירידה של הדקה שבה בוצע הטיפול
    if (sealOnNow && !atSeal) atSeal = { spo2, sys, hr, rr };
    if (relieved && !atRelief) atRelief = { spo2, sys, hr, rr };
    if (!relieved && atRelief) atRelief = undefined; // הנחה מחדש: שחרור חדש ילכד תמונת מצב חדשה
    if (evacNow && !atEvac) atEvac = { spo2, sys, hr, rr };
    if (oxygenStart !== undefined && m === oxygenStart + 1 && satAtOxygenStart === undefined) satAtOxygenStart = spo2;
    // עוגן התקרה מתעדכן כשהפצע מטופל — אחרת חמצן מאוחר ננעל לתקרה נמוכה לתמיד
    if (satAtOxygenStart !== undefined) {
      if (atSeal && atSeal.spo2 > satAtOxygenStart) satAtOxygenStart = atSeal.spo2;
      if (atRelief && atRelief.spo2 > satAtOxygenStart) satAtOxygenStart = atRelief.spo2;
    }

    // חמצן: עלייה הדרגתית לעבר תקרה שנגזרת מהתקן, ממצב הפציעה ומהסטורציה ההתחלתית.
    // ההתקן בזמן נתון הוא האחרון שהוחלף — העלאה מ-2 ליטר ל-15 ליטר נכנסת לתוקף
    const oxyNow = [...oxygenEvents].reverse().find((e) => e.minute < m);
    const oxyDevice = oxyNow ? OXY_DEVICE[oxyNow.level] : 0;
    if (oxyNow && m > oxyNow.minute) {
      const injury = pressureActive ? OXY_INJURY.tension : sealOnNow && !raisedNow ? OXY_INJURY.sealed : OXY_INJURY.open;
      // ככל שהסטורציה ההתחלתית נמוכה יותר יש יותר מרווח לעלייה (עד פי 1.5), ובסטורציה גבוהה פחות
      const headroom = Math.max(0.6, Math.min(1.5, (97 - (satAtOxygenStart ?? BASE.spo2)) / 8));
      const ceiling = Math.min(97, (satAtOxygenStart ?? BASE.spo2) + OXY_MAX_GAIN * oxyDevice * injury * headroom);
      // קצב ההתקרבות תלוי גם בהתקן — מסכה מעלה מהר, נזלת לאט
      if (spo2 < ceiling) spo2 += Math.min(OXY_RATE * (0.4 + 0.6 * oxyDevice), ceiling - spo2);
    }

    // טיפול נכון מייצב: אין הידרדרות, יש שיפור קטן, ואין חזרה לבריאות
    if (sealHeldEarly && atSeal) {
      const capSpo2 = Math.min(BASE.spo2, atSeal.spo2 + STABILIZE_EARLY.spo2);
      const capSys = Math.min(BASE.sys, atSeal.sys + STABILIZE_EARLY.sys);
      if (spo2 < capSpo2) spo2 += Math.min(0.5, capSpo2 - spo2);
      if (sys < capSys) sys += Math.min(0.4, capSys - sys);
      if (hr > atSeal.hr - STABILIZE_EARLY.hr) hr -= 0.4;
      if (rr > atSeal.rr - STABILIZE_EARLY.rr) rr -= 0.3;
    }

    if (relieved && atRelief) {
      const capSpo2 = Math.min(BASE.spo2, atRelief.spo2 + STABILIZE_RELIEF.spo2);
      const capSys = Math.min(BASE.sys, atRelief.sys + STABILIZE_RELIEF.sys);
      if (spo2 < capSpo2) spo2 += Math.min(0.6, capSpo2 - spo2);
      if (sys < capSys) sys += Math.min(0.5, capSys - sys);
      if (hr > atRelief.hr - STABILIZE_RELIEF.hr) hr -= 0.5;
      if (rr > atRelief.rr - STABILIZE_RELIEF.rr) rr -= 0.4;
    }

    // נוזלים: רק כשיש ירידה בלחץ, בסך הכל עד 10 נקודות, ובחזה אוויר בלחץ ההשפעה קטנה
    // (נוזלים אינם מטפלים בהלם חסימתי, והם אינם מחליפים שחרור לחץ)
    if (p.fluids !== undefined && m > p.fluids && sys < 90 && !evacNow && fluidGain < 10) {
      const step = Math.min(pressureActive ? 0.2 : 0.8, 10 - fluidGain);
      sys += step;
      fluidGain += step;
    }

    // חסימה בכל דקה: הערכים הפנימיים לא בורחים הרחק מתחת לתצוגה
    spo2 = Math.min(97, Math.max(65, spo2));
    sys = Math.min(110, Math.max(50, sys));
    hr = Math.min(160, Math.max(60, hr));
    rr = Math.min(45, Math.max(8, rr));

    // פינוי: עוצר את ההידרדרות, ומשפר במעט רק אם הפצע טופל. גם אז אין חזרה לבריאות.
    if (evacNow && atEvac) {
      const addressed = sealHeldEarly || relieved;
      const capSpo2 = addressed ? Math.min(BASE.spo2, atEvac.spo2 + 2) : atEvac.spo2;
      const capSys = addressed ? Math.min(BASE.sys, atEvac.sys + 2) : atEvac.sys;
      if (spo2 < capSpo2) spo2 += Math.min(0.6, capSpo2 - spo2);
      if (sys < capSys) sys += Math.min(0.8, capSys - sys);
      if (hr > atEvac.hr - 3) hr -= 0.8;
      if (rr > atEvac.rr - 2) rr -= 0.5;
    }
  }

  // רצפות נמוכות יותר: המטופל ממשיך להדרדר גם בשלב הלחץ המאוחר ולא נתקע על מספר קבוע
  spo2 = Math.min(97, Math.max(65, spo2));
  sys = Math.min(110, Math.max(50, sys));
  hr = Math.min(160, Math.max(60, hr));
  rr = Math.min(45, Math.max(8, rr));
  const dia = Math.max(35, Math.min(70, Math.round(sys * 0.62)));
  // מעגלים קודם, ואז גוזרים הכרה — שהמצב הנאמר יתאים למספר שמוצג
  const outSpo2 = Math.round(spo2);
  const outSys = Math.round(sys);

  const consciousness =
    outSpo2 < 70 || outSys < 60
      ? 'לא מגיב (U)'
      : outSpo2 < 80 || outSys < 75
      ? 'מגיב לכאב (P)'
      : outSpo2 < 88 || outSys < 90
      ? 'מגיב לקול (V)'
      : 'ערני (A)';

  return {
    minute: t,
    rr: Math.round(rr),
    hr: Math.round(hr),
    sys: outSys,
    dia,
    spo2: outSpo2,
    consciousness,
  };
}

export function describeVitals(v: Vitals, opts: { repeat?: boolean } = {}): string {
  // בטווח טרום-דום מדידה ראשונה אינה נותנת קריאה אמינה; מדידה חוזרת כן מחזירה ערך (אישור יהודה 31.12)
  const repeat = opts.repeat === true;
  const spo2 = v.spo2 < 70 && !repeat ? '<70% (אין קריאה אמינה)' : `${v.spo2}%`;
  const bp = v.sys < 60 && !repeat ? `לא נמדד (הלם עמוק, טרום-דום)` : `${v.sys}/${v.dia}`;
  const hr = v.hr >= 160 && !repeat ? 'מהיר מאוד, לא נספר' : String(v.hr);
  return `דקה ${v.minute}: נשימות ${v.rr} בדקה, דופק ${hr}, לחץ דם ${bp}, סטורציה ${spo2}, הכרה ${v.consciousness}`;
}

const OXY_LABEL: Record<OxygenLevel, string> = {
  high: 'מסכה 10-15 ליטר',
  mid: 'זרימה בינונית',
  low: 'זרימה נמוכה (נזלת/קנולה)',
};

/** יומן האירועים הדטרמיניסטי: כל מה שהמנוע זיהה עד הדקה הנתונה, לפי סדר. */
export function actionLog(p: Parsed, until: number): { minute: number; label: string }[] {
  const log: { minute: number; label: string }[] = [];
  for (const e of p.oxygenEvents ?? []) if (e.minute <= until) log.push({ minute: e.minute, label: `חמצן (${OXY_LABEL[e.level]})` });
  for (const e of p.sealEvents ?? []) if (e.minute <= until) log.push({ minute: e.minute, label: e.on ? 'אשרמן' : 'הרמת אשרמן' });
  if (p.ivAccess !== undefined && p.ivAccess <= until) log.push({ minute: p.ivAccess, label: 'קו וריד (גישה בלבד)' });
  if (p.fluids !== undefined && p.fluids <= until) log.push({ minute: p.fluids, label: 'נוזלים' });
  if (p.legRaise !== undefined && p.legRaise <= until) log.push({ minute: p.legRaise, label: 'הרמת רגליים' });
  if (p.evac !== undefined && p.evac <= until) log.push({ minute: p.evac, label: 'פינוי' });
  return log.sort((a, b) => a.minute - b.minute);
}

/**
 * היסטוריית המדדים בדקות שבהן משהו קרה, ועד הדקה הנוכחית.
 * משמשת גם כרשימת המספרים המותרים לבוחן (שער הפלט), כדי שחזרה על ערך קודם לא תיחשב המצאה.
 */
export function vitalsHistory(
  seed: number,
  clock: number,
  actions: string[] | ActionEvent[],
  sealOverride?: 'blocked' | 'ok',
  limit = 6
): Vitals[] {
  const t = Math.max(0, Math.round(clock));
  const p = parseActions(actions, t);
  const minutes = new Set<number>();
  for (const e of p.sealEvents ?? []) if (e.minute > 0 && e.minute <= t) minutes.add(e.minute);
  for (const e of p.oxygenEvents ?? []) if (e.minute > 0 && e.minute <= t) minutes.add(e.minute);
  for (const m of [p.ivAccess, p.fluids, p.legRaise, p.evac]) if (m !== undefined && m > 0 && m <= t) minutes.add(m);
  minutes.add(t);
  const list = Array.from(minutes).sort((a, b) => a - b).slice(-Math.max(1, limit));
  return list.map((m) => computeVitals({ seed, minutes: m, actions, sealOverride, clock: m }));
}

/**
 * בלוק מצב המנוע שמועבר לבוחן בכל תור: שעון, יומן פעולות, מדדים עכשיו ומדדים שנמסרו קודם.
 * זהו הנתון המחייב — הבוחן אינו משחזר את האירוע מהצ'אט, והוא לא ממציא מספר שאינו כאן.
 */
export function describeEngineState(
  seed: number,
  clock: number,
  actions: string[] | ActionEvent[],
  sealOverride?: 'blocked' | 'ok',
  opts: { repeat?: boolean } = {}
): string {
  const t = Math.max(0, Math.round(clock));
  const p = parseActions(actions, t);
  const log = actionLog(p, t);
  const now = computeVitals({ seed, minutes: t, actions, sealOverride, clock: t });
  const hist = vitalsHistory(seed, t, actions, sealOverride);
  const logText = log.length
    ? log.map((e) => `${e.label} (דקה ${e.minute})`).join(', ')
    : 'לא נרשמו פעולות עדיין';
  const histText = hist
    .filter((v) => v.minute < t)
    .map((v) => `דקה ${v.minute}: נשימות ${v.rr}, דופק ${v.hr}, לחץ ${v.sys}/${v.dia}, סטורציה ${v.spo2}%`)
    .join(' | ');
  return (
    `══ מצב המנוע (נתון מחייב, מיוצר בקוד ואינו משוחזר מהצ'אט) ══\n` +
    `שעון התרחיש: דקה ${t}.\n` +
    `פעולות שנרשמו: ${logText}.\n` +
    `מדדים עכשיו — ${describeVitals(now, opts)}\n` +
    (histText ? `מדדים שנמסרו קודם: ${histText}.\n` : '') +
    `אסור למסור מספר מדד שאינו בבלוק הזה. מדד שנשאל ולא נמדד בתור הזה — חזור על הערך האחרון עם הדקה שלו.\n\n`
  );
}

/** כל המספרים שמותר לבוחן למסור כמדדים — ערכי המנוע בהווה ובעבר, ושעון התרחיש. */
export function allowedVitalNumbers(
  seed: number,
  clock: number,
  actions: string[] | ActionEvent[],
  sealOverride?: 'blocked' | 'ok'
): Set<number> {
  const t = Math.max(0, Math.round(clock));
  const out = new Set<number>([t]);
  for (const v of vitalsHistory(seed, t, actions, sealOverride, 8)) {
    out.add(v.rr); out.add(v.hr); out.add(v.sys); out.add(v.dia); out.add(v.spo2);
    out.add(Math.round((v.sys + v.dia) / 2));
  }
  return out;
}

/** יומן אירועים שהקוד מייצר — הבסיס להסבר סיבתיות בסיכום */
export function describeTimeline(
  seed: number,
  minutes: number,
  actions: string[] | ActionEvent[],
  sealOverride?: 'blocked' | 'ok',
  clock?: number
): string {
  const t = Math.max(0, Math.round(minutes));
  const p = parseActions(actions, clock ?? t);
  const events = (p.sealEvents ?? []).filter((e) => e.minute <= t);
  const firstSealOn = events.find((e) => e.on)?.minute;
  const firstSealOff = events.find((e) => !e.on && e.minute >= (firstSealOn ?? 0))?.minute;
  const tTension = tensionMinute(seed);
  const blocked = valveBlocks(seed, sealOverride);

  // יומן כרונולוגי, ורק אירועים שקרו עד הדקה הזו — לא אירועים עתידיים
  const log = actionLog(p, t);
  const eventsText = log.length ? `אירועים: ${log.map((e) => `${e.label} בדקה ${e.minute}`).join(', ')}. ` : '';

  // הסרת אטם נחשבת פעולה מתקנת רק אם הייתה הנחה לפניה ובזמן ההידרדרות
  const reliefCounts = firstSealOn !== undefined && firstSealOff !== undefined && firstSealOff < t;
  const tensionStart = blocked && firstSealOn !== undefined ? Math.min(tTension, firstSealOn + 3) : tTension;

  let story: string;
  if (blocked && firstSealOn !== undefined) {
    story = t >= tensionStart
      ? `המסתם של האטם נחסם, וחזה אוויר בלחץ התפתח למרות האטם (מדקה ${tensionStart})`
      : `המסתם של האטם נחסם, אך הלחץ טרם התפתח עד דקה ${t} (היה מתפתח בדקה ${tensionStart})`;
    if (reliefCounts) story += `; הרמת האטם בדקה ${firstSealOff} שיחררה את האוויר והמדדים התייצבו`;
    else if (events.some((e) => e.on)) story += '; האטם לא הורם';
  } else if (!blocked && firstSealOn !== undefined && firstSealOn < tTension) {
    story = t >= tTension
      ? `אטם תקין הונח בדקה ${firstSealOn} ומנע התפתחות חזה אוויר בלחץ (שאחרת היה מתפתח בדקה ${tTension})`
      : `אטם תקין הונח בדקה ${firstSealOn}; הלחץ היה אמור להתפתח בדקה ${tTension} וטרם הגענו לשם`;
  } else if (t >= tTension) {
    story = `חזה אוויר בלחץ התפתח בדקה ${tTension}`;
  } else {
    story = `עד דקה ${t} לא התפתח חזה אוויר בלחץ (היה מתפתח בדקה ${tTension})`;
  }

  const vitals = computeVitals({ seed, minutes, actions, sealOverride, clock: clock ?? minutes });
  return `${eventsText}${story}. סוף המעקב: ${describeVitals(vitals)}`;
}
