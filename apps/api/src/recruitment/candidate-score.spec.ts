import assert from 'node:assert/strict';
import { test } from 'node:test';
import { buildCandidateScorePrompt, parseCandidateScore } from './candidate-score';

test('AI reply becomes a percent, summary and reason', () => {
  const parsed = parseCandidateScore(
    '```json\n{"score": 82.4, "summary": "  Shahar mos  ", "reasoning": "Namangan va savollar to‘liq."}\n```',
  );
  assert.equal(parsed.score, 82);
  assert.equal(parsed.summary, 'Shahar mos');
  assert.equal(parsed.reasoning, 'Namangan va savollar to‘liq.');
});

test('score stays inside 0 and 100', () => {
  assert.equal(parseCandidateScore('{"score": 140, "summary": "ok", "reasoning": "ok"}').score, 100);
  assert.equal(parseCandidateScore('{"score": -4, "summary": "ok", "reasoning": "ok"}').score, 0);
});

test('a reply without a score is rejected', () => {
  assert.throws(() => parseCandidateScore('{"summary": "ok", "reasoning": "ok"}'), /score/);
});

test('prompt carries vacancy requirements and each question with its answer', () => {
  const prompt = buildCandidateScorePrompt({
    fullName: 'Abdurashid Yakubov',
    vacancyTitle: 'Merchandiser',
    requirements: 'Namangan shahrida ishlash',
    description: 'Do‘konlarni aylanib chiqish',
    questions: [
      { id: 'city', label: 'Yashash shahri', type: 'text', required: true },
      { id: 'exp', label: 'Tajriba', type: 'textarea', required: false },
    ],
    answers: [{ questionId: 'city', label: 'Yashash shahri', value: 'Namangan' }],
  });
  assert.match(prompt, /Merchandiser/);
  assert.match(prompt, /Namangan shahrida ishlash/);
  assert.match(prompt, /Yashash shahri/);
  assert.match(prompt, /Namangan/);
  assert.match(prompt, /Tajriba/);
  assert.match(prompt, /\(javob yo‘q\)/);
  assert.match(prompt, /"score"/);
});
