import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  DEFAULT_RAISE_SETTINGS,
  addMonths,
  anniversaryYears,
  diffYmd,
  evaluateRaise,
  formatYmd,
  mergeRaiseSettings,
  milestoneFor,
  stageOf,
  stageTimeline,
  tenureSnapshot,
  type RaiseInput,
} from './tenure.logic';

const d = (s: string) => new Date(`${s}T00:00:00.000Z`);

describe('tenure stages', () => {
  const hired = d('2026-01-31');

  it('puts each boundary into the next stage', () => {
    assert.equal(stageOf(hired, d('2026-01-31')).key, 'd7');
    assert.equal(stageOf(hired, d('2026-02-06')).key, 'd7');
    assert.equal(stageOf(hired, d('2026-02-07')).key, 'd31');
    assert.equal(stageOf(hired, d('2026-03-03')).key, 'd62');
    assert.equal(stageOf(hired, d('2026-04-03')).key, 'm3');
    assert.equal(stageOf(hired, d('2026-04-30')).key, 'm6');
    assert.equal(stageOf(hired, d('2027-01-30')).key, 'y1');
    assert.equal(stageOf(hired, d('2027-01-31')).key, 'y2');
    assert.equal(stageOf(hired, d('2029-01-31')).key, 'y3plus');
  });

  it('clamps month ends', () => {
    assert.equal(addMonths(d('2026-01-31'), 1).toISOString().slice(0, 10), '2026-02-28');
    assert.equal(addMonths(d('2024-02-29'), 12).toISOString().slice(0, 10), '2025-02-28');
  });

  it('counts exact years, months and days', () => {
    assert.deepEqual(diffYmd(d('2023-09-15'), d('2026-10-24')), { years: 3, months: 1, days: 9, totalDays: 1135 });
    assert.deepEqual(diffYmd(d('2026-10-24'), d('2026-10-24')), { years: 0, months: 0, days: 0, totalDays: 0 });
    assert.equal(formatYmd(diffYmd(d('2023-09-15'), d('2026-10-24'))), '3 года 1 мес. 9 дн.');
    assert.equal(formatYmd(diffYmd(d('2021-10-24'), d('2026-10-24')), 'uz'), '5 yil');
    assert.equal(formatYmd(diffYmd(d('2026-10-24'), d('2026-10-24')), 'uz'), '0 kun');
  });

  it('builds a timeline with the current stage and the next one', () => {
    const tl = stageTimeline(d('2026-09-18'), d('2026-10-24'));
    assert.equal(tl.length, 9);
    assert.equal(tl.find((p) => p.current)?.key, 'd62');
    assert.equal(tl.filter((p) => p.reached).length, 3);
    const snap = tenureSnapshot(d('2026-09-18'), d('2026-10-24'));
    assert.equal(snap.next?.stage.key, 'm3');
    assert.equal(snap.next?.date, '2026-11-19');
    assert.equal(snap.next?.daysLeft, 26);
  });

  it('detects work anniversaries', () => {
    assert.equal(anniversaryYears(d('2024-10-24'), d('2026-10-24')), 2);
    assert.equal(anniversaryYears(d('2024-10-23'), d('2026-10-24')), 0);
    assert.equal(anniversaryYears(d('2026-10-24'), d('2026-10-24')), 0);
  });
});

describe('salary raise', () => {
  const s = DEFAULT_RAISE_SETTINGS;
  const asOf = d('2026-10-24');
  const base: RaiseInput = {
    hiredAt: d('2025-09-01'),
    asOf,
    lastRaiseAt: null,
    baseSalary: 5_000_000,
    bitrix: { total: 20, done: 18, doneOnTime: 16, overdue: 2 },
    attendance: { worked: 100, late: 5 },
    incidents: 0,
  };

  it('picks the highest milestone, then repeats', () => {
    assert.equal(milestoneFor(11, s), null);
    assert.deepEqual(milestoneFor(13, s), { key: 'm12', months: 12, percent: 10 });
    assert.deepEqual(milestoneFor(40, s), { key: 'm36', months: 36, percent: 15 });
    assert.deepEqual(milestoneFor(61, s), { key: 'm60', months: 60, percent: 7 });
  });

  it('suggests a raise with the score multiplier and rounded salary', () => {
    const r = evaluateRaise(base, s);
    // bitrix (16 + 0.5*2)/20 = 85, discipline 1 - 10/100 = 90, incidents 100 → (50*85 + 30*90 + 20*100)/100 = 89.5
    assert.equal(r.score, 90);
    assert.equal(r.band, 'excellent');
    assert.equal(r.eligible, true);
    assert.equal(r.percent, 12.5);
    assert.equal(r.recommendedSalary, 5_630_000);
  });

  it('waits after a recent raise and skips a consumed milestone', () => {
    const recent = evaluateRaise({ ...base, hiredAt: d('2024-09-01'), lastRaiseAt: d('2026-06-01') }, s);
    assert.equal(recent.eligible, false);
    assert.equal(recent.reason, 'recent_raise');
    assert.equal(recent.nextReviewAt, '2027-06-01');

    const after = evaluateRaise({ ...base, hiredAt: d('2024-01-10'), lastRaiseAt: d('2026-03-01') }, s);
    assert.equal(after.reason, 'no_milestone', 'the raise after the 24-month point covers it');
    assert.equal(after.nextReviewAt, '2027-03-01', 'next milestone (2027-01-10) waits for the cooldown');

    const consumed = evaluateRaise({ ...base, hiredAt: d('2024-09-01'), lastRaiseAt: d('2024-09-01') }, s);
    assert.equal(consumed.milestone?.key, 'm24');
    assert.equal(consumed.eligible, true, 'a raise on the hire day does not consume later milestones');
  });

  it('refuses on a low score and ignores missing factors', () => {
    const low = evaluateRaise(
      { ...base, bitrix: { total: 20, done: 4, doneOnTime: 2, overdue: 16 }, attendance: { worked: 100, late: 40 }, incidents: 3 },
      s,
    );
    assert.equal(low.band, 'low');
    assert.equal(low.reason, 'low_score');
    assert.equal(low.percent, 0);

    const noData = evaluateRaise({ ...base, bitrix: null, attendance: null, baseSalary: null }, s);
    assert.equal(noData.lowData, true);
    assert.equal(noData.score, 100, 'only the incidents factor is left');
    assert.equal(noData.recommendedSalary, null);
    assert.equal(noData.eligible, true);
    assert.equal(noData.percent, 10, 'neutral multiplier without real data');
  });

  it('sanitizes stored settings', () => {
    const m = mergeRaiseSettings({
      milestones: [{ months: 24, percent: 5 }, { months: 12, percent: '8' }, { months: 12, percent: 3 }, { months: 0, percent: 9 }],
      bands: { excellent: 10, good: 60, fair: 70 },
      lookbackMonths: 999,
    });
    assert.deepEqual(m.milestones, [
      { months: 12, percent: 8 },
      { months: 24, percent: 5 },
    ]);
    assert.deepEqual(m.bands, { excellent: 70, good: 70, fair: 70 });
    assert.equal(m.lookbackMonths, 36);
    assert.deepEqual(mergeRaiseSettings(null), DEFAULT_RAISE_SETTINGS);
  });
});
