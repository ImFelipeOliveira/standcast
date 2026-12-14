import { describe, expect, test } from 'bun:test';
import { buildBlockerRouted } from '../src/blocker-routed';

describe('buildBlockerRouted', () => {
  test.each([
    ['en', 'You got this because they picked you to help with this blocker.'],
    ['pt-BR', 'Você recebeu porque a pessoa escolheu você para ajudar com este impedimento.'],
  ] as const)('%s explains the chosen reason', (lang, text) => {
    const msg = buildBlockerRouted({
      lang,
      author: { login: 'bob' },
      blocker: { text: 'Stuck' },
      reason: 'chosen',
      date: '2026-10-28',
    });
    expect(msg.fallbackText).toContain(text);
  });
});
