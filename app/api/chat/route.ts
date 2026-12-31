import { NextRequest, NextResponse } from 'next/server';
import { GoogleGenerativeAI, Content } from '@google/generative-ai';
import { buildSystemPrompt, getRandomScenario, Message } from '@/lib/system-prompt';
import medicalData from '@/lib/medical_data.json';
import { deriveUnits, describeUnits, dispatchWithoutUnit } from '@/lib/dispatch';
import { appliesSeal, isActionQuestion, isPermissionQuestion } from '@/lib/action-parser';
import { computeVitals, describeVitals, describeTimeline, engineApplies, seedFromString } from '@/lib/vitals-engine';

const genAI = new GoogleGenerativeAI(process.env.GEMINI_API_KEY || '');

const INJECTED_PREFIX = "דגשים לסימולציה: נהל לפי SABCDE, בצע בדיקות, תן טיפול. לסיום כתוב 'סיימתי'.\n\n";

// מודל השיחה: flash-lite (זול, מהיר). מודל הסיכום: 3.8-flash (איכות הניקוד והזכיות).
const CONV_MODEL = {
  name: 'gemini-3.5-flash-lite',
  generationConfig: { temperature: 0, topP: 0.1, maxOutputTokens: 900 },
} as const;

// הסיכום: ניסיון ראשון 3.8-flash עם חשיבה מועטה, אחר כך בלי חשיבה, ואם המודל לא זמין — נפילה ל-flash-lite.
const SUMMARY_MODELS = [
  {
    name: 'gemini-3.8-flash',
    generationConfig: { temperature: 0, topP: 0.1, maxOutputTokens: 1400, thinkingConfig: { thinkingLevel: 'low' } },
  },
  {
    name: 'gemini-3.8-flash',
    generationConfig: { temperature: 0, topP: 0.1, maxOutputTokens: 1400 },
  },
  {
    name: 'gemini-3.5-flash-lite',
    generationConfig: { temperature: 0, topP: 0.1, maxOutputTokens: 1400 },
  },
] as const;

const LEAK_RES: RegExp[] = [
  /THOUGHT:[^\n]*/gi,
  /Reasoning:[^\n]*/gi,
  /<thought>[\s\S]*?<\/thought>/gi,
  /```json[\s\S]*?```/g,
];

// ערבוב אותיות ערביות בתוך מילים עבריות (למשל "הצוوארי") — מחזירים לאות עברית
const ARABIC_IN_HEBREW: [RegExp, string][] = [
  [/و/g, 'ו'],
  [/ي/g, 'י'],
  [/ا/g, 'א'],
  [/ب/g, 'ב'],
  [/ت/g, 'ת'],
];

const TYPO_FIX: [RegExp, string][] = [
  [/חובברה/g, 'חוברה'],
  [/חובבר/g, 'חובר'],
  [/המטופל קובע ללוח/g, 'המטופל קובע ללוח'],
];

function sanitize(text: string): string {
  const cleaned = LEAK_RES.reduce((t, re) => t.replace(re, ''), text).trim();
  const hebrewFixed = ARABIC_IN_HEBREW.reduce((t, [re, to]) => t.replace(re, to), cleaned);
  return TYPO_FIX.reduce((t, [re, to]) => t.replace(re, to), hebrewFixed);
}

// שער קוד: אסור שהבוחן יפיק סיכום או ישאל "האם סיימת" באמצע התרחיש
const SUMMARY_LEAK = /^#{0,4}\s*(מה בוצע נכון|מה חסר|מהלך הטיפול המושלם|אבחנה שנתן|אבחנה שנתנה|ציון סופי)/;
const ACTION_TURN = /(מעלה|מפנה|מתחיל לפנות|פינוי|מניח|מחבר|מבצע|קובע|מפשיט|מעביר|מוסר|מסרתי|פותח|נותן|מוריד|מרים|מזעיק|מבקש)/;
// האזנה לקולות נשימה אינה בסמכות החובש — מסירים אותה מכל תשובה, כולל הסיכום
const AUSCULTATION = /קולות נשימה|האזנה|מאזין|האזין|סטטוסקופ/;

