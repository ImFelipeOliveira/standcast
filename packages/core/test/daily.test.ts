import { describe, expect, test } from 'bun:test';
import { activitySince } from '../src/activity';
import type { Calendar } from '../src/calendar';
import {
  clampTitle,
  DailySubmissionSchema,
  managesTeam,
  type ResolvedTeam,
  teamsForMember,
} from '../src/daily';

const valid = {
  org: 'acme',
  yesterday: [{ text: 'did a thing' }],
  today: [{ text: 'do a thing' }],
  blockers: [],
};

const cal: Calendar = {
  timezone: 'America/Sao_Paulo',
  workdays: ['mon', 'tue', 'wed', 'thu', 'fri'],
};

function team(name: string, memberLogins: string[]): ResolvedTeam {
  return { name, memberLogins, managerLogins: [] } as unknown as ResolvedTeam;
}

describe('DailySubmissionSchema', () => {
  test('accepts a valid submission', () => {
    expect(DailySubmissionSchema.safeParse(valid).success).toBe(true);
  });

  test('blocker mentions are trimmed, lowercased and deduplicated', () => {
    const parsed = DailySubmissionSchema.parse({
      ...valid,
      blockers: [{ text: 'b', mentions: ['Alice', 'alice ', 'bruno-dev'] }],
    });
    expect(parsed.blockers[0]?.mentions).toEqual(['alice', 'bruno-dev']);
  });

  test('support items accept mentions', () => {
    const parsed = DailySubmissionSchema.parse({
      ...valid,
      support: [{ text: 's', mentions: ['alice'] }],
    });
    expect(parsed.support[0]?.mentions).toEqual(['alice']);
  });

  test('mentions accept 5 people, repeated logins and a 39-character login', () => {
    const accepted = [
      ['a', 'b', 'c', 'd', 'e'],
      ['a', 'b', 'c', 'd', 'e', 'A', 'b '],
      ['a'.repeat(39)],
    ];
    for (const mentions of accepted) {
      const parsed = DailySubmissionSchema.parse({ ...valid, blockers: [{ text: 'b', mentions }] });
      expect(parsed.blockers[0]?.mentions).toEqual([
        ...new Set(mentions.map((m) => m.trim().toLowerCase())),
      ]);
    }
  });

  test('mentions reject more than 5 people and invalid logins', () => {
    const invalid = [
      ['a', 'b', 'c', 'd', 'e', 'f'],
      ['-alice'],
      ['a'.repeat(40)],
      ['ali ce'],
      ['@alice'],
    ];
    for (const mentions of invalid) {
      const blockers = [{ text: 'b', mentions }];
      expect(DailySubmissionSchema.safeParse({ ...valid, blockers }).success).toBe(false);
    }
  });

  test('an empty mentions list means nobody and is dropped', () => {
    const parsed = DailySubmissionSchema.parse({
      ...valid,
      blockers: [{ text: 'b', mentions: [] }],
      support: [{ text: 's', mentions: [] }],
    });
    expect('mentions' in (parsed.blockers[0] ?? {})).toBe(false);
    expect('mentions' in (parsed.support[0] ?? {})).toBe(false);
  });

  test('mentions on today items are dropped', () => {
    const parsed = DailySubmissionSchema.parse({
      ...valid,
      today: [{ text: 't', mentions: ['alice'] }],
    });
    expect('mentions' in (parsed.today[0] ?? {})).toBe(false);
  });

  test('schema requires today', () => {
    expect(DailySubmissionSchema.safeParse({ ...valid, today: [] }).success).toBe(false);
  });

  test('rejects text over 500 chars', () => {
    const today = [{ text: 'x'.repeat(501) }];
    expect(DailySubmissionSchema.safeParse({ ...valid, today }).success).toBe(false);
  });

  test('rejects invalid ref url', () => {
    const today = [{ text: 'ok', ref: { kind: 'pull_request', url: 'not a url' } }];
    expect(DailySubmissionSchema.safeParse({ ...valid, today }).success).toBe(false);
  });

  test('rejects empty org', () => {
    expect(DailySubmissionSchema.safeParse({ ...valid, org: '' }).success).toBe(false);
  });

  test('caps ref titles at 200 characters', () => {
    const ref = { kind: 'pull_request', url: 'https://github.com/a/b/pull/1' };
    const ok = [{ text: 'x', ref: { ...ref, title: 'a'.repeat(200) } }];
    const long = [{ text: 'x', ref: { ...ref, title: 'a'.repeat(201) } }];
    expect(DailySubmissionSchema.safeParse({ ...valid, today: ok }).success).toBe(true);
    expect(DailySubmissionSchema.safeParse({ ...valid, today: long }).success).toBe(false);
  });

  test('rejects control, bidi and line separator characters in text and titles', () => {
    const ref = { kind: 'pull_request', url: 'https://github.com/a/b/pull/1' };
    const unsafe = [
      '\u0000',
      '\t',
      '\n',
      '\r',
      '\u001b',
      '\u007f',
      '\u0085',
      '\u009f',
      '\u202a',
      '\u202e',
      '\u2066',
      '\u2069',
      '\u2028',
      '\u2029',
    ];
    for (const char of unsafe) {
      const inText = [{ text: `a${char}b` }];
      const inTitle = [{ text: 'a', ref: { ...ref, title: `a${char}b` } }];
      expect(DailySubmissionSchema.safeParse({ ...valid, today: inText }).success).toBe(false);
      expect(DailySubmissionSchema.safeParse({ ...valid, blockers: inTitle }).success).toBe(false);
    }
  });

  test('rejects unsafe characters and non-http schemes in ref urls', () => {
    const urls = [
      'https://github.com/a/b/pull/1\u202e',
      'https://github.com/a/\u2066b/pull/1',
      'https://github.com/a/b\u0085/pull/1',
      'https://github.com/a/b/pull/1\u2028',
      'javascript:alert(1)',
      'ftp://github.com/a/b',
      'data:text/html,hi',
    ];
    for (const url of urls) {
      const today = [{ text: 'a', ref: { kind: 'pull_request', url } }];
      expect(DailySubmissionSchema.safeParse({ ...valid, today }).success).toBe(false);
    }
    for (const url of ['https://github.com/a/b/pull/1', 'http://localhost:3000/x']) {
      const today = [{ text: 'a', ref: { kind: 'pull_request', url } }];
      expect(DailySubmissionSchema.safeParse({ ...valid, today }).success).toBe(true);
    }
  });

  test('clampTitle strips unsafe characters and truncates to 200 characters', () => {
    expect(clampTitle('Fix\u202e bug\nnow\u2028')).toBe('Fix bugnow');
    const long = clampTitle('🙂'.repeat(250));
    expect(Array.from(long)).toHaveLength(200);
    expect(long.endsWith('🙂…')).toBe(true);
    expect(clampTitle('a'.repeat(200))).toBe('a'.repeat(200));
  });

  test('support is optional and defaults to an empty list', () => {
    const parsed = DailySubmissionSchema.parse(valid);
    expect(parsed.support).toEqual([]);
  });

  test('accepts support requests with refs', () => {
    const support = [
      {
        text: 'Need a review',
        ref: { kind: 'pull_request' as const, url: 'https://github.com/a/b/pull/1' },
      },
    ];
    const parsed = DailySubmissionSchema.parse({ ...valid, support });
    expect(parsed.support).toEqual(support);
  });

  test('caps support requests at 10 and validates their text', () => {
    const many = Array.from({ length: 11 }, (_, i) => ({ text: `ask ${i}` }));
    expect(DailySubmissionSchema.safeParse({ ...valid, support: many }).success).toBe(false);
    const unsafe = [{ text: 'a\u202eb' }];
    expect(DailySubmissionSchema.safeParse({ ...valid, support: unsafe }).success).toBe(false);
  });

  test('accepts plain spaces, accents and emoji', () => {
    const today = [{ text: 'Revisar os PRs do time, sem pressa 🙂 — ação' }];
    expect(DailySubmissionSchema.safeParse({ ...valid, today }).success).toBe(true);
  });
});

