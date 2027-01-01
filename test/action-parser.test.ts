import test from 'node:test';
import assert from 'node:assert/strict';
import {
  appliesSeal,
  clauses,
  EVAC,
  EVAC_PLAN,
  exposureEvidence,
  firstActionMinute,
  FLUIDS,
  IV_ACCESS,
  negatedBefore,
  sealTimeline,
  segments,
} from '../lib/action-parser';

const ev = (text: string, minute = 0) => [{ text, minute }];

test('segments: פסיק ומילת חיבור מפצלים תת-פסוקיות', () => {
  assert.deepEqual(segments('לא בטוח, מזעיק אט"ן'), ['לא בטוח', 'מזעיק אט"ן']);
  assert.deepEqual(segments('לא ניידת אבל אט"ן'), ['לא ניידת', 'אט"ן']);
  assert.deepEqual(segments('אשרמן, מניח'), ['אשרמן', 'מניח']);
});

test('segments: פסוקית בלי פסיק נשארת שלמה', () => {
  assert.deepEqual(segments('מניח אשרמן ומרים רגליים.'), ['מניח אשרמן ומרים רגליים.']);
  assert.deepEqual(clauses('א. ב? ג!'), ['א.', 'ב?', 'ג!']);
});

test('negatedBefore: שלילה אחרי פסיק אינה מבטלת פעולה, שלילה באותה תת-פסוקית כן', () => {
  const c = 'מניח אשרמן, לא בטוח';
  const idx = c.indexOf('מניח');
  assert.equal(negatedBefore(c, idx), false);
  assert.equal(negatedBefore('מניח אשרמן לא', 0), true);
  assert.equal(negatedBefore('לא מניח אשרמן', 4), true);
  assert.equal(negatedBefore('לא רק מניח אשרמן', 8), false);
});

test('exposureEvidence: שלילה על ההפשטה אינה ראיה', () => {
  assert.equal(exposureEvidence('לא מפשיט, מניח אשרמן'), false);
  assert.equal(exposureEvidence('לא הפשטתי את המטופל'), false);
  assert.equal(exposureEvidence('בהמשך אפשיט'), false);
  assert.equal(exposureEvidence('מפשיט את כל הגוף ובודק גם את הגב'), true);
  assert.equal(exposureEvidence('הפשטתי, בדקתי את בית החזה'), true);
  assert.equal(exposureEvidence('חזה חשוף, יש פצע יונק'), true);
  assert.equal(exposureEvidence('אשרמן?'), false);
  assert.equal(exposureEvidence('מניח אשרמן'), false);
});

test('פתיחת קו וריד אינה מתן נוזלים', () => {
  assert.equal(FLUIDS.test('פותח קו וריד'), false);
  assert.equal(IV_ACCESS.test('פותח קו וריד'), true);
  assert.equal(FLUIDS.test('פותח קו וריד ומזרים נוזלים'), true);
  assert.equal(FLUIDS.test('מחבר עירוי'), true);
  assert.equal(FLUIDS.test('נותן 500 מ"ל רינגר'), true);
  assert.equal(FLUIDS.test('צריך עירוי?'), false);
  assert.equal(firstActionMinute(ev('פותח קו וריד'), FLUIDS), undefined);
});

test('פינוי: תכנון אינו פינוי בפועל', () => {
  assert.equal(firstActionMinute(ev('מתכנן פינוי לבית החולים'), EVAC, { exclude: EVAC_PLAN }), undefined);
  assert.equal(firstActionMinute(ev('שוקל לפנות את המטופל'), EVAC, { exclude: EVAC_PLAN }), undefined);
  assert.equal(firstActionMinute(ev('בהמשך אפנה לבית החולים'), EVAC, { exclude: EVAC_PLAN }), undefined);
  assert.equal(firstActionMinute(ev('מפנה את המטופל לבית החולים'), EVAC, { exclude: EVAC_PLAN }), 0);
  assert.equal(firstActionMinute(ev('מתחיל לפנות את המטופל'), EVAC, { exclude: EVAC_PLAN }), 0);
});

test('אשרמן: הרמה והנחה מחדש בפסוקית אחת נשמרות לפי הסדר', () => {
  assert.deepEqual(sealTimeline(ev('מרים ומניח מחדש את האשרמן')), [
    { minute: 0, on: false },
    { minute: 0, on: true },
  ]);
  assert.deepEqual(sealTimeline(ev('מניח אשרמן ומרים אותו')), [
    { minute: 0, on: true },
    { minute: 0, on: false },
  ]);
  assert.deepEqual(sealTimeline(ev('מניח אשרמן')), [{ minute: 0, on: true }]);
  assert.deepEqual(sealTimeline(ev('לא מניח אשרמן')), []);
  assert.deepEqual(sealTimeline(ev('אשרמן?')), []);
});

test('אשרמן: שלילה שאחרי פסיק אינה מבטלת הנחה', () => {
  assert.equal(appliesSeal('מניח אשרמן, לא בטוח'), true);
  assert.equal(appliesSeal('מניח אשרמן לא'), false);
  assert.equal(appliesSeal('אם יחמיר, מניח אשרמן'), true);
  assert.equal(appliesSeal('בהמשך מניח אשרמן'), false);
});

test('אשרמן: כוונה אינה הנחה', () => {
  assert.deepEqual(sealTimeline(ev('בהמשך מניח אשרמן')), []);
  assert.deepEqual(sealTimeline(ev('טרם הנחתי אשרמן')), []);
});
