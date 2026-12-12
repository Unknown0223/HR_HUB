import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { assistantEyeLook, assistantIdleGlance, assistantMarkState } from './assistant-mark';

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

describe('assistant eye look', () => {
  it('keeps the eyes still while the cursor is far away', () => {
    assert.deepEqual(
      assistantEyeLook({ centerX: 100, centerY: 100, pointerX: 400, pointerY: 100, radius: 90 }),
      { x: 0, y: 0, looking: false },
    );
  });

  it('turns the eyes toward a cursor that has come near', () => {
    const look = assistantEyeLook({ centerX: 100, centerY: 100, pointerX: 140, pointerY: 70, radius: 90 });
    assert.equal(look.looking, true);
    assert.ok(look.x > 0.4);
    assert.ok(look.y < -0.2);
  });
});

describe('assistant idle glance', () => {
  it('looks left or right and does not travel up or down', () => {
    const left = assistantIdleGlance(1);
    const right = assistantIdleGlance(0);
    assert.equal(left.y, 0);
    assert.equal(right.y, 0);
    assert.ok(left.x < 0);
    assert.ok(right.x > 0);
  });
});