describe('teamsForMember', () => {
  test('teamsForMember order and case', () => {
    const teams = [team('backend', ['alice']), team('web', ['bob']), team('platform', ['alice'])];
    expect(teamsForMember('Alice', teams).map((t) => t.name)).toEqual(['backend', 'platform']);
  });
});

describe('managesTeam', () => {
  test('matches only resolved manager logins, ignoring case', () => {
    const backend = {
      ...team('backend', ['alice']),
      managers: ['@acme/leads'],
      managerLogins: ['carol'],
    } as ResolvedTeam;
    expect(managesTeam('Carol', backend)).toBe(true);
    expect(managesTeam('alice', backend)).toBe(false);
    expect(managesTeam('@acme/leads', backend)).toBe(false);
  });
});

describe('activitySince', () => {
  test('activitySince uses last daily', () => {
    const submittedAt = new Date('2026-10-27T12:10:00Z');
    const lastDaily = { date: '2026-10-27', submittedAt };
    expect(activitySince({ date: '2026-10-28', cal, lastDaily })).toEqual(submittedAt);
  });

  test('activitySince ignores stale daily', () => {
    const lastDaily = { date: '2026-10-18', submittedAt: new Date('2026-10-18T12:10:00Z') };
    expect(activitySince({ date: '2026-10-28', cal, lastDaily })).toEqual(
      new Date('2026-10-27T03:00:00Z'),
    );
  });

  test('without a last daily starts at the previous workday', () => {
    expect(activitySince({ date: '2026-10-28', cal })).toEqual(new Date('2026-10-27T03:00:00Z'));
  });
});
