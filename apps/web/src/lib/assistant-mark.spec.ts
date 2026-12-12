import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { assistantMarkState } from './assistant-mark';

describe('assistant mark state', () => {
  it('stays idle when the assistant is only waiting for a question', () => {
    assert.equal(assistantMarkState({}), 'idle');
  });

  it('shows work, a needed answer, a failure, and a finished reply', () => {
    assert.equal(assistantMarkState({ pending: true }), 'working');
    assert.equal(assistantMarkState({ pending: true, waiting: true }), 'waiting');
    assert.equal(assistantMarkState({ failed: true, pending: true }), 'error');
    assert.equal(assistantMarkState({ done: true }), 'done');
  });
});
