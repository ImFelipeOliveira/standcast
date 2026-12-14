import { describe, expect, test } from 'bun:test';
import { sanitizeNext } from '../src/modules/session/start-web-login';
import { peekStateKind, signState, verifyState } from '../src/state-token';

const NOW = new Date('2026-10-28T15:00:00Z');
const later = (minutes: number) => new Date(NOW.getTime() + minutes * 60_000);

describe('state token', () => {
  test('round-trips within ten minutes', () => {
    const token = signState('s', { kind: 'login', next: '/setup', nonceHash: 'h' }, NOW);
    expect(verifyState('s', token, 'login', later(9))).toMatchObject({
      kind: 'login',
      next: '/setup',
    });
  });

  test('expires after ten minutes', () => {
    const token = signState('s', { kind: 'login', next: '/', nonceHash: 'h' }, NOW);
    expect(verifyState('s', token, 'login', later(11))).toBeNull();
  });

  test('rejects another secret, another kind and malformed input', () => {
    const token = signState('s', { kind: 'login', next: '/', nonceHash: 'h' }, NOW);
    expect(verifyState('other', token, 'login', NOW)).toBeNull();
    expect(verifyState('s', token, 'slack', NOW)).toBeNull();
    expect(verifyState('s', 'garbage', 'login', NOW)).toBeNull();
    expect(verifyState('s', `${token}.x`, 'login', NOW)).toBeNull();
  });
});

describe('sanitizeNext', () => {
  test('keeps only same-origin relative paths', () => {
    expect(sanitizeNext('/setup?installation_id=1')).toBe('/setup?installation_id=1');
    for (const bad of [undefined, '', 'https://x.com', '//x.com', '/\\x.com', 'x', '/\n/x.com']) {
      expect(sanitizeNext(bad)).toBe('/');
    }
  });
});

describe('peekStateKind', () => {
  test('the kind of a state can be read before it is verified', () => {
    const jira = signState('s', { kind: 'jira', installationId: 1, sessionHash: 'h' }, NOW);
    const identity = signState(
      's',
      { kind: 'jira_identity', installationId: 1, memberId: 'm', sessionHash: 'h' },
      NOW,
    );
    expect(peekStateKind(jira)).toBe('jira');
    expect(peekStateKind(identity)).toBe('jira_identity');
    expect(peekStateKind(jira.replace(/\.[^.]*$/, '.forged'))).toBe('jira');
    expect(verifyState('s', jira.replace(/\.[^.]*$/, '.forged'), 'jira', NOW)).toBeNull();
    expect(peekStateKind('garbage')).toBeNull();
    expect(peekStateKind('')).toBeNull();
  });
});
