import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  broadcastsPageAllowed,
  canMutateBroadcasts,
  canMutateBroadcastsDelete,
  canMutateFeedback,
  canMutateNews,
  canMutateNewsDelete,
  feedbackPageAllowed,
  googleFormPageAllowed,
  joinRequestsPageAllowed,
  newsPageAllowed,
  newsReadAllowed,
  punchVideoPageAllowed,
  smtpPageAllowed,
  telegramPageAllowed,
} from './communications-access';

test('news: page grant; employees read without grant', () => {
  assert.equal(newsPageAllowed({ bypass: true, allowed: [] }), true);
  assert.equal(newsPageAllowed({ bypass: false, allowed: ['/news'] }), true);
  assert.equal(newsPageAllowed({ bypass: false, allowed: ['/broadcasts'] }), false);
  assert.equal(newsReadAllowed({ bypass: false, allowed: [] }, 'employee'), true);
  assert.equal(newsReadAllowed({ bypass: false, allowed: [] }, 'manager'), false);
  assert.equal(newsReadAllowed({ bypass: false, allowed: ['/news'] }, 'manager'), true);
});

test('broadcasts + feedback (+ stats alias)', () => {
  assert.equal(broadcastsPageAllowed({ bypass: false, allowed: ['/broadcasts'] }), true);
  assert.equal(feedbackPageAllowed({ bypass: false, allowed: ['/feedback'] }), true);
  assert.equal(
    feedbackPageAllowed({ bypass: false, allowed: ['/feedback?tab=stats'] }),
    true,
  );
  assert.equal(
    feedbackPageAllowed({ bypass: false, allowed: ['/feedback?tab=other'] }),
    false,
  );
});

test('channels pages', () => {
  assert.equal(
    joinRequestsPageAllowed({ bypass: false, allowed: ['/employees/join-requests'] }),
    true,
  );
  assert.equal(telegramPageAllowed({ bypass: false, allowed: ['/settings/telegram'] }), true);
  assert.equal(
    punchVideoPageAllowed({ bypass: false, allowed: ['/settings/punch-video'] }),
    true,
  );
  assert.equal(smtpPageAllowed({ bypass: false, allowed: ['/settings/smtp'] }), true);
  assert.equal(
    googleFormPageAllowed({ bypass: false, allowed: ['/settings/google-form'] }),
    true,
  );
});

test('mutate roles', () => {
  assert.equal(canMutateNews('manager'), true);
  assert.equal(canMutateNews('employee'), false);
  assert.equal(canMutateNewsDelete('hr'), true);
  assert.equal(canMutateNewsDelete('manager'), false);
  assert.equal(canMutateBroadcasts('hr'), true);
  assert.equal(canMutateBroadcasts('manager'), false);
  assert.equal(canMutateBroadcastsDelete('tenant_admin'), true);
  assert.equal(canMutateBroadcastsDelete('hr'), false);
  assert.equal(canMutateFeedback('hr'), true);
  assert.equal(canMutateFeedback('manager'), false);
});
