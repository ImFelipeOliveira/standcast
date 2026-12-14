import { afterEach, describe, expect, test } from 'bun:test';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { readCredentials } from '../src/credentials';
import type { Io } from '../src/io';
import { createMcpServer } from '../src/mcp/server';
import { makeIo } from './support';

const WAIT_MS = 50_000;
const ORGS = [{ installationId: 1, login: 'acme' }];
const MY_LINKS = { login: 'alice', teams: [], email: null, chat: [], tracker: [] };

const stoppers: { stop(close?: boolean): void }[] = [];
const clients: Client[] = [];

afterEach(async () => {
  for (const client of clients.splice(0)) await client.close();
  for (const server of stoppers.splice(0)) server.stop(true);
});

type GithubStep = (deviceCode: string) => Record<string, unknown>;

function fakeGithub(step: GithubStep, expiresIn = 900) {
  let codes = 0;
  const polls: string[] = [];
  const server = Bun.serve({
    port: 0,
    fetch: async (req): Promise<Response> => {
      const path = new URL(req.url).pathname;
      const form = new URLSearchParams(await req.text());
      if (path === '/login/device/code') {
        codes += 1;
        return Response.json({
          device_code: `dc${codes}`,
          user_code: `CODE-${codes}`,
          verification_uri: `http://localhost:${server.port}/login/device`,
          expires_in: expiresIn,
          interval: 1,
        });
      }
      polls.push(form.get('device_code') ?? '');
      return Response.json(step(form.get('device_code') ?? ''));
    },
  });
  stoppers.push(server);
  return { url: `http://localhost:${server.port}`, polls };
}

function fakeApi(orgs = ORGS, sessionStatus = 200) {
  const server = Bun.serve({
    port: 0,
    fetch: async (req) => {
      const path = new URL(req.url).pathname;
      if (path === '/v1/meta') return Response.json({ githubClientId: 'cid', supportEmail: 's@x' });
      if (path === '/v1/sessions') {
        if (sessionStatus !== 200) {
          return Response.json(
            { error: { code: 'unauthorized', message: 'GitHub token rejected' } },
            { status: sessionStatus },
          );
        }
        const body = (await req.json()) as { githubToken: string };
        return Response.json({ token: `sc_${body.githubToken}`, login: 'alice', orgs });
      }
      if (path === '/v1/me/links') return Response.json(MY_LINKS);
      return Response.json({}, { status: 404 });
    },
  });
  stoppers.push(server);
  return `http://localhost:${server.port}`;
}

const never = () => new Promise<void>(() => {});

async function setup(github: { url: string }, waitSleep: (ms: number) => Promise<void> = never) {
  const ctx = await makeIo({ STANDCAST_API_URL: fakeApi(), STANDCAST_GITHUB_URL: github.url });
  return connect(ctx, waitSleep);
}

async function connect(
  ctx: Awaited<ReturnType<typeof makeIo>>,
  waitSleep: (ms: number) => Promise<void>,
) {
  const io: Io = {
    ...ctx.io,
    sleep: (ms) => (ms === WAIT_MS ? waitSleep(ms) : Promise.resolve()),
  };
  const server = createMcpServer(io);
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
  const client = new Client({ name: 'test', version: '0.0.0' });
  await Promise.all([server.connect(serverTransport), client.connect(clientTransport)]);
  clients.push(client);
  return { client, ctx };
}

const call = (client: Client, name: string) => client.callTool({ name, arguments: {} });
const everything = (ctx: { out: string[]; err: string[] }, result: unknown) =>
  JSON.stringify(result) + ctx.out.join('') + ctx.err.join('');

