import { afterEach, describe, expect, test } from 'bun:test';
import { mkdir, mkdtemp, rm, utimes, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { readSessions } from '../../src/draft/sessions';

const fixtures = join(import.meta.dir, '..', 'fixtures', 'claude');
const since = new Date('2026-10-31T00:00:00.000Z');
const until = new Date('2026-11-01T00:00:00.000Z');

const temps: string[] = [];

afterEach(async () => {
  for (const dir of temps.splice(0)) await rm(dir, { recursive: true, force: true });
});

async function tempDir(): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), 'standcast-sessions-'));
  temps.push(dir);
  return dir;
}

function line(fields: Record<string, unknown>): string {
  return JSON.stringify({
    sessionId: 's1',
    timestamp: '2026-10-31T08:00:00.000Z',
    cwd: '/work/app',
    gitBranch: 'main',
    ...fields,
  });
}

describe('readSessions', () => {
  test('reads one session from fixture', async () => {
    const sessions = await readSessions({ dir: join(fixtures, 'basic'), since, until, env: {} });
    expect(sessions).toEqual([
      {
        id: 'a1',
        title: 'Fix cart total rounding',
        cwd: '/home/dev/shop',
        branch: 'feat/cart',
        startedAt: '2026-10-31T09:00:00.000Z',
        endedAt: '2026-10-31T09:10:00.000Z',
        prompts: ['Fix the cart total rounding', 'Now add a test for it'],
        files: ['src/cart.ts'],
        actions: [],
        lastReply: 'Looking at it.',
        recap: false,
      },
    ]);
  });

  test('ignores lines outside the window', async () => {
    const sessions = await readSessions({ dir: join(fixtures, 'basic'), since, until, env: {} });
    expect(sessions.map((s) => s.id)).toEqual(['a1']);
    const prompts = sessions.flatMap((s) => s.prompts);
    expect(prompts).not.toContain('Old prompt before the window');
    expect(prompts).not.toContain('Prompt after the window');

    const later = await readSessions({
      dir: join(fixtures, 'basic'),
      since: new Date('2026-10-31T09:05:00.000Z'),
      until,
      env: {},
    });
    expect(later.map((s) => s.prompts)).toEqual([['Now add a test for it']]);
    expect(later[0]?.files).toEqual([]);
  });

  test('skips files modified before since', async () => {
    const dir = await tempDir();
    await mkdir(join(dir, 'proj'));
    const file = join(dir, 'proj', 's1.jsonl');
    await writeFile(file, `${line({ type: 'user', message: { role: 'user', content: 'hi' } })}\n`);
    const old = new Date('2026-10-01T00:00:00.000Z');
    await utimes(file, old, old);
    expect(await readSessions({ dir, since, until, env: {} })).toEqual([]);
  });

  test('skips tool results, meta lines, command expansions and system reminders', async () => {
    const sessions = await readSessions({ dir: join(fixtures, 'filters'), since, until, env: {} });
    expect(sessions).toEqual([
      {
        id: 'c3',
        title: 'Rename the endpoint please',
        cwd: '/home/dev/api',
        branch: null,
        startedAt: '2026-10-31T10:00:00.000Z',
        endedAt: '2026-10-31T10:00:07.000Z',
        prompts: ['Rename the endpoint please'],
        files: ['/etc/outside.conf', 'nb/explore.ipynb'],
        actions: [],
        lastReply: null,
        recap: false,
      },
    ]);
  });

  test('keeps the first 5 and the last 7 prompts, 300 chars each, files at 20', async () => {
    const dir = await tempDir();
    await mkdir(join(dir, 'proj'));
    const lines: string[] = [];
    for (let i = 0; i < 15; i++) {
      lines.push(
        line({
          type: 'user',
          timestamp: `2026-10-31T08:${String(i).padStart(2, '0')}:00.000Z`,
          message: { role: 'user', content: `prompt ${i} ${'x '.repeat(200)}` },
        }),
      );
    }
    const edits = Array.from({ length: 25 }, (_, i) => ({
      type: 'tool_use',
      id: `t${i}`,
      name: i % 2 === 0 ? 'Write' : 'MultiEdit',
      input: { file_path: `/work/app/src/f${i}.ts` },
    }));
    edits.push({
      type: 'tool_use',
      id: 'dup',
      name: 'Edit',
      input: { file_path: '/work/app/src/f0.ts' },
    });
    lines.push(
      line({
        type: 'assistant',
        timestamp: '2026-10-31T08:20:00.000Z',
        message: { role: 'assistant', content: edits },
      }),
    );
    await writeFile(join(dir, 'proj', 's1.jsonl'), `${lines.join('\n')}\n`);

    const [session] = await readSessions({ dir, since, until, env: {} });
    expect(session?.prompts).toHaveLength(12);
    for (const prompt of session?.prompts ?? []) expect(prompt.length).toBeLessThanOrEqual(300);
    expect(session?.prompts.map((p) => p.split(' ').slice(0, 2).join(' '))).toEqual([
      'prompt 0',
      'prompt 1',
      'prompt 2',
      'prompt 3',
      'prompt 4',
      'prompt 8',
      'prompt 9',
      'prompt 10',
      'prompt 11',
      'prompt 12',
      'prompt 13',
      'prompt 14',
    ]);
    expect(session?.title.length).toBe(120);
    expect(session?.title.startsWith('prompt 0 ')).toBe(true);
    expect(session?.files).toHaveLength(20);
    expect(new Set(session?.files).size).toBe(20);
    expect(session?.files[0]).toBe('src/f0.ts');
  });

  test('redacts secrets in prompts and titles', async () => {
    const sessions = await readSessions({ dir: join(fixtures, 'secrets'), since, until, env: {} });
    expect(sessions).toHaveLength(1);
    expect(sessions[0]?.prompts).toEqual(['Use key [redacted] to call the API']);
    expect(sessions[0]?.title).toBe('Rotate [redacted] token');

    const dir = await tempDir();
    await mkdir(join(dir, 'proj'));
    await writeFile(
      join(dir, 'proj', 's1.jsonl'),
      `${line({ type: 'user', message: { role: 'user', content: 'token AKIAABCDEFGHIJKLMNOP now' } })}\n`,
    );
    const [fallback] = await readSessions({ dir, since, until, env: {} });
    expect(fallback?.title).toBe('token [redacted] now');
  });

  test('keeps the real working directory and branch for Git and redacts the files', async () => {
    const dir = await tempDir();
    await mkdir(join(dir, 'proj'));
    const secret = 'q8Zx3kP0vLmN7wR2tYb9HcJ4sDfGa1eUoI5nQ';
    const lines = [
      line({
        type: 'user',
        cwd: `/work/${secret}`,
        gitBranch: 'feat/ghp_abcdefghijklmnopqrstuvwxyz0123',
        message: { role: 'user', content: 'ship it' },
      }),
      line({
        type: 'assistant',
        cwd: `/work/${secret}`,
        gitBranch: 'feat/ghp_abcdefghijklmnopqrstuvwxyz0123',
        message: {
          role: 'assistant',
          content: [
            {
              type: 'tool_use',
              id: 't1',
              name: 'Edit',
              input: { file_path: `/work/${secret}/src/${secret}.ts` },
            },
            {
              type: 'tool_use',
              id: 't2',
              name: 'Edit',
              input: { file_path: '/elsewhere/sk-abcdefghijklmnop1234' },
            },
          ],
        },
      }),
    ];
    await writeFile(join(dir, 'proj', 's1.jsonl'), `${lines.join('\n')}\n`);
    const [session] = await readSessions({ dir, since, until, env: {} });
    expect(session?.cwd).toBe(`/work/${secret}`);
    expect(session?.branch).toBe('feat/ghp_abcdefghijklmnopqrstuvwxyz0123');
    expect(session?.files).toEqual(['src/[redacted]', '/elsewhere/[redacted]']);
  });

  test('missing and malformed files', async () => {
    expect(
      await readSessions({ dir: join(fixtures, 'does-not-exist'), since, until, env: {} }),
    ).toEqual([]);

    const sessions = await readSessions({
      dir: join(fixtures, 'malformed'),
      since,
      until,
      env: {},
    });
    expect(sessions).toEqual([
      {
        id: 'e5',
        title: 'Write the release notes',
        cwd: '/home/dev/notes',
        branch: 'docs',
        startedAt: '2026-10-31T12:00:00.000Z',
        endedAt: '2026-10-31T12:02:00.000Z',
        prompts: ['Write the release notes'],
        files: [],
        actions: [],
        lastReply: null,
        recap: false,
      },
    ]);

    const dir = await tempDir();
    await writeFile(join(dir, 'stray.jsonl'), 'not a project dir');
    expect(await readSessions({ dir, since, until, env: {} })).toEqual([]);
  });

  test('skips interrupted markers', async () => {
    const dir = await tempDir();
    await mkdir(join(dir, 'proj'));
    const lines = [
      line({
        type: 'user',
        message: {
          role: 'user',
          content: [{ type: 'text', text: '[Request interrupted by user]' }],
        },
      }),
      line({
        type: 'user',
        timestamp: '2026-10-31T08:01:00.000Z',
        message: { role: 'user', content: '[Request interrupted by user for tool use]' },
      }),
      line({
        type: 'user',
        timestamp: '2026-10-31T08:02:00.000Z',
        message: { role: 'user', content: 'Ship the fix' },
      }),
    ];
    await writeFile(join(dir, 'proj', 's1.jsonl'), `${lines.join('\n')}\n`);
    const [session] = await readSessions({ dir, since, until, env: {} });
    expect(session?.prompts).toEqual(['Ship the fix']);
  });

  test('reads only the tail of large files', async () => {
    const dir = await tempDir();
    await mkdir(join(dir, 'proj'));
    const lines: string[] = [];
    for (let i = 0; i < 40; i++) {
      lines.push(
        line({
          type: 'user',
          timestamp: `2026-10-31T08:${String(i).padStart(2, '0')}:00.000Z`,
          message: { role: 'user', content: `prompt ${String(i).padStart(2, '0')}` },
        }),
      );
    }
    const body = `${lines.join('\n')}\n`;
    await writeFile(join(dir, 'proj', 's1.jsonl'), body);
    const lineBytes = Buffer.byteLength(`${lines[0]}\n`);
    const tailBytes = lineBytes * 3 + 10;

    const [whole] = await readSessions(
      { dir, since, until, env: {} },
      { maxWholeBytes: body.length, tailBytes },
    );
    expect(whole?.prompts[0]).toBe('prompt 00');

    const [tail] = await readSessions(
      { dir, since, until, env: {} },
      { maxWholeBytes: body.length - 1, tailBytes },
    );
    expect(tail?.prompts).toEqual(['prompt 37', 'prompt 38', 'prompt 39']);
    expect(tail?.startedAt).toBe('2026-10-31T08:37:00.000Z');
  });

  test('skips harness lines', async () => {
    const dir = await tempDir();
    await mkdir(join(dir, 'proj'));
    const texts = [
      '<bash-input>ls</bash-input>',
      '<bash-stdout>out</bash-stdout>',
      '<bash-stderr>err</bash-stderr>',
      '<task-notification>done</task-notification>',
      'This session is being continued from a previous conversation.',
      '<system-reminder>note</system-reminder><bash-input>pwd</bash-input>',
    ];
    const lines = texts.map((content, i) =>
      line({
        type: 'user',
        timestamp: `2026-10-31T08:0${i}:00.000Z`,
        message: { role: 'user', content },
      }),
    );
    lines.push(
      line({
        type: 'user',
        isCompactSummary: true,
        message: { role: 'user', content: 'Summary of the earlier conversation' },
      }),
      line({
        type: 'user',
        isVisibleInTranscriptOnly: true,
        message: { role: 'user', content: 'Transcript only text' },
      }),
      line({
        type: 'user',
        timestamp: '2026-10-31T08:08:00.000Z',
        message: {
          role: 'user',
          content: [
            { type: 'text', text: '<command-name>/review</command-name>' },
            { type: 'text', text: '<system-reminder>x</system-reminder> <local-command-stdout>y' },
            { type: 'text', text: 'Review the payment flow' },
          ],
        },
      }),
      line({
        type: 'user',
        timestamp: '2026-10-31T08:09:00.000Z',
        message: { role: 'user', content: 'Then deploy <system-reminder>never closed tail' },
      }),
    );
    await writeFile(join(dir, 'proj', 's1.jsonl'), `${lines.join('\n')}\n`);
    const [session] = await readSessions({ dir, since, until, env: {} });
    expect(session?.prompts).toEqual(['Review the payment flow', 'Then deploy']);
  });

  test('skips sidechain lines', async () => {
    const dir = await tempDir();
    await mkdir(join(dir, 'proj'));
    const lines = [
      line({ type: 'user', message: { role: 'user', content: 'Ship the login page' } }),
      line({
        type: 'user',
        isSidechain: true,
        timestamp: '2026-10-31T08:30:00.000Z',
        message: { role: 'user', content: 'Subagent brief about the login page' },
      }),
      line({
        type: 'assistant',
        isSidechain: true,
        timestamp: '2026-10-31T08:40:00.000Z',
        message: {
          role: 'assistant',
          content: [{ type: 'tool_use', name: 'Edit', input: { file_path: '/work/app/side.ts' } }],
        },
      }),
    ];
    await writeFile(join(dir, 'proj', 's1.jsonl'), `${lines.join('\n')}\n`);
    const [session] = await readSessions({ dir, since, until, env: {} });
    expect(session?.prompts).toEqual(['Ship the login page']);
    expect(session?.files).toEqual([]);
    expect(session?.endedAt).toBe('2026-10-31T08:00:00.000Z');
  });

  test('caps ai titles at 120 chars', async () => {
    const dir = await tempDir();
    await mkdir(join(dir, 'proj'));
    const lines = [
      line({ type: 'user', message: { role: 'user', content: 'hello' } }),
      JSON.stringify({ type: 'ai-title', aiTitle: 't'.repeat(200), sessionId: 's1' }),
    ];
    await writeFile(join(dir, 'proj', 's1.jsonl'), `${lines.join('\n')}\n`);
    const [session] = await readSessions({ dir, since, until, env: {} });
    expect(session?.title).toBe('t'.repeat(120));
  });

  test('redacts a secret straddling the prompt cut', async () => {
    const dir = await tempDir();
    await mkdir(join(dir, 'proj'));
    const secret = 'sk-abcdefghijklmnopqrstuvwxyz0123';
    const content = `${'x'.repeat(290)} ${secret} tail`;
    await writeFile(
      join(dir, 'proj', 's1.jsonl'),
      `${line({ type: 'user', message: { role: 'user', content } })}\n`,
    );
    const [session] = await readSessions({ dir, since, until, env: {} });
    const prompt = session?.prompts[0] ?? '';
    expect(prompt.length).toBe(300);
    expect(prompt).not.toContain('sk-');
    expect(prompt).not.toContain('abcdef');
    expect(prompt.endsWith(' [redacted')).toBe(true);
  });

  test('a HEAD majority gives a null branch', async () => {
    const dir = await tempDir();
    await mkdir(join(dir, 'proj'));
    const lines = [
      line({ type: 'user', gitBranch: 'HEAD', message: { role: 'user', content: 'one' } }),
      line({ type: 'assistant', gitBranch: 'HEAD', message: { role: 'assistant', content: [] } }),
      line({ type: 'assistant', gitBranch: 'feat/x', message: { role: 'assistant', content: [] } }),
    ];
    await writeFile(join(dir, 'proj', 's1.jsonl'), `${lines.join('\n')}\n`);
    const [session] = await readSessions({ dir, since, until, env: {} });
    expect(session?.branch).toBeNull();
  });

  test('reads a 2 MB single line quickly', async () => {
    const dir = await tempDir();
    await mkdir(join(dir, 'proj'));
    const big = line({
      type: 'assistant',
      message: {
        role: 'assistant',
        content: [{ type: 'text', text: 'y'.repeat(2 * 1024 * 1024) }],
      },
    });
    const prompt = line({
      type: 'user',
      timestamp: '2026-10-31T08:01:00.000Z',
      message: { role: 'user', content: 'after the big line' },
    });
    await writeFile(join(dir, 'proj', 's1.jsonl'), `${big}\n${prompt}\n`);
    const started = performance.now();
    const [session] = await readSessions({ dir, since, until, env: {} });
    expect(performance.now() - started).toBeLessThan(1000);
    expect(session?.prompts).toEqual(['after the big line']);
  });

  test('a tail larger than the file reads it whole', async () => {
    const dir = await tempDir();
    await mkdir(join(dir, 'proj'));
    const body = `${line({ type: 'user', message: { role: 'user', content: 'first' } })}\n${line({ type: 'user', timestamp: '2026-10-31T08:01:00.000Z', message: { role: 'user', content: 'second' } })}\n`;
    await writeFile(join(dir, 'proj', 's1.jsonl'), body);
    const [session] = await readSessions(
      { dir, since, until, env: {} },
      { maxWholeBytes: 10, tailBytes: body.length * 2 },
    );
    expect(session?.prompts).toEqual(['first', 'second']);
  });

  test('uses STANDCAST_CLAUDE_DIR when dir is not given', async () => {
    const sessions = await readSessions({
      since,
      until,
      env: { STANDCAST_CLAUDE_DIR: join(fixtures, 'basic') },
    });
    expect(sessions.map((s) => s.id)).toEqual(['a1']);
  });

  test('sessions off', async () => {
    expect(
      await readSessions({
        dir: join(fixtures, 'basic'),
        since,
        until,
        env: { STANDCAST_SESSIONS: 'off' },
      }),
    ).toEqual([]);
  });
  test('records actions with their result and the last reply', async () => {
    const dir = await tempDir();
    await mkdir(join(dir, 'proj'));
    const call = (id: string, name: string, input: Record<string, unknown>) => ({
      type: 'tool_use',
      id,
      name,
      input,
    });
    const result = (id: string, isError = false) => ({
      type: 'tool_result',
      tool_use_id: id,
      content: 'done',
      ...(isError ? { is_error: true } : {}),
    });
    const lines = [
      line({ type: 'user', message: { role: 'user', content: 'ship the login fix' } }),
      line({
        type: 'assistant',
        timestamp: '2026-10-31T08:01:00.000Z',
        message: {
          role: 'assistant',
          content: [
            call('a', 'Bash', { command: 'cd /work/app && git push origin feat/login' }),
            call('b', 'Bash', { command: 'git merge dev\ngit merge --abort' }),
            call('c', 'Bash', { command: 'gh pr create --base dev --title "Login"' }),
            call('d', 'Bash', {
              command: 'gh api repos/acme/app/pulls/1 -X PATCH -f state=closed',
            }),
            call('e', 'Bash', { command: 'curl -X POST https://api.acme.com/v1/reset' }),
            call('f', 'Bash', { command: 'git log --oneline' }),
            call('g', 'Skill', { skill: 'ship' }),
            call('h', 'mcp__claude_ai_Linear__save_issue', { id: 'ENG-1', state: 'Done' }),
            call('i', 'mcp__claude_ai_Linear__get_issue', { id: 'ENG-1' }),
            call('j', 'Bash', { command: 'cat <<EOF\ngit push is mentioned here\nEOF' }),
            call('k', 'Bash', { command: 'git show origin/dev:src/record-production-push.ts' }),
            call('l', 'Bash', { command: 'git log --oneline origin/dev..feat/merge-fix' }),
            call('m', 'Bash', { command: 'git -C /work/app -c user.name=x --no-pager push' }),
            call('n', 'Bash', { command: 'git push -u origin feat/login 2>&1 | tail -3' }),
            call('o', 'Bash', { command: 'git push origin feat/login || true' }),
            call('p', 'Bash', { command: 'git merge --abort' }),
            call('q', 'Bash', { command: 'gh pr merge 12 --auto --squash' }),
            call('r', 'Bash', { command: "gh api graphql -f query='mutation { closeIssue }'" }),
            call('s', 'Bash', { command: "gh api graphql -f query='query { viewer { login } }'" }),
            call('t', 'Bash', { command: 'gh api repos/acme/app/issues/1/comments -f body=hi' }),
            call('u', 'Bash', { command: 'gh api repos/acme/app/pulls -X GET -f state=open' }),
            call('v', 'Bash', { command: `curl -d '{"a":1}' https://api.acme.com/v1/jobs` }),
            call('w', 'Bash', { command: 'curl -s https://api.acme.com/v1/jobs' }),
            call('x', 'mcp__slack__slack_send_message', { text: 'hi' }),
            call('y', 'mcp__atlassian__createJiraIssue', { summary: 'x' }),
            call('z', 'mcp__blog__get_post', { id: 1 }),
            call('za', 'mcp__plugin_standcast_standcast__standcast_submit_daily', {}),
            call('zb', 'Bash', { command: 'git push origin feat/stale' }),
            call('zc', 'Bash', { command: 'git push origin feat/cart\n' }),
            call('zd', 'Bash', { command: 'git merge --no-commit --no-ff feat/login' }),
            call('ze', 'Bash', { command: 'git merge --squash feat/login' }),
            call('zf', 'Bash', { command: 'gh pr merge 12 --squash' }),
            call('zg', 'Bash', { command: 'curl -fsS -X POST https://api.acme.com/v1/deploy' }),
            call('zh', 'Bash', {
              command:
                "curl -X POST https://api.acme.com/v1/reset -d 'retry --fail later' # no --fail",
            }),
          ],
        },
      }),
      line({
        type: 'user',
        timestamp: '2026-10-31T08:02:00.000Z',
        message: {
          role: 'user',
          content: [
            result('a'),
            result('b', true),
            result('c'),
            result('e'),
            result('h'),
            result('f'),
            result('n'),
            result('o'),
            result('x'),
            result('zb', true),
            result('zc'),
            result('zd'),
            result('ze'),
            result('zf'),
            result('zg'),
            result('zh'),
          ],
        },
      }),
      line({
        type: 'assistant',
        timestamp: '2026-10-31T08:03:00.000Z',
        message: {
          role: 'assistant',
          content: [{ type: 'text', text: 'Pushed. The PR is open and waiting for review.' }],
        },
      }),
    ];
    await writeFile(join(dir, 'proj', 's1.jsonl'), `${lines.join('\n')}\n`);
    const [session] = await readSessions({ dir, since, until, env: {} });
    expect(session?.actions.map((a) => [a.kind, a.what, a.ok])).toEqual([
      ['push', 'git push origin feat/login', true],
      ['merge', 'git merge dev', null],
      ['pull_request', 'gh pr create --base dev --title "Login"', true],
      ['api', 'gh api repos/acme/app/pulls/1 -X PATCH -f state=closed', null],
      ['http', 'curl -X POST https://api.acme.com/v1/reset', null],
      ['skill', 'ship', null],
      ['tool', 'claude_ai_Linear__save_issue', true],
      ['push', 'git -C /work/app -c user.name=x --no-pager push', null],
      ['push', 'git push -u origin feat/login 2>&1 | tail -3', null],
      ['push', 'git push origin feat/login', null],
      ['api', "gh api graphql -f query='mutation { closeIssue }'", null],
      ['api', 'gh api repos/acme/app/issues/1/comments -f body=hi', null],
      ['http', `curl -d '{"a":1}' https://api.acme.com/v1/jobs`, null],
      ['tool', 'slack__slack_send_message', true],
      ['tool', 'atlassian__createJiraIssue', null],
      ['push', 'git push origin feat/stale', false],
      ['push', 'git push origin feat/cart', true],
      ['pull_request', 'gh pr merge 12 --squash', true],
      ['http', 'curl -fsS -X POST https://api.acme.com/v1/deploy', true],
      [
        'http',
        "curl -X POST https://api.acme.com/v1/reset -d 'retry --fail later' # no --fail",
        null,
      ],
    ]);
    expect(session?.actions[0]?.at).toBe('2026-10-31T08:01:00.000Z');
    expect(session?.lastReply).toBe('Pushed. The PR is open and waiting for review.');
    expect(session?.recap).toBe(false);
  });

  test('reads shell syntax before splitting and settling a command', async () => {
    const dir = await tempDir();
    await mkdir(join(dir, 'proj'));
    const longPush = `git push -o 'note=${'ship it '.repeat(300)}' origin`;
    const commands = [
      'echo "note; git push origin main"',
      "printf 'done\ngit push origin main\n'",
      'git commit -m "fix: a; b" && git push origin feat/login',
      "# it's ready\ngit push origin feat/release",
      "git push origin feat/draft 'unclosed",
      'echo $(false && git push origin main)',
      'echo `false && git push origin main`',
      'cat <(false && git push origin main)',
      'echo $(date; (false && git push origin main)',
      'cd /work/app && git push origin $(git branch --show-current)',
      'git commit -F - <<EOF\n| cache | api |\nEOF\ngit push origin feat/table',
      'gh pr create --title "Cache | API" --body x',
      'git push origin feat/bg & sleep 1',
      'git push origin feat/bare &',
      'git push origin main 2>&1',
      'cd repo && git push origin main &>/dev/null',
      'git push origin feat/fd >&2 <&3 &>>push.log',
      `${longPush} main --dry-run`,
      `${longPush} feat/long`,
    ];
    const lines = [
      line({ type: 'user', message: { role: 'user', content: 'ship it' } }),
      line({
        type: 'assistant',
        timestamp: '2026-10-31T08:01:00.000Z',
        message: {
          role: 'assistant',
          content: commands.map((command, i) => ({
            type: 'tool_use',
            id: `c${i}`,
            name: 'Bash',
            input: { command },
          })),
        },
      }),
      line({
        type: 'user',
        timestamp: '2026-10-31T08:02:00.000Z',
        message: {
          role: 'user',
          content: commands.map((_, i) => ({ type: 'tool_result', tool_use_id: `c${i}` })),
        },
      }),
    ];
    await writeFile(join(dir, 'proj', 's1.jsonl'), `${lines.join('\n')}\n`);
    const [session] = await readSessions({ dir, since, until, env: {} });
    expect(session?.actions.map((a) => [a.what, a.ok])).toEqual([
      ['git push origin feat/login', true],
      ['git push origin feat/release', true],
      ['git push origin $(git branch --show-current)', true],
      ['git push origin feat/table', true],
      ['gh pr create --title "Cache | API" --body x', true],
      ['git push origin feat/bg & sleep 1', null],
      ['git push origin feat/bare &', null],
      ['git push origin main 2>&1', true],
      ['git push origin main &>/dev/null', true],
      ['git push origin feat/fd >&2 <&3 &>>push.log', true],
      [longPush.slice(0, 120), true],
    ]);
  });

  test('action commands and the last reply are redacted', async () => {
    const dir = await tempDir();
    await mkdir(join(dir, 'proj'));
    const token = `ghp_${'a1B2'.repeat(9)}`;
    const lines = [
      line({ type: 'user', message: { role: 'user', content: 'call the api' } }),
      line({
        type: 'assistant',
        timestamp: '2026-10-31T08:01:00.000Z',
        message: {
          role: 'assistant',
          content: [
            {
              type: 'tool_use',
              id: 'a',
              name: 'Bash',
              input: { command: `curl -X POST -H "Authorization: Bearer ${token}" https://x.io` },
            },
            { type: 'text', text: `Used ${token}` },
          ],
        },
      }),
    ];
    await writeFile(join(dir, 'proj', 's1.jsonl'), `${lines.join('\n')}\n`);
    const [session] = await readSessions({ dir, since, until, env: {} });
    expect(session?.actions[0]?.what).not.toContain(token);
    expect(session?.lastReply).not.toContain(token);
  });

  test('a session that ran the daily is a recap and leaves out the prompts of the daily', async () => {
    const dir = await tempDir();
    await mkdir(join(dir, 'proj'));
    const submit = (id: string) =>
      line({
        type: 'assistant',
        message: {
          role: 'assistant',
          content: [
            {
              type: 'tool_use',
              id,
              name: 'mcp__plugin_standcast_standcast__standcast_submit_daily',
              input: { confirmed: true },
            },
          ],
        },
      });
    const submitted = (id: string, error?: string) =>
      line({
        type: 'user',
        message: {
          role: 'user',
          content: [
            {
              type: 'tool_result',
              tool_use_id: id,
              content: error ?? 'submitted',
              ...(error ? { is_error: true } : {}),
            },
          ],
        },
      });
    const lines = [
      line({
        type: 'user',
        message: {
          role: 'user',
          content:
            '<command-name>/standcast:daily</command-name>\n<command-message>daily</command-message>',
        },
      }),
      line({ type: 'user', message: { role: 'user', content: '1, 3 and the review' } }),
      submit('sub1'),
      submitted('sub1', 'invalid_input: item 2 looks like an email address'),
      line({ type: 'user', message: { role: 'user', content: 'drop the email from item 2' } }),
      submit('sub2'),
      submitted('sub2'),
      line({ type: 'user', message: { role: 'user', content: 'now fix the login bug' } }),
      line({
        sessionId: 's2',
        type: 'user',
        message: { role: 'user', content: 'prepare my standup' },
      }),
      line({
        sessionId: 's2',
        type: 'assistant',
        message: {
          role: 'assistant',
          content: [
            {
              type: 'tool_use',
              id: 'x',
              name: 'mcp__plugin_standcast_standcast__standcast_get_draft',
              input: {},
            },
          ],
        },
      }),
      line({ sessionId: 's3', type: 'user', message: { role: 'user', content: 'fix the bug' } }),
      line({
        sessionId: 's4',
        type: 'user',
        message: { role: 'user', content: '<command-name>/daily</command-name>' },
      }),
      line({
        sessionId: 's4',
        type: 'user',
        message: { role: 'user', content: 'skip it for now' },
      }),
      line({
        sessionId: 's4',
        type: 'assistant',
        message: {
          role: 'assistant',
          content: [
            {
              type: 'tool_use',
              id: 'e1',
              name: 'Edit',
              input: { file_path: '/work/app/src/a.ts', old_string: 'a', new_string: 'b' },
            },
          ],
        },
      }),
      line({ sessionId: 's4', type: 'user', message: { role: 'user', content: 'add the test' } }),
    ];
    await writeFile(join(dir, 'proj', 's1.jsonl'), `${lines.join('\n')}\n`);
    const sessions = await readSessions({ dir, since, until, env: {} });
    expect(sessions.map((s) => [s.id, s.recap])).toEqual([
      ['s1', true],
      ['s2', true],
      ['s3', false],
      ['s4', true],
    ]);
    expect(sessions.find((s) => s.id === 's1')?.prompts).toEqual(['now fix the login bug']);
    expect(sessions.find((s) => s.id === 's2')?.prompts).toEqual(['prepare my standup']);
    expect(sessions.find((s) => s.id === 's4')?.prompts).toEqual(['add the test']);
  });

  test('only the daily command envelope starts the daily, not text quoting it', async () => {
    const dir = await tempDir();
    await mkdir(join(dir, 'proj'));
    const quoted = 'Why does <command-name>/daily</command-name> hide the next prompt?';
    const user = (content: unknown, sessionId = 's1') =>
      line({ sessionId, type: 'user', message: { role: 'user', content } });
    const lines = [
      user(quoted),
      user([
        {
          type: 'text',
          text: '<system-reminder>Ran <command-name>/daily</command-name></system-reminder>',
        },
        { type: 'text', text: 'Rename the cache key' },
      ]),
      user(
        '<command-message>review</command-message>\n<command-name>/review</command-name>\n<command-args>see <command-name>/daily</command-name></command-args>',
      ),
      user('Then add a test'),
      user('Ship the login fix', 's2'),
      user(
        '<command-message>standcast:daily</command-message>\n<command-name>/standcast:daily</command-name>\n<command-args></command-args>',
        's2',
      ),
      user('2 and 3', 's2'),
    ];
    await writeFile(join(dir, 'proj', 's1.jsonl'), `${lines.join('\n')}\n`);
    const sessions = await readSessions({ dir, since, until, env: {} });
    expect(sessions.map((s) => [s.id, s.recap, s.prompts])).toEqual([
      ['s1', false, [quoted, 'Rename the cache key', 'Then add a test']],
      ['s2', true, ['Ship the login fix']],
    ]);
  });

  test('a daily submitted with the CLI ends the daily only when it succeeds', async () => {
    const dir = await tempDir();
    await mkdir(join(dir, 'proj'));
    const prompt = (content: string) => line({ type: 'user', message: { role: 'user', content } });
    const bash = (id: string, command: string) =>
      line({
        type: 'assistant',
        message: {
          role: 'assistant',
          content: [{ type: 'tool_use', id, name: 'Bash', input: { command } }],
        },
      });
    const done = (id: string, error?: string) =>
      line({
        type: 'user',
        message: {
          role: 'user',
          content: [
            {
              type: 'tool_result',
              tool_use_id: id,
              content: error ?? 'submitted',
              ...(error ? { is_error: true } : {}),
            },
          ],
        },
      });
    const snippet = (text: string) =>
      [
        `f="$(mktemp)"; trap 'rm -f "$f"' EXIT; cat > "$f" <<'STANDCAST_JSON'`,
        `{"org":"acme","yesterday":[{"text":"${text}"}],"today":[],"blockers":[],"support":[]}`,
        'STANDCAST_JSON',
        'standcast submit --file "$f"',
      ].join('\n');
    const daily = prompt(
      '<command-message>daily</command-message>\n<command-name>/daily</command-name>',
    );
    const lines = [
      prompt('Ship the login fix'),
      daily,
      prompt('2 and 4'),
      bash('c1', 'standcast submit --file daily.json'),
      done('c1', 'Exit code 4\nyesterday[0] looks like a phone number'),
      prompt('remove the phone number'),
      bash('c2', snippet('Shipped the login fix')),
      done('c2'),
      prompt('Investigate cache latency'),
      daily,
      bash('c3', 'standcast submit --file daily.json | tee submit.log'),
      done('c3'),
      bash('c3b', 'standcast submit --file daily.json &'),
      done('c3b'),
      prompt('send it in the foreground'),
      bash('c4', snippet('Investigated A | B')),
      done('c4'),
      prompt('Profile the cache'),
    ];
    await writeFile(join(dir, 'proj', 's1.jsonl'), `${lines.join('\n')}\n`);
    const [session] = await readSessions({ dir, since, until, env: {} });
    expect(session?.recap).toBe(true);
    expect(session?.prompts).toEqual([
      'Ship the login fix',
      'Investigate cache latency',
      'Profile the cache',
    ]);
  });
});
