import test from 'node:test';
import assert from 'node:assert/strict';
import { guardText, vitalsClaims } from '../lib/output-guard';

const allowed = new Set([12, 118, 96, 60, 89, 92]);

test('guardText: משפט תקין עובר כמו שהוא', () => {
  const r = guardText('הסטורציה 89%.', { phase: 'scenario', allowed });
  assert.equal(r.text, 'הסטורציה 89%.');
  assert.deepEqual(r.flags, []);
});

test('guardText: מספר מדד שאינו במצב המנוע נחתך', () => {
  const r = guardText('הסטורציה 84%. הדופק 118.', { phase: 'scenario', allowed });
  assert.equal(r.text, 'הדופק 118.');
  assert.deepEqual(r.flags, ['invented-vitals']);
});

test('guardText: חזרה על ערך קודם מותרת', () => {
  const r = guardText('לחץ דם 96/60, סטורציה 92%.', { phase: 'scenario', allowed });
  assert.equal(r.flags.length, 0);
  assert.equal(r.text, 'לחץ דם 96/60, סטורציה 92%.');
});

test('guardText: לימוד פרוטוקול נחתך בתרחיש ונשאר בסיכום', () => {
  const text = 'לפי האוגדן עמ\' 53 נותנים חמצן. המטופל מנושם היטב.';
  const scenario = guardText(text, { phase: 'scenario', allowed });
  assert.equal(scenario.text, 'המטופל מנושם היטב.');
  assert.ok(scenario.flags.includes('protocol-lecture'));
  const summary = guardText(text, { phase: 'summary', allowed });
  assert.match(summary.text, /לפי האוגדן/);
});

test('guardText: האזנה נחתכת גם בסיכום', () => {
  const r = guardText('קולות נשימה מופחתים מימין. הפצע אטום.', { phase: 'summary' });
  assert.equal(r.text, 'הפצע אטום.');
  assert.ok(r.flags.includes('auscultation'));
});

test('guardText: בלי רשימת ערכים מותרים אין אכיפת מספרים', () => {
  const r = guardText('הסטורציה 84%.', { phase: 'scenario' });
  assert.equal(r.text, 'הסטורציה 84%.');
  assert.deepEqual(r.flags, []);
});

test('guardText: דקות וליטרים אינם נחשבים מדדים', () => {
  const r = guardText('האט"ן יגיע בעוד 7 דקות. חמצן במסכה 15 ליטר.', { phase: 'scenario', allowed });
  assert.equal(r.flags.length, 0);
  assert.match(r.text, /7 דקות/);
});

test('vitalsClaims: מזהה סטורציה, לחץ דם, דופק ונשימות', () => {
  assert.deepEqual(vitalsClaims('סטורציה 88%'), [88]);
  assert.deepEqual(vitalsClaims('לחץ דם 90/60'), [90, 60]);
  assert.deepEqual(vitalsClaims('דופק 130'), [130]);
  assert.deepEqual(vitalsClaims('נשימות 32 בדקה'), [32]);
  assert.deepEqual(vitalsClaims('המטופל ערני'), []);
});
