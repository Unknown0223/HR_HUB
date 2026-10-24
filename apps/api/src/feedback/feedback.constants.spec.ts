import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  FEEDBACK_SLA_HOURS,
  clip,
  isOverdue,
  normalizeAudience,
  systemTextForAuthor,
  withDescendants,
} from './feedback.constants';

const A = '11111111-1111-1111-1111-111111111111';
const B = '22222222-2222-2222-2222-222222222222';

describe('feedback helpers', () => {
  it('normalizes a broadcast audience', () => {
    assert.deepEqual(normalizeAudience({ all: true, positionIds: [A] }), { all: true, positionIds: [], divisionIds: [] });
    assert.deepEqual(normalizeAudience({ positionIds: [A, A, 'bad'], divisionIds: [B] }), {
      all: false,
      positionIds: [A],
      divisionIds: [B],
    });
    assert.deepEqual(normalizeAudience(null), { all: false, positionIds: [], divisionIds: [] }, 'empty never means everyone');
  });

  it('expands divisions with nested children', () => {
    const tree = [
      { id: 'root', parentId: null },
      { id: 'a', parentId: 'root' },
      { id: 'a1', parentId: 'a' },
      { id: 'b', parentId: 'root' },
      { id: 'other', parentId: null },
    ];
    assert.deepEqual(withDescendants(['a'], tree).sort(), ['a', 'a1']);
    assert.deepEqual(withDescendants(['root'], tree).sort(), ['a', 'a1', 'b', 'root']);
  });

  it('marks only unanswered new requests past the SLA as overdue', () => {
    const now = new Date('2026-10-24T12:00:00Z');
    const old = new Date(now.getTime() - (FEEDBACK_SLA_HOURS + 1) * 3_600_000);
    const fresh = new Date(now.getTime() - 3_600_000);
    assert.equal(isOverdue({ status: 'new', firstResponseAt: null, createdAt: old }, now), true);
    assert.equal(isOverdue({ status: 'new', firstResponseAt: null, createdAt: fresh }, now), false);
    assert.equal(isOverdue({ status: 'new', firstResponseAt: now, createdAt: old }, now), false);
    assert.equal(isOverdue({ status: 'in_progress', firstResponseAt: null, createdAt: old }, now), false);
  });

  it('shows system lines to the author in Uzbek and hides assignment', () => {
    assert.equal(systemTextForAuthor('Статус: Решено'), 'Holat: Hal qilindi');
    assert.equal(systemTextForAuthor('Сотрудник возобновил обращение'), 'Murojaat qayta ochildi');
    assert.equal(systemTextForAuthor('Оценка сотрудника: ★★★★☆'), 'Sizning bahoyingiz: ★★★★☆');
    assert.equal(systemTextForAuthor('Ответственный: Иванов'), null);
    assert.equal(systemTextForAuthor('Ответственный снят'), null);
  });

  it('clips long Telegram texts', () => {
    assert.equal(clip('abc', 10), 'abc');
    assert.equal(clip('a'.repeat(20), 10).length, 10);
  });
});
