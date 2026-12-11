import { describe, expect, test } from 'bun:test';
import { listUserNames } from '../src/user-names';
import { type Call, octokitWith } from './helpers';

type Body = { query: string; variables: Record<string, string> };

function bodies(calls: Call[]): Body[] {
  return calls.filter((c) => c.url.pathname === '/graphql').map((c) => JSON.parse(c.body));
}

describe('listUserNames', () => {
  test('maps lowercase logins to profile names in one aliased call', async () => {
    const { octokit, calls } = octokitWith({
      'POST /graphql': {
        body: JSON.stringify({
          data: {
            u0: { login: 'Alice', name: 'Alice Silva' },
            u1: { login: 'bruno', name: null },
          },
        }),
      },
    });
    const names = await listUserNames(octokit, ['Alice', 'bruno']);
    expect(names).toEqual(new Map([['alice', 'Alice Silva']]));
    const sent = bodies(calls);
    expect(sent).toHaveLength(1);
    expect(sent[0]?.query).toContain('user(login: $l0)');
    expect(sent[0]?.query).toContain('user(login: $l1)');
    expect(sent[0]?.variables).toMatchObject({ l0: 'Alice', l1: 'bruno' });
  });

  test('splits more than 100 logins into batches', async () => {
    const { octokit, calls } = octokitWith({
      'POST /graphql': { body: JSON.stringify({ data: {} }) },
    });
    const logins = Array.from({ length: 150 }, (_, i) => `user${i}`);
    await listUserNames(octokit, logins);
    const sent = bodies(calls);
    expect(
      sent.map((b) => Object.keys(b.variables).filter((k) => k.startsWith('l')).length),
    ).toEqual([100, 50]);
  });

  test('keeps the names of every batch at the 100-login boundary', async () => {
    for (const [size, batches] of [
      [100, [100]],
      [101, [100, 1]],
    ] as const) {
      const { octokit, calls } = octokitWith({
        'POST /graphql': () => {
          const { variables } = JSON.parse(calls.at(-1)?.body ?? '{}') as Body;
          const data = Object.fromEntries(
            Object.entries(variables).map(([key, login]) => [
              `u${key.slice(1)}`,
              { login, name: `Name ${login}` },
            ]),
          );
          return { body: JSON.stringify({ data }) };
        },
      });
      const logins = Array.from({ length: size }, (_, i) => `user${i}`);
      const names = await listUserNames(octokit, logins);
      expect(bodies(calls).map((b) => Object.keys(b.variables).length)).toEqual([...batches]);
      expect(names.size).toBe(size);
      expect(names.get('user0')).toBe('Name user0');
      expect(names.get(`user${size - 1}`)).toBe(`Name user${size - 1}`);
    }
  });

  test('keeps the other names when a login is unknown', async () => {
    const { octokit } = octokitWith({
      'POST /graphql': {
        body: JSON.stringify({
          data: { u0: null, u1: { login: 'bruno', name: 'Bruno Costa' } },
          errors: [{ type: 'NOT_FOUND', path: ['u0'], message: 'Could not resolve to a User' }],
        }),
      },
    });
    const names = await listUserNames(octokit, ['ghost', 'bruno']);
    expect(names).toEqual(new Map([['bruno', 'Bruno Costa']]));
  });

  test('does not call GitHub without logins', async () => {
    const { octokit, calls } = octokitWith({});
    expect(await listUserNames(octokit, [])).toEqual(new Map());
    expect(calls).toHaveLength(0);
  });
});