describe('mcp sign-in tools', () => {
  test('login_start returns the code and opens github.com', async () => {
    const github = fakeGithub(() => ({ error: 'authorization_pending' }));
    const { client, ctx } = await setup(github);
    const result = await call(client, 'standcast_login_start');
    expect(result.isError).toBeFalsy();
    expect(result.structuredContent).toEqual({
      verificationUri: `${github.url}/login/device`,
      userCode: 'CODE-1',
      expiresIn: 900,
    });
    expect(ctx.opened).toEqual([`${github.url}/login/device`]);
  });

  test('login_finish signs in, writes credentials and returns login, orgs and links', async () => {
    const github = fakeGithub(() => ({ access_token: 'gho_user' }));
    const { client, ctx } = await setup(github);
    await call(client, 'standcast_login_start');
    const result = await call(client, 'standcast_login_finish');
    expect(result.structuredContent).toEqual({
      status: 'signed_in',
      login: 'alice',
      orgs: ORGS,
      links: [{ org: 'acme', links: MY_LINKS }],
    });
    expect((await readCredentials(ctx.io.env))?.token).toBe('sc_gho_user');
    expect(everything(ctx, result)).not.toContain('sc_gho_user');
    expect(everything(ctx, result)).not.toContain('gho_user');
  });

  test('login_finish returns pending while GitHub says authorization_pending after the wait', async () => {
    const github = fakeGithub(() => ({ error: 'authorization_pending' }), 5);
    const waits: number[] = [];
    const { client, ctx } = await setup(github, async (ms) => {
      waits.push(ms);
      while (github.polls.length < 2) await Bun.sleep(0);
    });
    await call(client, 'standcast_login_start');
    const result = await call(client, 'standcast_login_finish');
    expect(result.structuredContent).toEqual({ status: 'pending' });
    expect(waits).toEqual([WAIT_MS]);
    expect(await readCredentials(ctx.io.env)).toBeNull();
  });

  test('login_finish returns expired and denied without writing credentials', async () => {
    for (const error of ['expired_token', 'access_denied']) {
      const github = fakeGithub(() => ({ error }));
      const { client, ctx } = await setup(github);
      await call(client, 'standcast_login_start');
      const result = await call(client, 'standcast_login_finish');
      expect(result.structuredContent).toEqual({
        status: error === 'expired_token' ? 'expired' : 'denied',
      });
      expect(await readCredentials(ctx.io.env)).toBeNull();
      expect((await call(client, 'standcast_login_finish')).structuredContent).toEqual({
        status: 'none',
      });
    }
  });

  test('login_finish returns expired when the code ran out before GitHub answered', async () => {
    const github = fakeGithub(() => ({ error: 'authorization_pending' }), 3);
    const { client, ctx } = await setup(github);
    await call(client, 'standcast_login_start');
    const result = await call(client, 'standcast_login_finish');
    expect(result.structuredContent).toEqual({ status: 'expired' });
    expect(await readCredentials(ctx.io.env)).toBeNull();
  });

  test('login_finish reports any other device flow failure as an error', async () => {
    const github = fakeGithub(() => ({ error: 'unsupported_grant_type' }));
    const { client, ctx } = await setup(github);
    await call(client, 'standcast_login_start');
    const result = await call(client, 'standcast_login_finish');
    expect(result.isError).toBe(true);
    expect(JSON.stringify(result.content)).toContain('sign_in_failed');
    expect(await readCredentials(ctx.io.env)).toBeNull();
  });

  test('login_finish reports a rejected GitHub token as sign_in_failed, not not_logged_in', async () => {
    const github = fakeGithub(() => ({ access_token: 'gho_x' }));
    const ctx = await makeIo({
      STANDCAST_API_URL: fakeApi(ORGS, 401),
      STANDCAST_GITHUB_URL: github.url,
    });
    const { client } = await connect(ctx, never);
    await call(client, 'standcast_login_start');
    const result = await call(client, 'standcast_login_finish');
    expect(result.isError).toBe(true);
    expect(JSON.stringify(result.content)).toContain('sign_in_failed');
    expect(JSON.stringify(result.content)).not.toContain('not_logged_in');
    expect(await readCredentials(ctx.io.env)).toBeNull();
  });

  test('login_finish without login_start returns none', async () => {
    const { client } = await setup(fakeGithub(() => ({})));
    const result = await call(client, 'standcast_login_finish');
    expect(result.isError).toBeFalsy();
    expect(result.structuredContent).toEqual({ status: 'none' });
  });

  test('a second login_start replaces the first', async () => {
    const github = fakeGithub((deviceCode) =>
      deviceCode === 'dc2' ? { access_token: 'second' } : { error: 'authorization_pending' },
    );
    const { client, ctx } = await setup(github);
    await call(client, 'standcast_login_start');
    const second = await call(client, 'standcast_login_start');
    expect(second.structuredContent).toMatchObject({ userCode: 'CODE-2' });
    const result = await call(client, 'standcast_login_finish');
    expect(result.structuredContent).toMatchObject({ status: 'signed_in', login: 'alice' });
    expect((await readCredentials(ctx.io.env))?.token).toBe('sc_second');
  });

  test('a replaced sign-in stops polling and never writes credentials', async () => {
    let authorizeFirst = false;
    const github = fakeGithub((deviceCode) => {
      if (deviceCode === 'dc2') return { access_token: 'second' };
      return authorizeFirst ? { access_token: 'first' } : { error: 'authorization_pending' };
    });
    const { client, ctx } = await setup(github);
    await call(client, 'standcast_login_start');
    await call(client, 'standcast_login_start');
    const result = await call(client, 'standcast_login_finish');
    expect(result.structuredContent).toMatchObject({ status: 'signed_in' });
    const firstPolls = () => github.polls.filter((code) => code === 'dc1').length;
    const before = firstPolls();
    authorizeFirst = true;
    for (let i = 0; i < 50; i++) await Bun.sleep(0);
    expect(firstPolls()).toBe(before);
    expect((await readCredentials(ctx.io.env))?.token).toBe('sc_second');
  });

  test('sign-in with no orgs returns signed_in with empty orgs and links', async () => {
    const github = fakeGithub(() => ({ access_token: 'gho_user' }));
    const ctx = await makeIo({ STANDCAST_API_URL: fakeApi([]), STANDCAST_GITHUB_URL: github.url });
    const { client } = await connect(ctx, never);
    await call(client, 'standcast_login_start');
    const result = await call(client, 'standcast_login_finish');
    expect(result.structuredContent).toEqual({
      status: 'signed_in',
      login: 'alice',
      orgs: [],
      links: [],
    });
  });

  test('both tools are annotated as not read-only and not destructive', async () => {
    const { client } = await setup(fakeGithub(() => ({})));
    const { tools } = await client.listTools();
    for (const name of ['standcast_login_start', 'standcast_login_finish']) {
      expect(tools.find((tool) => tool.name === name)?.annotations).toMatchObject({
        readOnlyHint: false,
        destructiveHint: false,
      });
    }
  });
});
