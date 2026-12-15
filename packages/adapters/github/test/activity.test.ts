import { describe, expect, test } from 'bun:test';
import { Octokit } from '@octokit/core';
import { hasUnsafeChars } from '@standcast/core';
import { listActivity } from '../src/activity';
import { type Call, fakeFetch, fixture, octokitWith } from './helpers';

function searchQueries(calls: Call[]): string[] {
  return calls
    .filter((c) => c.url.pathname.startsWith('/search'))
    .map((c) => c.url.searchParams.get('q') ?? '');
}

const since = new Date('2026-10-27T03:00:00Z');

type ReviewedNode = Record<string, unknown>;

function reviewedNode(submittedAt: (string | null)[], overrides: ReviewedNode = {}): ReviewedNode {
  return {
    title: 'Refactor db',
    url: 'https://github.com/acme/web/pull/9',
    repository: { nameWithOwner: 'acme/web' },
    reviews: { nodes: submittedAt.map((at) => ({ submittedAt: at })) },
    ...overrides,
  };
}

function reviewedRoute(nodes: ReviewedNode[] = [reviewedNode(['2026-10-27T18:00:00Z'])]) {
  return { body: JSON.stringify({ data: { search: { nodes } } }) };
}

function graphqlBody(calls: Call[]): { query: string; variables: Record<string, unknown> } {
  const call = calls.find((c) => c.url.pathname === '/graphql');
  return JSON.parse(call?.body ?? '{}');
}

function routes(extra: Record<string, string> = {}) {
  return {
    'GET /search/issues': (url: URL) => {
      const q = url.searchParams.get('q') ?? '';
      if (q.includes('is:merged')) return { body: fixture('search-merged.json') };
      return { body: fixture('search-prs.json') };
    },
    'GET /search/commits': { body: extra.commits ?? fixture('search-commits.json') },
    'GET /users/acme': { body: JSON.stringify({ type: 'Organization' }) },
    'POST /graphql': reviewedRoute(),
  };
}

