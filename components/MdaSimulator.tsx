"use client";
import { useState, useEffect, useRef, useCallback } from 'react';
import PwaInstall from './PwaInstall';

interface ChatMessage {
  role: 'user' | 'assistant' | 'model';
  content: string;
}

interface ScoreEntry {
  date: string;
  score: number;
}

const STORAGE_KEY = 'mda_sim_v5';
const SCORE_RE = /ציון\s+סופי:\s*(\d+)/i;

export default function MdaSimulator() {
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [input, setInput] = useState('');
  const [seconds, setSeconds] = useState(0);
  const [timerRunning, setTimerRunning] = useState(false);
  const [paused, setPaused] = useState(false);
  const [loading, setLoading] = useState(false);
  const [scoreHistory, setScoreHistory] = useState<ScoreEntry[]>([]);
  const [lockedScenario, setLockedScenario] = useState<object | null>(null);
  // שער אבחנה בקוד: אין סיכום לפני שהמשתמש נותן אבחנה
  const [diagnosisPhase, setDiagnosisPhase] = useState<'none' | 'awaiting' | 'given'>('none');
  const [diagnosis, setDiagnosis] = useState<string | null>(null);
  // שעון תרחיש ויחידות שהוזעקו — כדי שזמני הגעה יהיו עקביים ולא יומצאו
  const [clock, setClock] = useState(0);
  const [userMinutes, setUserMinutes] = useState<number[]>([]);
  const [units, setUnits] = useState<{ kind: string; eta: number }[]>([]);
  const [seed, setSeed] = useState(0);
  // הכרזת הגעת יחידה מיוזמת המערכת (בלי שהמשתמש ישאל) ומסירת מטופל לאט"ן
  const [announced, setAnnounced] = useState<string[]>([]);
  const [handedOver, setHandedOver] = useState(false);

  const scrollRef = useRef<HTMLDivElement>(null);
  // מונע שליחה כפולה של אותה הודעה (לחיצה כפולה / Enter כפול)
  const sendingRef = useRef(false);
  const clockRef = useRef(0);
  const minutesRef = useRef<number[]>([]);
  const inputRef = useRef<HTMLInputElement>(null);

  // השיחה פעילה אם יש תרחיש נעול, או שכבר התחלנו (גם אם הכותרת X-Scenario לא הגיעה)
  const isActive = lockedScenario !== null || loading || messages.length > 1;

  // חצי מסך ב-3 סבבים ראשונים (6 הודעות כולל בוט)
  const isInitialPhase = messages.length > 0 && messages.length <= 6;

  useEffect(() => {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (raw) setScoreHistory(JSON.parse(raw));
    } catch {}
  }, []);

  useEffect(() => {
    if (!timerRunning || paused) return;
    const id = setInterval(() => setSeconds(s => s + 1), 1000);
    return () => clearInterval(id);
  }, [timerRunning, paused]);

  // הגעת יחידה מוכרזת מיוזמת המערכת ברגע שעוברת דקת ההגעה — בלי לחכות לשאלה
  useEffect(() => {
    if (loading || !units.length) return;
    const realMinute = Math.floor(seconds / 60);
    const now = Math.max(clock, realMinute);
    const due = units.filter(u => u.eta <= now && !announced.includes(u.kind));
    if (!due.length) return;
    setAnnounced(prev => [...prev, ...due.map(u => u.kind)]);
    setMessages(prev => [
      ...prev,
      ...due.map(u => ({
        role: 'assistant' as const,
        content: `${u.kind} הגיע לזירה (דקה ${u.eta}) וממתין לקבלת המטופל. מסור את המטופל.`,
      })),
    ]);
  }, [seconds, clock, units, announced, loading]);

  useEffect(() => {
    if (scrollRef.current) {
      scrollRef.current.scrollIntoView({ behavior: 'auto' });
    }
  }, [messages]);

  useEffect(() => {
    if (isActive && !paused && !loading) inputRef.current?.focus();
  }, [isActive, paused, loading, messages.length]);

  const fmt = (s: number) =>
    `${String(Math.floor(s / 60)).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`;

  const saveScore = useCallback((score: number) => {
    setScoreHistory(prev => {
      const updated = [{ date: new Date().toLocaleDateString('he-IL'), score }, ...prev].slice(0, 5);
      try { localStorage.setItem(STORAGE_KEY, JSON.stringify(updated)); } catch {}
      return updated;
    });
  }, []);

  const handleStream = useCallback(async (res: Response) => {
    const reader = res.body?.getReader();
    if (!reader) return;
    setMessages(prev => [...prev, { role: 'assistant', content: '' }]);
    let full = '';
    const dec = new TextDecoder();
    // שומר סף: אם הזרמה נתקעת (אין בייטים), סוגרים אותה ולא משאירים את המסך תקוע
    let lastByte = Date.now();
    const watchdog = setInterval(() => {
      if (Date.now() - lastByte > 6000) {
        try { reader.cancel(); } catch {}
      }
    }, 3000);
    try {
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        lastByte = Date.now();
        full += dec.decode(value, { stream: true });
        setMessages(prev => [...prev.slice(0, -1), { role: 'assistant', content: full }]);
      }
    } finally {
      clearInterval(watchdog);
    }
    if (!full.trim()) {
      // תור בלי תשובה גלויה — מציגים שגיאה גלויה במקום מסך שקט
      setMessages(prev => [...prev.slice(0, -1), { role: 'assistant', content: 'לא התקבלה תשובה מהבוחן (תקלה זמנית). שלח את הפעולה שוב.' }]);
    }
    const m = full.match(SCORE_RE);
    if (m) {
      saveScore(parseInt(m[1], 10));
      setLockedScenario(null);
      setTimerRunning(false);
      setPaused(false);
    }
  }, [saveScore]);

  const startScenario = async () => {
    if (loading) return;
    const initMsg: ChatMessage = { role: 'user', content: 'התחל תרחיש' };
    setMessages([initMsg]);
    setSeconds(0);
    setTimerRunning(true);
    setPaused(false);
    setLockedScenario(null);
    setDiagnosisPhase('none');
    setDiagnosis(null);
    setClock(0);
    clockRef.current = 0;
    minutesRef.current = [];
    setUnits([]);
    const newSeed = Math.floor(Math.random() * 1000000);
    setSeed(newSeed);
    setLoading(true);
    try {
      const res = await fetch('/api/chat', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          messages: [initMsg],
          scenario: null,
          pilot: typeof window !== 'undefined' && window.location.search.includes('pilot'),
          seal: typeof window !== 'undefined'
            ? (new URLSearchParams(window.location.search).get('seal') as 'blocked' | 'ok' | null) ?? undefined
            : undefined,
          seed: newSeed,
        }),
      });
      const raw = res.headers.get('X-Scenario');
      if (raw) {
        try {
          setLockedScenario(JSON.parse(decodeURIComponent(raw)));
        } catch {}
      }
      await handleStream(res);
    } catch (err: any) {
      setMessages(prev => [...prev, { role: 'assistant', content: `שגיאה: ${err.message}` }]);
      setTimerRunning(false);
    } finally {
      setLoading(false);
      sendingRef.current = false;
    }
  };

  const sendMessage = async (text: string) => {
    if (sendingRef.current) return;
    if (!text.trim() || paused || loading || !isActive) return;
    sendingRef.current = true;
    const trimmed = text.trim();
    const lastAssistant = [...messages].reverse().find(m => m.role === 'assistant')?.content ?? '';
    const askedToFinish = /האם\s*סיימת/.test(lastAssistant);
    // אם הבוחן כבר שאל "האם סיימת" והתשובה אינה סיום — לא נותנים לו לחזור על השאלה
    const repeatGuard = askedToFinish && !/^(כן|כן\.|סיימתי|סיימת|לא|לא\.)$/.test(trimmed) ? 'no-repeat-finish' : '';
    // סיום מפורש מזוהה תמיד, גם אם הבוחן לא שאל "האם סיימת" לפניו.
    // "כן" נחשב סיום רק אם הבוחן שאל.
    const explicitFinish = /סיימתי|סיימת|^סיים$/.test(trimmed);
    const endConfirm = explicitFinish || (askedToFinish && /^(כן|כן\.)$/.test(trimmed));
    // מסירת המטופל לאט"ן — אחריה הבוחן מאשר, והמערכת מבקשת אבחנה
    const arrivalAnnounced = messages.some(m => m.role === 'assistant' && /הגיע לזירה/.test(m.content));
    const handoverNow =
      /(מעביר|מסרתי|מוסר|העברתי|מסירה)[^.!?\n]{0,25}(אט"ן|אטן|צוות|מטופל)/.test(trimmed) ||
      (arrivalAnnounced && /^(מוסר|מעביר|מסרתי|מעבירה|מסירה|מוסרת)[.!]?$/.test(trimmed));
    // אבחנה שהמשתמש מסר מיוזמתו — לא נשאל שוב
    const volunteeredDiagnosis = diagnosisPhase === 'none' && /אבחנה/.test(trimmed) ? trimmed : null;

    const userMsg: ChatMessage = { role: 'user', content: trimmed };
    const updated = [...messages, userMsg];

    if (volunteeredDiagnosis) {
      setDiagnosis(volunteeredDiagnosis);
      setDiagnosisPhase('given');
    }
    if (handoverNow) setHandedOver(true);

    // שער 1: ענה "כן" לשאלת הסיום ועדיין לא נתן אבחנה — שואלים אותו, בלי לקרוא למודל
    if (diagnosisPhase === 'none' && endConfirm) {
      setMessages([
        ...updated,
        { role: 'assistant', content: 'לפני הסיכום: מה האבחנה שלך? כתוב אותה במילים שלך.' },
      ]);
      setInput('');
      setDiagnosisPhase('awaiting');
      sendingRef.current = false;
      return;
    }

    setMessages(updated);
    setInput('');

    // שעון התרחיש מתקדם בשתי דקות לכל פעולה, וכל הזעקה נרשמת עם זמן הגעה קבוע
    // השעון מתקדם לפי הזמן האמיתי שעל המסך, ובכל מקרה לא יותר מ-2 דקות לתור
    // כל תור מקדם לפחות 2 דקות תרחיש; זמן אמת מוסיף עד 3 דקות נוספות לתור
    const realMinutes = Math.floor(seconds / 60);
    const baseClock = Math.max(clockRef.current, clock);
    const nextClock = Math.min(Math.max(baseClock + 2, realMinutes), baseClock + 5);
    clockRef.current = nextClock;
    setClock(nextClock);
    // דקת התרחיש של כל הודעת משתמש — המנוע צריך זמן לכל פעולה, לא מרווח קבוע
    minutesRef.current = [...minutesRef.current, nextClock];
    const nextMinutes = minutesRef.current;
    setUserMinutes(nextMinutes);
    const asksToDispatch = /(מבקש|מזעיק|מזמין|קורא|צריך|תזעיק|תקרא|להזעיק|הוזעק|תקפיץ|תזמין|תנייד|קרא ל)/.test(trimmed) && !/(לא|אין|בלי)\s+(\S+\s+){0,2}(מבקש|מזעיק|צריך)/.test(trimmed);
    let nextUnits = units;
    if (asksToDispatch) {
      const etaFor = (kind: string) => nextClock + (kind === 'אט"ן' ? 8 : kind === 'משטרה' ? 5 : 7);
      const found: string[] = [];
      if (/אט"ן|אטן|als/i.test(trimmed)) found.push('אט"ן');
      if (/אמבולנס|ניידת|פינוי/.test(trimmed)) found.push('ניידת');
      if (/משטרה/.test(trimmed)) found.push('משטרה');
      if (/כיבוי|כבאות/.test(trimmed)) found.push('כיבוי');
      const add = found.filter(k => !units.some(u => u.kind === k)).map(k => ({ kind: k, eta: etaFor(k) }));
      if (add.length) {
        nextUnits = [...units, ...add];
        setUnits(nextUnits);
      }
    }

    // שער 2: תור האבחנה (או אבחנה שכבר נמסרה + "סיימתי") — עוברים ישר לסיכום
    const isDiagnosisTurn = diagnosisPhase === 'awaiting' || (diagnosisPhase === 'given' && endConfirm);
    const effectiveDiagnosis = diagnosisPhase === 'given' ? (diagnosis ?? trimmed) : trimmed;
    if (isDiagnosisTurn) {
      setDiagnosis(effectiveDiagnosis);
      setDiagnosisPhase('given');
    }

    setLoading(true);
    try {
      const userActions = updated.filter(m => m.role === 'user').map(m => m.content);
      const allText = userActions.join(' ');
      const stageMap: [string, RegExp][] = [
        ['A - נתיב אוויר', /נתיב|אוויר|מדבר|קולות|חנק|הפרשות/],
        ['B - נשימה', /נשימ|סטורציה|בית חזה|ריאות|קנה|חמצן/],
        ['C - מחזור', /דופק|רדיאל|עור|דימום|לחץ דם|קפילרי/],
        ['D - הכרה', /הכרה|avpu|אישונ|תחושה|תזוזה|גפיים|סוכר/i],
        ['E - הפשטה', /הפשט|בדיקה מלאה|גב|חבלות|פצע יציאה/],
      ];
      const checkedStages = stageMap.filter(([, re]) => re.test(allText)).map(([name]) => name);
      const res = await fetch('/api/chat', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          messages: updated,
          scenario: lockedScenario,
          seal: typeof window !== 'undefined'
            ? (new URLSearchParams(window.location.search).get('seal') as 'blocked' | 'ok' | null) ?? undefined
            : undefined,
          turns: updated
            .filter(m => m.role === 'user')
            .map((m, i) => ({ text: m.content, minute: minutesRef.current[i] ?? nextClock })),
          ...(isDiagnosisTurn
            ? { phase: 'summary', diagnosis: effectiveDiagnosis, userActions, seed, clock: nextClock, turns: updated.filter(m => m.role === 'user').map((m, i) => ({ text: m.content, minute: minutesRef.current[i] ?? nextClock })) }
            : { checkedStages, clock: nextClock, units: nextUnits, seed, ...(repeatGuard ? { nudge: repeatGuard } : {}) }),
        }),
      });
      await handleStream(res);
      // מסירת המטופל הושלמה — עוברים לשאלת האבחנה, ואז לסיכום
      if (handoverNow && diagnosisPhase === 'none') {
        setMessages(prev => [
          ...prev,
          { role: 'assistant', content: 'המסירה לאט\"ן הושלמה. לפני הסיכום: מה האבחנה שלך? כתוב אותה במילים שלך.' },
        ]);
        setDiagnosisPhase('awaiting');
      }
    } catch (err: any) {
      setMessages(prev => [...prev, { role: 'assistant', content: `שגיאה: ${err.message}` }]);
    } finally {
      setLoading(false);
      sendingRef.current = false; // שחרור נעילה בכל סיום
    }
  };

  return (
    <div className={`${isInitialPhase ? 'h-[50dvh]' : 'h-dynamic'} w-full flex flex-col bg-slate-950 overflow-hidden relative transition-all duration-700`}>
      
      <header className="shrink-0 bg-slate-900 border-b border-slate-800 p-4 z-20">
        <div className="flex justify-between items-center w-full max-w-2xl mx-auto">
          <div>
            <h1 className="text-lg font-black text-white">✚ סימולטור מע"ר</h1>
            <p className="text-[11px] text-slate-400 uppercase mt-1 tracking-widest">Active Examiner v5</p>
            <div className="mt-2"><PwaInstall /></div>
          </div>
          <div className="flex items-center gap-2">
            {timerRunning && (
              <button onClick={() => setPaused(!paused)} className="p-2 bg-slate-800 rounded-lg border border-slate-700 text-white">
                {paused ? '▶' : '⏸'}
              </button>
            )}
            <div className={`font-mono font-bold px-3 py-1.5 rounded-lg border text-sm ${
              paused ? 'bg-amber-900/20 border-amber-700 text-amber-500' : 'bg-slate-800 border-slate-700 text-blue-400'
            }`}>
              {fmt(seconds)}
            </div>
          </div>
        </div>
      </header>

      <main className="flex-1 overflow-y-auto p-4 space-y-4 no-scrollbar bg-slate-950">
        <div className="max-w-2xl mx-auto w-full flex flex-col space-y-4">
          {messages.map((m, i) => (
            <div key={i} className={`flex ${m.role === 'user' ? 'justify-start' : 'justify-end'}`}>
              <div className={`max-w-[92%] px-4 py-3 rounded-2xl text-[15px] leading-7 shadow-md whitespace-pre-wrap ${
                m.role === 'user'
                  ? 'bg-blue-600 text-white rounded-tl-none font-medium'
                  : 'bg-slate-800 border border-slate-700 text-slate-100 rounded-tr-none'
              }`}>
                {m.content}
              </div>
            </div>
          ))}
          {loading && (
            <div className="flex justify-end">
              <div className="bg-slate-800 border border-slate-700 text-slate-400 rounded-2xl rounded-tr-none px-4 py-3 text-sm animate-pulse">
                בודק...
              </div>
            </div>
          )}
          <div ref={scrollRef} className="h-4" />
        </div>
      </main>

      <footer className="shrink-0 p-4 bg-slate-900 border-t border-slate-800 pb-safe z-20">
        <div className="max-w-2xl mx-auto w-full">
          {!isActive ? (
            <button
              onClick={startScenario}
              disabled={loading}
              className="w-full bg-blue-600 hover:bg-blue-500 text-white py-4 rounded-xl font-black text-xl transition-all shadow-xl active:scale-95"
            >
              {loading ? 'טוען...' : 'התחל תרחיש חדש 🚑'}
            </button>
          ) : (
            <div className="flex gap-2">
              <input
                ref={inputRef}
                value={input}
                placeholder="כתוב את הפעולה שלך…"
                aria-label="הפעולה שלך"
                disabled={paused || loading}
                onChange={e => setInput(e.target.value)}
                onKeyDown={e => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); sendMessage(input); } }}
                className="flex-1 bg-slate-800 border border-slate-700 rounded-xl px-4 py-3.5 focus:outline-none focus:ring-2 focus:ring-blue-500 text-base text-white transition-all font-medium"
              />
              <button
                onClick={() => sendMessage(input)}
                disabled={paused || loading || !input.trim()}
                className="bg-blue-600 hover:bg-blue-500 text-white px-6 rounded-xl font-bold transition-all active:scale-95"
              >
                שלח
              </button>
            </div>
          )}
        </div>
      </footer>
    </div>
  );
}
