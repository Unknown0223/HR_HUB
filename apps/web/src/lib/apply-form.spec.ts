import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { formatUzPhone, uzPhoneComplete } from './apply-form';

describe('apply phone', () => {
  it('keeps the Uzbekistan prefix and groups nine local digits', () => {
    assert.equal(formatUzPhone('901234567'), '+998 90 123 45 67');
    assert.equal(formatUzPhone('+998901234567'), '+998 90 123 45 67');
    assert.equal(formatUzPhone('998 90'), '+998 90');
  });

  it('drops extra digits and stays incomplete until nine local digits', () => {
    assert.equal(formatUzPhone('901234567999'), '+998 90 123 45 67');
    assert.equal(uzPhoneComplete('+998 90 123 45'), false);
    assert.equal(uzPhoneComplete('+998 90 123 45 67'), true);
  });
});
