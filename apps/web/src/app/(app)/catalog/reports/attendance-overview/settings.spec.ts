import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  ATT_SETTINGS_SCHEMA,
  DEFAULT_SETTINGS,
  mergeSettings,
  showDailyFactColumns,
} from './settings';

describe('attendance-overview dailyFacts', () => {
  it('defaults to showing day-fact columns', () => {
    assert.equal(DEFAULT_SETTINGS.dailyFacts, true);
    assert.equal(showDailyFactColumns(DEFAULT_SETTINGS), true);
  });

  it('hides day-fact columns when dailyFacts is off', () => {
    assert.equal(showDailyFactColumns({ ...DEFAULT_SETTINGS, dailyFacts: false }), false);
  });

  it('migrates legacy saved settings where dailyFacts was a no-op default false', () => {
    const merged = mergeSettings({ late: true, dailyFacts: false });
    assert.equal(merged.dailyFacts, true);
    assert.equal(merged.late, true);
  });

  it('keeps an intentional off after settings were re-saved with schema version', () => {
    const merged = mergeSettings({ dailyFacts: false, settingsSchema: ATT_SETTINGS_SCHEMA });
    assert.equal(merged.dailyFacts, false);
  });

  it('keeps dailyFacts off after reset defaults then explicit off (schema stamped)', () => {
    const afterReset = { ...DEFAULT_SETTINGS, settingsSchema: ATT_SETTINGS_SCHEMA };
    const afterOff = mergeSettings({ ...afterReset, dailyFacts: false });
    assert.equal(afterOff.dailyFacts, false);
  });
});