describe('listActivity', () => {
  test('listActivity groups commits', async () => {
    const { octokit } = octokitWith(routes());
    const items = await listActivity(octokit, 'acme', 'alice', since);
    const commits = items.filter((i) => i.kind === 'commits');
    expect(commits).toHaveLength(1);
    expect(commits[0]).toMatchObject({ kind: 'commits', count: 3, repo: 'acme/api' });
  });

  test('listActivity excludes own PRs from reviews', async () => {
    const { octokit, calls } = octokitWith(routes());
    await listActivity(octokit, 'acme', 'alice', since);
    const { variables } = graphqlBody(calls);
    expect(variables.search).toBe(
      'is:pr reviewed-by:alice -author:alice org:acme updated:>=2026-10-27T03:00:00Z sort:updated-desc',
    );
    expect(variables.login).toBe('alice');
  });

  test('a review counts at the time it was submitted', async () => {
    const { octokit } = octokitWith({
      ...routes(),
      'POST /graphql': reviewedRoute([
        reviewedNode(['2026-10-20T10:00:00Z', '2026-10-27T09:00:00Z', '2026-10-27T14:00:00Z']),
      ]),
    });
    const items = await listActivity(octokit, 'acme', 'alice', since);
    const reviews = items.filter((i) => i.kind === 'review');
    expect(reviews).toHaveLength(1);
    expect(reviews[0]?.at).toEqual(new Date('2026-10-27T14:00:00Z'));
  });

  test('a pull request reviewed before the window and updated in it is left out', async () => {
    const { octokit } = octokitWith({
      ...routes(),
      'POST /graphql': reviewedRoute([
        reviewedNode(['2026-10-20T10:00:00Z']),
        reviewedNode([null], { url: 'https://github.com/acme/web/pull/10' }),
        reviewedNode(['2026-10-27T02:59:59Z'], { url: 'https://github.com/acme/web/pull/11' }),
        reviewedNode(['2026-10-27T03:00:00Z'], { url: 'https://github.com/acme/web/pull/12' }),
      ]),
    });
    const items = await listActivity(octokit, 'acme', 'alice', since);
    expect(items.filter((i) => i.kind === 'review').map((i) => i.url)).toEqual([
      'https://github.com/acme/web/pull/12',
    ]);
  });

  test('a review search without results fails the source', async () => {
    const { octokit } = octokitWith({
      ...routes(),
      'POST /graphql': { body: JSON.stringify({ data: { search: null } }) },
    });
    await expect(listActivity(octokit, 'acme', 'alice', since)).rejects.toThrow();
  });

  test('a review search with partial errors fails the source', async () => {
    const { octokit } = octokitWith({
      ...routes(),
      'POST /graphql': {
        body: JSON.stringify({
          data: { search: { nodes: [reviewedNode([], { reviews: null })] } },
          errors: [{ path: ['search', 'nodes', 0, 'reviews'], message: 'Something went wrong' }],
        }),
      },
    });
    await expect(listActivity(octokit, 'acme', 'alice', since)).rejects.toThrow(
      'GitHub review search returned partial results',
    );
  });

  test('formats since as ISO date-time and scopes to the org', async () => {
    const { octokit, calls } = octokitWith(routes());
    await listActivity(octokit, 'acme', 'alice', since);
    const queries = searchQueries(calls);
    expect(queries).toHaveLength(3);
    expect(queries[0]).toBe('is:pr author:alice org:acme created:>=2026-10-27T03:00:00Z');
    expect(queries[1]).toBe('is:pr author:alice org:acme is:merged merged:>=2026-10-27T03:00:00Z');
    expect(queries[2]).toBe('author:alice org:acme committer-date:>=2026-10-27T03:00:00Z');
  });

  test('uses user qualifier for user accounts', async () => {
    const { octokit, calls } = octokitWith({
      ...routes(),
      'GET /users/alice': { body: JSON.stringify({ type: 'User' }) },
    });
    await listActivity(octokit, 'alice', 'alice', since);
    const queries = searchQueries(calls);
    expect(queries.every((q) => !q.includes('org:'))).toBe(true);
    expect(queries[0]).toContain('user:alice');
    expect(graphqlBody(calls).variables.search).toContain('user:alice');
  });

  test('maps kinds, orders by date desc', async () => {
    const { octokit } = octokitWith(routes());
    const items = await listActivity(octokit, 'acme', 'alice', since);
    expect(items.map((i) => i.kind)).toEqual(['review', 'pr_merged', 'pr_opened', 'commits']);
    expect(items[0]).toMatchObject({
      title: 'Refactor db',
      repo: 'acme/web',
      url: 'https://github.com/acme/web/pull/9',
    });
    expect(items[3]?.at).toEqual(new Date('2026-10-27T11:00:00Z'));
  });

  test('a pull request opened and merged in the window appears once, as merged', async () => {
    const opened = JSON.stringify({
      items: [
        {
          title: 'Fix cache',
          html_url: 'https://github.com/acme/api/pull/2',
          repository_url: 'https://api.github.com/repos/acme/api',
          created_at: '2026-10-27T12:00:00Z',
          closed_at: '2026-10-27T15:00:00Z',
          pull_request: { merged_at: '2026-10-27T15:00:00Z' },
        },
      ],
    });
    const { octokit } = octokitWith({
      ...routes(),
      'GET /search/issues': (url: URL) => {
        const q = url.searchParams.get('q') ?? '';
        if (q.includes('is:merged')) return { body: fixture('search-merged.json') };
        return { body: opened };
      },
      'POST /graphql': reviewedRoute([]),
    });
    const items = await listActivity(octokit, 'acme', 'alice', since);
    const pull = items.filter((i) => i.url === 'https://github.com/acme/api/pull/2');
    expect(pull.map((i) => i.kind)).toEqual(['pr_merged']);
  });

  test('caps at 50 items', async () => {
    const many = {
      items: Array.from({ length: 60 }, (_, i) => ({
        title: `PR ${i}`,
        html_url: `https://github.com/acme/api/pull/${i}`,
        repository_url: 'https://api.github.com/repos/acme/api',
        created_at: '2026-10-27T12:00:00Z',
        pull_request: { merged_at: null },
      })),
    };
    const { octokit } = octokitWith({
      'GET /search/issues': { body: JSON.stringify(many) },
      'GET /search/commits': { body: '{"items":[]}' },
      'POST /graphql': reviewedRoute([]),
    });
    expect(await listActivity(octokit, 'acme', 'alice', since)).toHaveLength(50);
  });

  test('titles are stripped of unsafe characters and capped at 200 characters', async () => {
    const hit = {
      title: `Fix\u202e login\n${'x'.repeat(300)}`,
      html_url: 'https://github.com/acme/api/pull/9',
      repository_url: 'https://api.github.com/repos/acme/api',
      created_at: '2026-10-27T12:00:00Z',
      pull_request: { merged_at: null },
    };
    const commit = {
      html_url: 'https://github.com/acme/api/commit/abc',
      commit: {
        message: `Commit\u2066 ${'y'.repeat(300)}\nbody`,
        committer: { date: '2026-10-27T12:00:00Z' },
        author: null,
      },
      repository: { full_name: 'acme/api' },
    };
    const { octokit } = octokitWith({
      ...routes({ commits: JSON.stringify({ items: [commit] }) }),
      'GET /search/issues': { body: JSON.stringify({ items: [hit] }) },
      'POST /graphql': reviewedRoute([
        reviewedNode(['2026-10-27T18:00:00Z'], { title: `Review\u202e ${'z'.repeat(300)}` }),
      ]),
    });
    const items = await listActivity(octokit, 'acme', 'alice', since);
    expect(items.some((i) => i.kind === 'review')).toBe(true);
    for (const item of items) {
      expect(Array.from(item.title).length).toBeLessThanOrEqual(200);
      expect(hasUnsafeChars(item.title)).toBe(false);
    }
    const pr = items.find((i) => i.url === 'https://github.com/acme/api/pull/9');
    expect(pr?.title.startsWith('Fix login')).toBe(true);
    expect(pr?.title.endsWith('…')).toBe(true);
    expect(Array.from(pr?.title ?? '')).toHaveLength(200);
    const commits = items.find((i) => i.kind === 'commits');
    expect(commits?.title.startsWith('Commit y')).toBe(true);
    expect(commits?.title.endsWith('…')).toBe(true);
  });

  test('pull request items carry their head branch', async () => {
    const { octokit } = octokitWith({
      ...routes(),
      'GET /repos/acme/api/pulls/1': { body: JSON.stringify({ head: { ref: 'fel-12-login' } }) },
    });
    const items = await listActivity(octokit, 'acme', 'alice', since);
    const pulls = items.filter((i) => i.url === 'https://github.com/acme/api/pull/1');
    expect(pulls.length).toBeGreaterThan(0);
    for (const item of pulls) expect(item.branch).toBe('fel-12-login');
  });

  test('branch lookup is capped at 20 pulls', async () => {
    const hits = Array.from({ length: 25 }, (_, i) => ({
      title: `PR ${i + 1}`,
      html_url: `https://github.com/acme/api/pull/${i + 1}`,
      repository_url: 'https://api.github.com/repos/acme/api',
      created_at: new Date(Date.UTC(2026, 9, 28, 10, i)).toISOString(),
      pull_request: { merged_at: null },
    }));
    const { octokit, calls } = octokitWith({
      'GET /search/issues': (url: URL) => {
        const q = url.searchParams.get('q') ?? '';
        const body = q.includes('is:merged') ? [] : hits;
        return { body: JSON.stringify({ items: body }) };
      },
      'GET /search/commits': { body: JSON.stringify({ items: [] }) },
      'GET /users/acme': { body: JSON.stringify({ type: 'Organization' }) },
      'POST /graphql': reviewedRoute([]),
    });
    await listActivity(octokit, 'acme', 'alice', since);
    expect(calls.filter((c) => c.url.pathname.includes('/pulls/'))).toHaveLength(20);
  });

  test('a failed branch lookup leaves branch out', async () => {
    const { octokit } = octokitWith({
      ...routes(),
      'GET /repos/acme/api/pulls/1': { status: 500, body: JSON.stringify({ message: 'boom' }) },
    });
    const items = await listActivity(octokit, 'acme', 'alice', since);
    const pulls = items.filter((i) => i.url === 'https://github.com/acme/api/pull/1');
    expect(pulls.length).toBeGreaterThan(0);
    for (const item of pulls) expect('branch' in item).toBe(false);
  });
  test('a hung branch lookup is dropped after the timeout', async () => {
    const fake = fakeFetch(routes());
    const hanging = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = new URL(input instanceof Request ? input.url : String(input));
      if (!url.pathname.includes('/pulls/')) return fake.fetch(input, init);
      const signal = init?.signal ?? (input instanceof Request ? input.signal : undefined);
      return new Promise<Response>((_, reject) => {
        signal?.addEventListener('abort', () => reject(signal.reason));
      });
    }) as typeof fetch;
    const octokit = new Octokit({ request: { fetch: hanging } });
    const started = Date.now();
    const items = await listActivity(octokit, 'acme', 'alice', since);
    expect(Date.now() - started).toBeLessThan(6000);
    const pulls = items.filter((i) => i.kind === 'pr_opened' || i.kind === 'pr_merged');
    expect(pulls.length).toBeGreaterThan(0);
    for (const item of pulls) expect('branch' in item).toBe(false);
  }, 8000);
});