function extractCaseDescription(raw: string): string {
  const lines = raw.split('\n').filter(l => {
    const t = l.trim();
    return t && !/^[\*\-•]\s/.test(t) && !/^[a-zA-Z]/.test(t) && !/^\(/.test(t);
  });
  return lines.length === 0 ? raw.trim() : lines.slice(-3).join('\n').trim();
}

/** תור שהבוחן לא הניב לו טקסט — עונים לפי סוג הפעולה ולא בהודעת תקלה */
function emptyTurnLine(text: string): string {
  if (/(מוסר|מסרתי|מעביר|העברתי|מסירה)[^.!?\n]{0,25}(אט"ן|אטן|צוות|מטופל)/.test(text)) return 'המסירה נרשמה.';
  if (/(מעלה לאמבולנס|מעלה את המטופל|מתחיל לפנות|מפנה|פינוי)/.test(text)) return 'הפינוי נרשם.';
  if (/(מניח|הנחתי|פותח|מחבר|נותן|מרים|מסיר)[^.!?\n]{0,25}(אשרמן|חמצן|עירוי|נוזלים|קו\s*וריד)/.test(text)) return 'הפעולה נרשמה.';
  return 'לא התקבלה תשובה מהבוחן לתור הזה. נסח שוב את הפעולה.';
}

/** תשובה דטרמיניסטית בזרם — לשערים שהבוחן לא אמור לעקוף */
function textResponse(text: string, scenario: object): Response {
  return new Response(text + '\n', {
    headers: {
      'Content-Type': 'text/plain; charset=utf-8',
      'X-Scenario': encodeURIComponent(JSON.stringify(scenario)),
    },
  });
}

function stripInjected(text: string): string {
  return text.replace(/^דגשים לסימולציה:[^\n]*\n\n/, '').trim();
}

function buildGeminiHistory(messages: Message[]): Content[] {
  const raw: Content[] = messages
    .slice(0, -1)
    .slice(-10) // חוסכים טוקנים: רק 10 ההודעות האחרונות
    .map(m => {
      const isModel = m.role === 'assistant' || m.role === 'model';
      const text = isModel ? stripInjected(m.content) : m.content;
      return { role: (isModel ? 'model' : 'user') as 'user' | 'model', parts: [{ text: text.trim() }] };
    })
    .filter(m => m.parts[0].text.length > 0);

  while (raw.length > 0 && raw[0].role !== 'user') raw.shift();
  return raw;
}

export async function POST(req: NextRequest) {
  try {
    const body = await req.json() as { messages: Message[]; scenario?: object | null; phase?: string; diagnosis?: string; userActions?: string[]; checkedStages?: string[]; nudge?: string; clock?: number; units?: { kind: string; eta: number }[]; seed?: number; pilot?: boolean; turns?: { text: string; minute: number }[]; seal?: 'blocked' | 'ok' };
    const { messages, phase, diagnosis, userActions } = body;
    const checkedStages = Array.isArray(body.checkedStages) ? body.checkedStages : [];
    const nudge = typeof body.nudge === 'string' ? body.nudge : '';
    const clock = typeof body.clock === 'number' ? body.clock : 0;
    // כפיית מצב המסתם לצורכי בדיקה: ?seal=blocked / ?seal=ok
    const sealOverride: 'blocked' | 'ok' | undefined = body.seal === 'blocked' || body.seal === 'ok' ? body.seal : undefined;
    const seed = typeof body.seed === 'number' ? body.seed : seedFromString(String((body.scenario as any)?.name ?? 'default'));
    const userTexts = messages.filter((m) => m.role === 'user').map((m) => m.content);
    // שער איתור פצע: הנחת אשרמן בלי שהמתרגל הפשיט/בדק את החזה ובלי פצע גלוי בפתיחה.
    const SEAL_APPLY = /(אשרמן|אטם|אוטם|חבישה אוטמת)/;
    // כולל הווה, נקבה, רבים ושם פועל — "מפשיט את כל הגוף" היא הפשטה בדיוק כמו "הפשטתי"
    const EXPOSURE_EVIDENCE = /(הפשט|מפשיט|מפשיטה|מפשיטים|להפשיט|חשפתי|חושף|חזה חשוף|מאתר|איתרתי|מצאתי|מוצא|רואה פצע|בודק את בית החזה|בודק את החזה|בודק חזה|בודק את כל הגוף|בודק גם את הגב|בדיקה מלאה|כל הגוף|גם הגב)/;
    const OPENING_WOUND = /(פצע (מדמם|חודר|יונק|פתוח)|דימום בבית החזה|פצע בבית החזה|פצע ירי|פצע דקירה)/;
    const lastUserMsg = messages[messages.length - 1]?.content ?? '';
    // מדידה חוזרת: אותו מדד נשאל יותר מפעם אחת — אז מחזירים ערך ולא "אין קריאה אמינה"
    const MEASURES: RegExp[] = [
      /(סטורציה|סטורצייה|spO2|חמצון|%\s*O2)/i,
      /(לחץ דם|ל["״']ד|סיסטולי|דיאסטולי)/,
      /(דופק|רדיאלי|פריפרי)/,
      /(נשימות|קצב נשימ|קצב הנשימ)/,
    ];
    const askedMeasure = MEASURES.find((re) => re.test(lastUserMsg));
    const repeatMeasure = !!askedMeasure && userTexts.filter((t) => askedMeasure.test(t)).length > 1;
    const priorUserText = userTexts.slice(0, -1).join(' ');
    const openingMsg = messages[0]?.role === 'assistant' ? messages[0].content : '';
    // השער חל על הנחת אשרמן בפועל בלבד — "אשרמן?" או "לא מניח אשרמן" אינם הנחה
    const woundGate = messages.length > 1 && appliesSeal(lastUserMsg) && !EXPOSURE_EVIDENCE.test(priorUserText) && !EXPOSURE_EVIDENCE.test(lastUserMsg) && !OPENING_WOUND.test(openingMsg);
    // זמני הפעולות מהלקוח (טקסט + דקת תרחיש). אם אין — נפילה לאחור למרווח 2 דקות.
    const turns: { text: string; minute: number }[] | undefined = Array.isArray(body.turns)
      ? (body.turns as any[])
          .filter((t) => t && typeof t.text === 'string')
          .map((t, i) => ({ text: String(t.text), minute: typeof t.minute === 'number' ? t.minute : i * 2 }))
      : undefined;
    const actionsRaw: string[] | { text: string; minute: number }[] = turns && turns.length ? turns : userTexts;
    const actions: string[] | { text: string; minute: number }[] = woundGate ? (actionsRaw as any[]).filter((a) => !SEAL_APPLY.test(typeof a === 'string' ? a : String(a?.text ?? ''))) : actionsRaw;
    // היחידות שהלקוח עוקב אחריהן (ומכריז על הגעתן) גוברות; אחרת נגזרות מהפעולות עם שעון התרחיש
    const clientUnits = Array.isArray(body.units)
      ? (body.units as any[])
          .filter((u) => u && typeof u.kind === 'string' && typeof u.eta === 'number')
          .map((u) => ({ kind: String(u.kind), eta: Number(u.eta) }))
      : [];
    const units = clientUnits.length ? clientUnits : deriveUnits(actions, clock);
    if (!messages?.length) return NextResponse.json({ error: 'No messages' }, { status: 400 });

    const isFirstMessage = messages.length === 1;
    const scenario = body.pilot
      ? ((): object => {
          const data = medicalData as any;
          const pool = [...(data.scenarios || []), ...(data.trauma_mechanisms || [])];
          // לפי תג engine ולא לפי שם — שינוי שם לא מכבה את המנוע
          return pool.find((s: any) => engineApplies(s)) ?? getRandomScenario();
        })()
      : body.scenario ?? getRandomScenario();
    const systemPrompt = buildSystemPrompt(scenario);
    const history = buildGeminiHistory(messages);

    // שער הזעקה בלי שם יחידה: "מזעיק." אינו הזעקה — שואלים איזו יחידה במקום להשיב "הבנתי"
    if (!isFirstMessage && phase !== 'summary' && dispatchWithoutUnit(lastUserMsg)) {
      return textResponse('איזו יחידה להזעיק? כתוב ניידת / אט"ן / משטרה / כיבוי.', scenario);
    }
    // שער שאלת פרוטוקול: הבוחן מנהל תרחיש, לא מלמד פרוטוקול באמצע
    const PROTOCOL_Q = /(מותר|בסמכות|אסור לי|רשאי|הפרוטוקול|לפי האוגדן|לפי הספר|לפי הנהלים)/;
    if (!isFirstMessage && phase !== 'summary' && lastUserMsg.includes('?') && (PROTOCOL_Q.test(lastUserMsg) || isPermissionQuestion(lastUserMsg))) {
      return textResponse('שאלות פרוטוקול והרשאה נבדקות בסיכום. בינתיים — מה הפעולה הבאה בשטח?', scenario);
    }
    // שער שאלת פעולה: "אשרמן?" או "עירוי?" אינם ביצוע — הבוחן לא מאשר פעולה שלא נעשתה
    if (!isFirstMessage && phase !== 'summary' && isActionQuestion(lastUserMsg)) {
      return textResponse('מה בדיוק אתה עושה? נסח את הפעולה בשפה שלך.', scenario);
    }

   const summaryPrompt = `המשתמש סיים את התרחיש.
האבחנה שהוא נתן: ${diagnosis && diagnosis.trim() ? diagnosis.trim() : '(לא ניתנה)'}
הפק עכשיו את הסיכום הסופי בפורמט שקבעתי.
${engineApplies(scenario) ? `יומן האירועים והמדדים (נתון מחייב, מיוצר בקוד): ${describeTimeline(seed, clock, actions, sealOverride, clock)}.
מדדים וממצאים שהבוחן עצמו מסר במהלך התרחיש (הם ביומן שלמעלה) נחשבים כנבדקו: אל תוריד נקודות על כך שלא בוצעה בדיקה שהבוחן דיווח את תוצאותיה (נשימות, דופק, לחץ דם, סטורציה, הכרה), ואל תזכה את המתרגל עליהם — הם ניטרליים.
רשימת היחידות שתועדו בתרחיש: ${units.length ? units.map((u) => `${u.kind} (הגעה בדקה ${u.eta})`).join(', ') : 'אין'}. אין לזכות על חבירה, מסירה או דיווח ליחידה שאינה ברשימה, ואין לייחס למתרגל אי-ביצוע של פעולה לפני הדקה שבה היא מופיעה ביומן.
בשורה נפרדת בסוף: האם ההידרדרות נבעה מהפציעה או מפעולה שלא בוצעה, ואיזו פעולה הייתה משנה את המסלול. אסור לרמוז סיבתיות שאינה בציר, ואסור לייחס את ההידרדרות לעיכוב בביצוע פעולה – עיכוב כזה נכתב ב"מה חסר" בלבד. אם המדדים ביומן התייצבו או השתפרו — כתוב במפורש שלא הייתה הידרדרות או שהיא נעצרה, ואל תתאר הידרדרות שאינה ביומן.` : ''}

רשימת הפעולות שהמשתמש ביצע – הטקסט שלו בלבד, כלשונו:
${(userActions && userActions.length ? userActions : ['(אין)']).map((a, i) => `${i + 1}. ${a}`).join('\n')}

חובה: זכה ב"מה בוצע נכון" רק על פעולות שמופיעות ברשימה הזאת או בהודעות שלו בשיחה. אסור לזכות על בדיקה, מדד, פעולה או פנייה שלא כתב – גם אם היא נכונה קלינית. מה שלא מופיע שם לא בוצע.
אם הבוחן עצמו ניסח דיווח או תדרוך לאט"ן, זה לא נחשב פעולה של המשתמש: אל תזכה על "דיווח מסודר", "מסירת דיווח" או "תדרוך" אלא אם המשתמש כתב את תוכן הדיווח. מסירת המטופל היא פעולה, לא דיווח מקדים.`;

   const unitsNote = describeUnits(units, clock);
   const vitalsBlock = engineApplies(scenario)
      ? (() => {
          const v = computeVitals({ seed, minutes: clock, actions, sealOverride, clock });
          return `══ מדדי המטופל עכשיו (נתון מחייב, אל תמציא אחר) ══\n${describeVitals(v, { repeat: repeatMeasure })}\n${v.spo2 < 92 || v.sys < 90 ? 'המגמה: הידרדרות מתמשכת מהפציעה.' : 'המגמה: יציב ביחס לפציעה.'} מסור רק את המדד שהתבקש, בדיוק במספרים שכאן. מדד שנשאל ולא נמדד בתור הזה — חזור על הערך האחרון עם הדקה שלו.\n\n`;
        })()
      : '';
   const woundNote = woundGate ? 'המתרגל מניח אשרמן אבל לא איתר פצע בבית החזה (לא הפשיט ולא בדק את החזה). אמור רק: "לא זוהה פצע בבית החזה." אל תדריך אותו מה לעשות, אל תזכה בפעולה ואל תתאר הנחה של אטם.\n\n' : '';
   const stagesNote = checkedStages.length
      ? `סטטוס בדיקות לפי הודעות המשתמש: ${checkedStages.join(', ')}. שלב שלא מופיע שם – טרם נבדק, ואסור לדווח עליו ממצא.\n\n`
      : '';
   const geminiPrompt = phase === 'summary'
      ? summaryPrompt
      : isFirstMessage
      ? 'תאר רק מה שרואים מרחוק: גיל, מין, תנוחה ומיקום. אל תציין הכרה או נשימה. סיים ב"כיצד תפעל?".'
      : (nudge === 'no-repeat-finish'
          ? 'המשתמש אמר שלא סיים. אסור לחזור על "האם סיימת את הטיפול?". ענה למה ששאל או תן את המשך המצב.\n\n'
          : '') + unitsNote + vitalsBlock + stagesNote + woundNote + messages[messages.length - 1].content;

    if (process.env.DEBUG_PROMPT) console.log('PROMPT>>>', JSON.stringify({ phase, clock, prompt: geminiPrompt.slice(0, 1200) }));

    let streamResult: any = null;
    const candidates = phase === 'summary' ? SUMMARY_MODELS : [CONV_MODEL];
    for (const { name, generationConfig } of candidates) {
      try {
        const model = genAI.getGenerativeModel({
          model: name,
          systemInstruction: systemPrompt,
          generationConfig: generationConfig as any,
        });
        const chat = model.startChat({ history });
        streamResult = await chat.sendMessageStream(geminiPrompt);
        break;
      } catch (e) { continue; }
    }

    if (!streamResult) throw new Error('Models unavailable');

    const encoder = new TextEncoder();
    const lastUserText = messages[messages.length - 1]?.content ?? '';
    const actionTurn = ACTION_TURN.test(lastUserText) || /\?/.test(lastUserText);
    let cutSummary = false;
    const guard = (text: string): string => {
      // מסירים משפטים שמזכירים האזנה, לא את כל השורה — כדי לא לרוקן את התשובה
      text = text
        .split('\n')
        .map((line) =>
          AUSCULTATION.test(line)
            ? line
                .split(/(?<=[.!?])\s+/)
                .filter((sent) => !AUSCULTATION.test(sent))
                .join(' ')
                .trim()
            : line
        )
        .filter((line) => line.trim().length > 0 || line === '')
        .join('\n');
      if (phase === 'summary') return text;
      return text
        .split('\n')
        .map((line) => {
          if (cutSummary) return '';
          if (SUMMARY_LEAK.test(line.trim())) {
            cutSummary = true;
            return '';
          }
          // שאלת הסיום שייכת לזרימת הסיום של הלקוח, לא לבוחן — היא נחתכת מכל תור רגיל
          if (/האם\s*סיימת/.test(line)) return '';
          return line;
        })
        .join('\n');
    };
    let sentAny = false;
    const stream = new ReadableStream({
      async start(controller) {
        try {
          if (isFirstMessage) {
            // בהודעה ראשונה צוברים הכל כדי להזריק את ה-Prefix בצורה נקייה
            let fullText = '';
            for await (const chunk of streamResult.stream) {
              const text = chunk.text();
              if (text) fullText += text;
            }
            const rawClean = sanitize(fullText);
            const extracted = extractCaseDescription(rawClean);
            const clean = extracted.trim() ? extracted : rawClean.trim() || 'פצוע שוכב בשטח. כיצד תפעל?';
            controller.enqueue(encoder.encode(INJECTED_PREFIX + clean));
          } else {
            // בשיחה שוטפת משתמשים בבאפר כדי למנוע קטיעה של Regex באמצע מילה
            let lineBuffer = '';
            const streamStart = Date.now();
            for await (const chunk of streamResult.stream) {
              // תקרה קשיחה: לא מחזיקים חיבור פתוח יותר מ-25 שניות
              if (Date.now() - streamStart > 25000) break;
              const text = chunk.text();
              if (!text) continue;

              lineBuffer += text;

              if (lineBuffer.includes('\n')) {
                const lines = lineBuffer.split('\n');
                lineBuffer = lines.pop() ?? ''; // שומרים את השורה הלא גמורה
                const processed = guard(sanitize(lines.join('\n')));
                if (processed.trim()) {
                  controller.enqueue(encoder.encode(processed + '\n'));
                  sentAny = true;
                }
              }
            }
            // שליחת שאריות בסיום
            if (lineBuffer) {
              const final = guard(sanitize(lineBuffer));
              if (final.trim()) {
                controller.enqueue(encoder.encode(final));
                sentAny = true;
              }
            }
            if (!sentAny) {
              // אין תשובה גלויה — לעולם לא משאירים תור שקט, ועונים לפי סוג הפעולה
              controller.enqueue(encoder.encode(emptyTurnLine(lastUserText)));
            }
          }
          controller.close();
        } catch (e: any) {
          console.error("Stream error:", e);
          // במקום לקרוס, שולחים הודעה למשתמש בתוך הסטרים
          controller.enqueue(encoder.encode(`\n\n[שגיאת הזרמה: ${e.message}]`));
          controller.close();
        }
      },
    });

    return new Response(stream, {
      headers: {
        'Content-Type': 'text/plain; charset=utf-8',
        'X-Scenario': encodeURIComponent(JSON.stringify(scenario))
      }
    });
  } catch (err: any) {
    console.error("Fatal API Error:", err);
    return NextResponse.json({ error: err.message }, { status: 500 });
  }
}
