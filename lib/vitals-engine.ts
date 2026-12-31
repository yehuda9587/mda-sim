// מנוע מדדים דטרמיניסטי לפיילוט: פצע חודר בחזה.
// הפציעה מכתיבה את קצב ההידרדרות; פעולה נכונה משנה את הקצב, לא את הכיוון.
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
  actions: string[]; // מילות מפתח שהמשתמש ביצע
}

const BASE = { rr: 26, hr: 118, sys: 96, dia: 60, spo2: 89 };

// קצב התדרדרות בדקה, לפני פעולות
const RATE = { rr: 1.0, hr: 2, sys: 1.2, spo2: 0.8 };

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

const has = (actions: string[], re: RegExp) => actions.some((a) => re.test(a));

export function computeVitals({ seed, minutes, actions }: EngineInput): Vitals {
  const f = progressionFactor(seed);
  const t = Math.max(0, minutes);

  const asherman = has(actions, /אשרמן|שסתום|אוטם את הפצע|אוטם/i);
  const oxygen = has(actions, /חמצן/);
  const fluids = has(actions, /נוזלים|עירוי|וריד/);
  const legRaise = has(actions, /מרים רגל|הרמת רגל|רגליים/);

  // סטורציה: חמצן מתקן מהר (בתוך דקה-שתיים), האשרמן מונע הידרדרות חוזרת
  let spo2: number;
  if (asherman) {
    spo2 = BASE.spo2 + Math.min(6, t * 0.5);
  } else {
    spo2 = BASE.spo2 - RATE.spo2 * f * t;
  }
  if (oxygen) spo2 = Math.max(spo2, 93); // תיקון מהיר עם מסכת חמצן
  spo2 = Math.min(97, Math.max(70, spo2));

  // דופק ונשימות מואטים כשהטיפול נכון — אחרת הם ממשיכים לטפס
  const hrRate = RATE.hr * (asherman ? 0.5 : 1) * (oxygen ? 0.8 : 1);
  const rrRate = RATE.rr * (asherman ? 0.5 : 1);
  const hr = Math.min(150, BASE.hr + hrRate * f * t);
  let sys = Math.max(60, BASE.sys - RATE.sys * f * t);
  if (asherman) sys = Math.min(BASE.sys, sys + RATE.sys * f * t * 0.5); // איטום הפצע החודר משפר החזר ורידי ומחזיר חלק מהלחץ
  if (fluids) sys = Math.min(110, sys + 6);
  if (legRaise) sys = Math.min(110, sys + 4);
  const dia = Math.max(35, Math.min(70, Math.round(sys * 0.62)));
  const rr = Math.min(40, BASE.rr + rrRate * f * t);

  const consciousness =
    sys < 75 ? 'מגיב לכאב (P)' : sys < 90 ? 'מגיב לקול (V)' : 'ערני (A)';

  return {
    minute: Math.round(t),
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

/** האם התרחיש בכלל מנוהל על ידי המנוע */
export function engineApplies(scenario: any): boolean {
  const name = String(scenario?.name ?? '');
  return /פגיעה בחזה|חודר/.test(name);
}
