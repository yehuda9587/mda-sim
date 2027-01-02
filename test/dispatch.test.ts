import test from 'node:test';
import assert from 'node:assert/strict';
import { deriveUnits, describeUnits, dispatchWithoutUnit } from '../lib/dispatch';

const t = (text: string, minute: number) => ({ text, minute });

test('הזעקה עם הסתייגות: "לא בטוח, מזעיק אט\\"ן" מזעיקה אט"ן', () => {
  const units = deriveUnits([t('אני לא בטוח, מזעיק אט"ן', 5)], 5);
  assert.deepEqual(units, [{ kind: 'אט"ן', eta: 15 }]);
});

test('ביטול יחידה שנייה: "מזעיק אט\\"ן, לא ניידת" — אט"ן בלי ניידת', () => {
  const units = deriveUnits([t('מזעיק אט"ן, לא ניידת', 4)], 4);
  assert.deepEqual(units, [{ kind: 'אט"ן', eta: 14 }]);
});

test('שלילה בפסוקית אחת אינה שוללת את הפסוקית שאחריה', () => {
  const units = deriveUnits([t('לא מזעיק ניידת, אבל מזעיק אט"ן', 3)], 3);
  assert.deepEqual(units, [{ kind: 'אט"ן', eta: 13 }]);
});

test('"לא צריך ניידת, צריך אט\\"ן" — רק אט"ן', () => {
  const units = deriveUnits([t('לא צריך ניידת, צריך אט"ן', 2)], 2);
  assert.deepEqual(units, [{ kind: 'אט"ן', eta: 12 }]);
});

test('עבר: "הזעקתי ניידת" נספרת, "טרם הזעקתי ניידת" לא', () => {
  assert.deepEqual(deriveUnits([t('הזעקתי ניידת', 6)], 6), [{ kind: 'ניידת', eta: 14 }]);
  assert.deepEqual(deriveUnits([t('טרם הזעקתי ניידת', 6)], 6), []);
  assert.deepEqual(deriveUnits([t('עוד לא הזעקתי ניידת', 6)], 6), []);
  assert.deepEqual(deriveUnits([t('ביקשתי ניידת', 6)], 6), [{ kind: 'ניידת', eta: 14 }]);
});

test('ביטול הזעקה מסיר יחידה שכבר תועדה', () => {
  const units = deriveUnits([t('מזעיק ניידת', 1), t('מבטל את הניידת', 3)], 3);
  assert.deepEqual(units, []);
  // הזעקה מחדש אחרי ביטול כן נספרת
  const again = deriveUnits([t('מזעיק ניידת', 1), t('מבטל את הניידת', 3), t('מזעיק שוב ניידת', 5)], 5);
  assert.deepEqual(again, [{ kind: 'ניידת', eta: 13 }]);
});

test('שתי יחידות מאותו סוג', () => {
  const units = deriveUnits([t('מזעיק שתי ניידות', 2)], 2);
  assert.deepEqual(units, [
    { kind: 'ניידת', eta: 10 },
    { kind: 'ניידת', eta: 10 },
  ]);
  const extra = deriveUnits([t('מזעיק ניידת', 2), t('מזעיק ניידת נוספת', 4)], 4);
  assert.equal(extra.filter((u) => u.kind === 'ניידת').length, 2);
});

test('ניידת טיפול נמרץ = אט"ן אחד, לא שתי יחידות', () => {
  assert.deepEqual(deriveUnits([t('מזעיק ניידת טיפול נמרץ', 3)], 3), [{ kind: 'אט"ן', eta: 13 }]);
});

test('שאלה, תנאי וכוונה אינם הזעקה', () => {
  assert.deepEqual(deriveUnits([t('מתי תגיע הניידת?', 3)], 3), []);
  assert.deepEqual(deriveUnits([t('אם נצטרך נזעיק אט"ן', 3)], 3), []);
  assert.deepEqual(deriveUnits([t('בהמשך אזעיק אט"ן', 3)], 3), []);
});

test('הזעקה כפולה אינה מכפילה יחידה', () => {
  const units = deriveUnits([t('מזעיק ניידת', 1), t('מזעיק ניידת', 3)], 3);
  assert.deepEqual(units, [{ kind: 'ניידת', eta: 9 }]);
});

test('משטרה וכיבוי', () => {
  assert.deepEqual(deriveUnits([t('מזעיק משטרה וכיבוי', 2)], 2), [
    { kind: 'משטרה', eta: 7 },
    { kind: 'כיבוי', eta: 7 },
  ]);
});

test('מסלול מחרוזות (תאימות לאחור): הזעקה מעוגנת לשעון התרחיש, לא לאינדקס ההודעה', () => {
  // ההודעה האחרונה היא "עכשיו" — שעון 12
  const units = deriveUnits(['מזעיק אט"ן'], 12);
  assert.deepEqual(units, [{ kind: 'אט"ן', eta: 22 }]);
  const two = deriveUnits(['לא בטוח', 'מזעיק אט"ן'], 12);
  assert.deepEqual(two, [{ kind: 'אט"ן', eta: 22 }]);
  // שעון לא ידוע (0): דקה לכל הודעה
  assert.deepEqual(deriveUnits(['מזעיק ניידת'], 0), [{ kind: 'ניידת', eta: 8 }]);
});

test('describeUnits: זמן ההגעה נגזר מהשעון', () => {
  const units = deriveUnits([t('מזעיק אט"ן', 5)], 5);
  assert.match(describeUnits(units, 5), /תגיע בדקה 15/);
  assert.match(describeUnits(units, 20), /הגיעה לזירה/);
  assert.match(describeUnits([], 7), /אין יחידות מתועדות/);
});

test('dispatchWithoutUnit: בקשה בלי שם יחידה', () => {
  assert.equal(dispatchWithoutUnit('מזעיק.'), true);
  assert.equal(dispatchWithoutUnit('מזעיק אט"ן'), false);
  assert.equal(dispatchWithoutUnit('מזעיק אט"ן, לא ניידת'), false);
  assert.equal(dispatchWithoutUnit('מתי תגיע הניידת?'), false);
});

test('ו החיבור: "לא ניידת ומזעיק אט\\"ן" מזעיק אט"ן בלי ניידת', () => {
  const units = deriveUnits([t('לא ניידת ומזעיק אט"ן', 2)], 2);
  assert.deepEqual(units, [{ kind: 'אט"ן', eta: 12 }]);
});

test('ו החיבור: "לא צריך ניידת ומזעיק אט\\"ן" — אט"ן בלבד', () => {
  assert.deepEqual(deriveUnits([t('לא צריך ניידת ומזעיק אט"ן', 2)], 2), [{ kind: 'אט"ן', eta: 12 }]);
});
