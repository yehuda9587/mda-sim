import test from 'node:test';
import assert from 'node:assert/strict';
import {
  allowedVitalNumbers,
  computeVitals,
  describeEngineState,
  describeTimeline,
  parseActions,
  tensionMinute,
  valveBlocks,
} from '../lib/vitals-engine';

const t = (text: string, minute: number) => ({ text, minute });
const SEED = 4242;

test('parseActions: קו וריד נרשם כגישה, נוזלים רק כשנאמרו נוזלים', () => {
  const iv = parseActions([t('פותח קו וריד', 2)], 2);
  assert.equal(iv.ivAccess, 2);
  assert.equal(iv.fluids, undefined);

  const fluids = parseActions([t('פותח קו וריד ומזרים נוזלים', 2)], 2);
  assert.equal(fluids.ivAccess, 2);
  assert.equal(fluids.fluids, 2);
});

test('parseActions: תכנון פינוי אינו פינוי', () => {
  assert.equal(parseActions([t('מתכנן פינוי לבית החולים', 3)], 3).evac, undefined);
  assert.equal(parseActions([t('מפנה את המטופל לבית החולים', 3)], 3).evac, 3);
});

test('מדדים: קו וריד לבדו אינו משפר לחץ דם, נוזלים כן', () => {
  const actionsIvOnly = [t('מפשיט את כל הגוף', 1), t('פותח קו וריד', 2)];
  const actionsFluids = [t('מפשיט את כל הגוף', 1), t('פותח קו וריד ומזרים נוזלים', 2)];
  const a = computeVitals({ seed: SEED, minutes: 25, actions: actionsIvOnly, sealOverride: 'ok', clock: 25 });
  const b = computeVitals({ seed: SEED, minutes: 25, actions: actionsFluids, sealOverride: 'ok', clock: 25 });
  assert.ok(b.sys >= a.sys, `נוזלים לא אמורים להנמיך לחץ (${b.sys} מול ${a.sys})`);
  assert.equal(a.spo2, b.spo2);
});

test('מדדים: הרמה והנחה מחדש של האשרמן משאירות את הפצע אטום', () => {
  const events = parseActions([t('מרים ומניח מחדש את האשרמן', 3)], 6).sealEvents;
  assert.deepEqual(events, [
    { minute: 3, on: false },
    { minute: 3, on: true },
  ]);
  const v = computeVitals({
    seed: SEED,
    minutes: 8,
    actions: [t('מניח אשרמן', 1), t('מרים ומניח מחדש את האשרמן', 3)],
    sealOverride: 'ok',
    clock: 8,
  });
  // האטם חזר למקום — הפצע לא נשאר פתוח
  assert.ok(v.spo2 >= 80);
});

test('describeTimeline: יומן מציין קו וריד בנפרד מנוזלים', () => {
  const line = describeTimeline(SEED, 6, [t('פותח קו וריד', 2)], 'ok', 6);
  assert.match(line, /קו וריד \(גישה בלבד\) בדקה 2/);
  assert.doesNotMatch(line, /נוזלים/);
  const withFluids = describeTimeline(SEED, 6, [t('נותן עירוי נוזלים', 2)], 'ok', 6);
  assert.match(withFluids, /נוזלים בדקה 2/);
});

test('describeTimeline: פינוי בפועל עוצר את ההידרדרות, תכנון לא', () => {
  const planned = computeVitals({ seed: SEED, minutes: 30, actions: [t('מתכנן פינוי', 2)], sealOverride: 'ok', clock: 30 });
  const evaced = computeVitals({ seed: SEED, minutes: 30, actions: [t('מפנה את המטופל', 2)], sealOverride: 'ok', clock: 30 });
  assert.ok(evaced.spo2 >= planned.spo2);
});

test('describeEngineState: בלוק מצב המנוע כולל שעון, יומן ומדדים', () => {
  const block = describeEngineState(SEED, 12, [t('מניח אשרמן', 3), t('נותן חמצן במסכה', 5)], 'ok');
  assert.match(block, /מצב המנוע/);
  assert.match(block, /שעון התרחיש: דקה 12/);
  assert.match(block, /אשרמן \(דקה 3\)/);
  assert.match(block, /חמצן/);
  assert.match(block, /מדדים עכשיו/);
  assert.match(block, /אסור למסור מספר מדד שאינו בבלוק הזה/);
});

test('allowedVitalNumbers: כולל את המדדים הנוכחיים והקודמים', () => {
  const actions = [t('מניח אשרמן', 3), t('נותן חמצן במסכה', 5)];
  const now = computeVitals({ seed: SEED, minutes: 12, actions, sealOverride: 'ok', clock: 12 });
  const allowed = allowedVitalNumbers(SEED, 12, actions, 'ok');
  for (const n of [now.rr, now.hr, now.sys, now.dia, now.spo2]) assert.ok(allowed.has(n), `חסר ${n}`);
  assert.ok(allowed.has(12));
});

test('מנוע: ערכים בטווח סביר לאורך זמן', () => {
  const v = computeVitals({ seed: SEED, minutes: 40, actions: [], sealOverride: 'ok', clock: 40 });
  assert.ok(v.spo2 >= 65 && v.spo2 <= 97);
  assert.ok(v.sys >= 50 && v.sys <= 110);
  assert.ok(v.hr >= 60 && v.hr <= 160);
  assert.ok(v.rr >= 8 && v.rr <= 45);
  assert.ok(tensionMinute(SEED) >= 15 && tensionMinute(SEED) <= 22);
  assert.equal(typeof valveBlocks(SEED), 'boolean');
});
