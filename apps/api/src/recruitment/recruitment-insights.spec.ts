import assert from 'node:assert/strict';
import { test } from 'node:test';
import { applicationHeatmap, avgDaysOnStage, dailyApplicationTrend } from './recruitment-insights';

test('heatmap buckets applications by weekday and hour in Asia/Tashkent', () => {
  // 2026-11-25 10:30 Tashkent = Wednesday
  const wedMorning = new Date('2026-11-25T05:30:00.000Z');
  const wedLater = new Date('2026-11-25T05:45:00.000Z');
  const thuNoon = new Date('2026-11-26T07:00:00.000Z');
  const heat = applicationHeatmap([wedMorning, wedLater, thuNoon]);
  assert.equal(heat.cells[2][10], 2);
  assert.equal(heat.cells[3][12], 1);
  assert.equal(heat.max, 2);
  assert.equal(heat.cells.flat().reduce((s, n) => s + n, 0), 3);
});

test('avg days on stage uses stage events then current dwell', () => {
  const now = new Date('2026-12-12T00:00:00.000Z');
  const rows = [
    {
      stage: 'interview',
      createdAt: new Date('2026-12-01T00:00:00.000Z'),
      stageChangedAt: new Date('2026-12-04T00:00:00.000Z'),
      stageEvents: [
        { toStage: 'response', createdAt: new Date('2026-12-01T00:00:00.000Z') },
        { toStage: 'interview', createdAt: new Date('2026-12-04T00:00:00.000Z') },
      ],
    },
  ];
  const avg = avgDaysOnStage(rows, now);
  const by = Object.fromEntries(avg.map((r) => [r.stage, r.avgDays]));
  assert.equal(by.response, 3);
  assert.equal(by.interview, 8);

  const hired = avgDaysOnStage(
    [
      {
        stage: 'hired',
        createdAt: new Date('2026-12-01T00:00:00.000Z'),
        stageChangedAt: new Date('2026-12-05T00:00:00.000Z'),
        stageEvents: [
          { toStage: 'response', createdAt: new Date('2026-12-01T00:00:00.000Z') },
          { toStage: 'hired', createdAt: new Date('2026-12-05T00:00:00.000Z') },
        ],
      },
    ],
    now,
  );
  const hiredBy = Object.fromEntries(hired.map((r) => [r.stage, r.avgDays]));
  assert.equal(hiredBy.response, 4);
  assert.equal(hiredBy.hired, 0);
});

test('daily trend counts applications and hires per calendar day', () => {
  const trend = dailyApplicationTrend(
    [
      { createdAt: new Date('2026-12-10T10:00:00.000Z'), hiredAt: null, stage: 'response' },
      { createdAt: new Date('2026-12-10T12:00:00.000Z'), hiredAt: new Date('2026-12-11T08:00:00.000Z'), stage: 'hired' },
    ],
    '2026-12-10',
    '2026-12-11',
  );
  assert.deepEqual(
    trend.map((d) => [d.day, d.applications, d.hired]),
    [
      ['2026-12-10', 2, 0],
      ['2026-12-11', 0, 1],
    ],
  );
});
