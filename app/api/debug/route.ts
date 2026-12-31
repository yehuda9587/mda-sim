import { NextRequest, NextResponse } from 'next/server';
import { computeVitals, describeVitals, describeTimeline, parseActions, engineApplies, tensionMinute, valveBlocks } from '@/lib/vitals-engine';
import { deriveUnits, describeUnits } from '@/lib/dispatch';

// כלי אבחון לפיילוט: מחזיר מה המנוע זיהה ומה חישב, בלי לקרוא למודל.
// GET /api/debug?clock=24&seed=424242&seal=blocked&t=[{"text":"...","minute":2},...]
export async function GET(req: NextRequest) {
  const q = req.nextUrl.searchParams;
  const clock = Number(q.get('clock') ?? 0);
  const seed = Number(q.get('seed') ?? 424242);
  const seal = q.get('seal');
  const sealOverride = seal === 'blocked' || seal === 'ok' ? (seal as 'blocked' | 'ok') : undefined;
  let actions: { text: string; minute: number }[] = [];
  try {
    actions = JSON.parse(q.get('t') ?? '[]');
  } catch {
    return NextResponse.json({ error: 'bad turns json' }, { status: 400 });
  }
  const vitals = computeVitals({ seed, minutes: clock, actions, sealOverride });
  return NextResponse.json({
    clock,
    seed,
    sealOverride: sealOverride ?? null,
    valveBlocks: valveBlocks(seed, sealOverride),
    tensionMinute: tensionMinute(seed),
    parsed: parseActions(actions),
    vitals,
    vitalsText: describeVitals(vitals),
    timeline: describeTimeline(seed, clock, actions, sealOverride),
    units: deriveUnits(actions),
    unitsText: describeUnits(deriveUnits(actions), clock),
    engineApplies: engineApplies({ name: 'פגיעה בחזה' }),
  });
}
