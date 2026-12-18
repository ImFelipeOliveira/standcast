import { describe, expect, test } from 'bun:test';
import { run } from '../src/cli';
import { writeCredentials } from '../src/credentials';
import { makeIo } from './support';

const ORGS = [
  { installationId: 1, login: 'acme' },
  { installationId: 2, login: 'beta' },
];

async function loggedIn(apiUrl: string) {
  const ctx = await makeIo({ STANDCAST_API_URL: apiUrl });
  await writeCredentials(ctx.io.env, { apiUrl, token: 'sc_tok', login: 'alice', orgs: ORGS });
  return ctx;
}

describe('link', () => {
  test('link jira prints and opens the self-link page for the org', async () => {
    const ctx = await loggedIn('http://localhost:3000');
    const code = await run(['link', 'jira', '--org', 'acme'], ctx.io);
    const url = 'http://localhost:3000/connect/jira/me?org=acme';
    expect(code).toBe(0);
    expect(ctx.out.join('')).toContain(url);
    expect(ctx.opened).toEqual([url]);
  });

  test('link needs a known provider', async () => {
    const ctx = await loggedIn('http://localhost:3000');
    for (const argv of [['link'], ['link', 'linear', '--org', 'acme']]) {
      expect(await run(argv, ctx.io)).toBe(1);
    }
    expect(ctx.err.join('')).toContain('standcast link jira');
    expect(ctx.opened).toEqual([]);
  });
});
