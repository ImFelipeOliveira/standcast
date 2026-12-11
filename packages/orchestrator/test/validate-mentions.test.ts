import { describe, expect, test } from 'bun:test';
import type { DailySubmission } from '@standcast/core';
import { mentionIssues } from '../src/modules/daily/validate-mentions';

const base: DailySubmission = {
  org: 'acme',
  yesterday: [],
  today: [],
  blockers: [],
  support: [],
};

describe('mentionIssues', () => {
  const allowed = new Map([['alice', ['Alpha']]]);

  test('flags unknown people and the author with their paths', () => {
    const daily: DailySubmission = {
      ...base,
      blockers: [{ text: 'stuck', mentions: ['alice', 'zed'] }],
      support: [{ text: 'help', mentions: ['author'] }],
    };
    expect(mentionIssues(daily, allowed, 'Author')).toEqual([
      {
        path: ['blockers', 0, 'mentions', 1],
        message: 'zed is not in a team of this organization',
      },
      { path: ['support', 0, 'mentions', 0], message: 'you cannot mention yourself' },
    ]);
  });

  test('without a known list only the author is flagged', () => {
    const daily: DailySubmission = {
      ...base,
      blockers: [{ text: 'stuck', mentions: ['zed', 'author'] }],
    };
    expect(mentionIssues(daily, null, 'author')).toEqual([
      { path: ['blockers', 0, 'mentions', 1], message: 'you cannot mention yourself' },
    ]);
  });

  test('accepts a daily without mentions', () => {
    expect(mentionIssues({ ...base, blockers: [{ text: 'stuck' }] }, allowed, 'author')).toEqual(
      [],
    );
  });
});
