import test from 'node:test';
import assert from 'node:assert/strict';
import { parseActions } from '../lib/vitals-engine';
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
const parseActionsOf = (text: string) => parseActions(ev(text), 0);

test('segments: פסיק ומילת חיבור מפצלים תת-פסוקיות', () => {
  assert.deepEqual(segments('לא בטוח, מזעיק אט"ן'), ['לא בטוח', 'מזעיק אט"ן']);
  assert.deepEqual(segments('לא ניידת אבל אט"ן'), ['לא ניידת', 'אט"ן']);
  assert.deepEqual(segments('אשרמן, מניח'), ['אשרמן', 'מניח']);
});

test('segments: פסוקית בלי פסיק ובלי ו החיבור נשארת שלמה', () => {
  assert.deepEqual(segments('מניח אשרמן בחזה.'), ['מניח אשרמן בחזה.']);
  assert.deepEqual(clauses('א. ב? ג!'), ['א.', 'ב?', 'ג!']);
});

test('segments: ו החיבור מפצל לשתי תת-פסוקיות, clauses נשאר פסוקית אחת', () => {
  assert.deepEqual(segments('מניח אשרמן ומרים רגליים.'), ['מניח אשרמן', 'מרים רגליים.']);
  assert.deepEqual(clauses('מניח אשרמן ומרים רגליים.'), ['מניח אשרמן ומרים רגליים.']);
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

// ── סבב 4: בדיקת חזה בעבר + ו החיבור ────────────────────────────────────────
test('exposureEvidence: בדיקת חזה בלשון עבר היא ראיה', () => {
  assert.equal(exposureEvidence('בדקתי את החזה, מניח אשרמן'), true);
  assert.equal(exposureEvidence('בדקנו את בית החזה'), true);
  assert.equal(exposureEvidence('בדקתי את כל החזה'), true);
  assert.equal(exposureEvidence('בדק את החזה'), true);
  assert.equal(exposureEvidence('בדקתי, מניח אשרמן'), true);
});

test('exposureEvidence: שלילה או כוונה על בדיקת החזה אינן ראיה', () => {
  assert.equal(exposureEvidence('לא בדקתי את החזה, מניח אשרמן'), false);
  assert.equal(exposureEvidence('לא בדקנו את החזה'), false);
  assert.equal(exposureEvidence('אם בדקתי את החזה'), false);
  assert.equal(exposureEvidence('בהמשך אבדוק את החזה'), false);
});

test('exposureEvidence: בדיקה שאינה של בית החזה אינה ראיה', () => {
  assert.equal(exposureEvidence('בדקתי דופק'), false);
  assert.equal(exposureEvidence('בדקתי לחץ דם וסוכר'), false);
  assert.equal(exposureEvidence('בדקתי נשימות'), false);
});

test('ו החיבור: שלילה בפסוקית אחת אינה שוללת את הפעולה שאחרי ו', () => {
  assert.equal(appliesSeal('לא מניח אשרמן ופותח קו וריד'), false);
  const p = parseActionsOf('לא מניח אשרמן ופותח קו וריד');
  assert.equal(p.ivAccess, 0);
  assert.deepEqual(p.sealEvents, []);
});

test('ו החיבור: שתי פעולות באותה פסוקית מזוהות שתיהן', () => {
  const p = parseActionsOf('מניח אשרמן ופותח קו וריד');
  assert.deepEqual(p.sealEvents, [{ minute: 0, on: true }]);
  assert.equal(p.ivAccess, 0);
});

test('ו החיבור: "מרים ומניח מחדש" נשאר פסוקית אחת עם שני אירועים', () => {
  assert.deepEqual(sealTimeline(ev('מרים ומניח מחדש את האשרמן')), [
    { minute: 0, on: false },
    { minute: 0, on: true },
  ]);
});
