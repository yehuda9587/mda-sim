"use client";
import { useEffect, useState } from 'react';

type BIPEvent = Event & { prompt: () => Promise<void>; userChoice: Promise<{ outcome: string }> };

export default function PwaInstall() {
  const [deferred, setDeferred] = useState<BIPEvent | null>(null);
  const [installed, setInstalled] = useState(false);
  const [iosHint, setIosHint] = useState(false);

  useEffect(() => {
    // רישום ה-service worker — מאפשר התקנה ועבודה בלי רשת
    if ('serviceWorker' in navigator) {
      navigator.serviceWorker.register('/sw.js').catch(() => {});
    }

    const standalone =
      window.matchMedia('(display-mode: standalone)').matches ||
      (window.navigator as any).standalone === true;
    setInstalled(standalone);

    const onPrompt = (e: Event) => {
      e.preventDefault();
      setDeferred(e as BIPEvent);
    };
    const onInstalled = () => {
      setInstalled(true);
      setDeferred(null);
    };
    window.addEventListener('beforeinstallprompt', onPrompt);
    window.addEventListener('appinstalled', onInstalled);

    // אייפון: אין beforeinstallprompt, מציגים הסבר
    const ua = window.navigator.userAgent;
    const isIOS = /iPad|iPhone|iPod/.test(ua) || (ua.includes('Macintosh') && 'ontouchend' in document);
    if (isIOS && !standalone) setIosHint(true);

    return () => {
      window.removeEventListener('beforeinstallprompt', onPrompt);
      window.removeEventListener('appinstalled', onInstalled);
    };
  }, []);

  const install = async () => {
    if (!deferred) return;
    await deferred.prompt();
    try { await deferred.userChoice; } catch {}
    setDeferred(null);
  };

  if (installed) return null;

  if (deferred) {
    return (
      <button
        onClick={install}
        className="flex items-center gap-1.5 bg-blue-600/15 hover:bg-blue-600/25 border border-blue-600/40 text-blue-300 rounded-lg px-2.5 py-1.5 text-[12px] font-bold transition-colors"
        aria-label="התקנת האפליקציה על המסך"
      >
        <span aria-hidden>⤓</span> התקן כאפליקציה
      </button>
    );
  }

  if (iosHint) {
    return (
      <div className="text-[11px] text-slate-400 leading-tight text-left max-w-[130px]">
        להתקנה: שיתוף <span aria-hidden>⇧</span> ואז "הוסף למסך הבית"
      </div>
    );
  }

  return null;
}
