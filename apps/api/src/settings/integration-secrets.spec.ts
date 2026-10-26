import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { maskSecrets, secretPatch } from './integration-secrets';

describe('integration secrets', () => {
  it('never sends a stored credential back, only whether one is set', () => {
    const out = maskSecrets({ sys: 'telegram', botToken: '123:abc', webhookSecret: '', botUsername: 'Bot' });
    assert.deepEqual(out, {
      sys: 'telegram',
      botToken: '',
      hasBotToken: true,
      webhookSecret: '',
      hasWebhookSecret: false,
      botUsername: 'Bot',
    });
  });

  it('masks every known credential key but leaves nested data alone', () => {
    const out = maskSecrets({
      password: 'p',
      secretKey: 'k',
      secretToken: 't',
      users: [{ login: 'cashier', password: 'shown-to-admin' }],
    });
    assert.equal(out.password, '');
    assert.equal(out.secretKey, '');
    assert.equal(out.secretToken, '');
    assert.deepEqual(out.users, [{ login: 'cashier', password: 'shown-to-admin' }]);
  });

  it('a blank secret on save keeps the stored one, null clears it, a value replaces it', () => {
    const patch = secretPatch({ botToken: '', hasBotToken: true, webhookSecret: null, password: 'new', url: 'x' });
    assert.deepEqual(patch, { webhookSecret: '', password: 'new', url: 'x' });
    const stored = { botToken: 'old', webhookSecret: 'old', password: 'old', url: 'y' };
    assert.deepEqual({ ...stored, ...patch }, { botToken: 'old', webhookSecret: '', password: 'new', url: 'x' });
  });
});
