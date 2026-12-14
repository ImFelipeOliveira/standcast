import { describe, expect, test } from 'bun:test';
import {
  getIdentities,
  listMemberInstallations,
  resolveSession,
  saveConnection,
  upsertInstallation,
} from '@standcast/db';
import { ChatDeliveryError } from '@standcast/slack';
import { db, useCleanDb } from '../../../db/test/setup';
import { DomainError, endSession, startSession } from '../../src';
import { fakeDeps, INST, seedOrg } from './fakes';

useCleanDb();

describe('startSession', () => {
  test('creates member, keeps known installations and links slack', async () => {
    await seedOrg();
    await saveConnection(db, INST, 'slack', 'T1', 'xoxb-1', new Uint8Array(32).fill(7), 'Acme');
    const { deps } = fakeDeps();
    const result = await startSession(deps, { githubToken: 'gho_x' });
    expect(result.token.startsWith('sc_')).toBe(true);
    expect(result.login).toBe('Alice');
    expect(result.orgs).toEqual([{ installationId: INST, login: 'acme' }]);
    const member = await resolveSession(db, result.token, 'cli');
    expect(member?.githubUserId).toBe(1);
    expect(
      (await listMemberInstallations(db, member?.id ?? '')).map((i) => i.installationId),
    ).toEqual([INST]);
    expect((await getIdentities(db, INST, 'slack')).get('alice')).toBe('U9');
  });

  test('a login with only jira connected enqueues the link job', async () => {
    await seedOrg();
    await saveConnection(
      db,
      INST,
      'jira',
      'cloud-1',
      '{}',
      new Uint8Array(32).fill(7),
      'Acme',
      'acme.atlassian.net',
    );
    const { deps, queue } = fakeDeps();
    await startSession(deps, { githubToken: 'gho_x' });
    expect(queue.enqueued.filter((j) => j.name === 'link-tracker-identity')).toHaveLength(1);
  });

  test('stores every verified email and replaces them on the next sign in', async () => {
    await seedOrg();
    const first = fakeDeps({ verifiedEmails: ['alice@acme.com', ' Alice@Work.IO '] });
    const result = await startSession(first.deps, { githubToken: 'gho_x' });
    const member = await resolveSession(db, result.token, 'cli');
    expect(member?.verifiedEmails).toEqual(['alice@acme.com', 'alice@work.io']);
    const second = fakeDeps({ verifiedEmails: ['alice@acme.com'] });
    const again = await startSession(second.deps, { githubToken: 'gho_x' });
    expect((await resolveSession(db, again.token, 'cli'))?.verifiedEmails).toEqual([
      'alice@acme.com',
    ]);
  });

  test('keeps the stored verified emails when GitHub lists too many to read', async () => {
    await seedOrg();
    const first = fakeDeps({ verifiedEmails: ['alice@acme.com', 'alice@work.io'] });
    await startSession(first.deps, { githubToken: 'gho_x' });
    const truncated = fakeDeps({ verifiedEmails: null });
    const again = await startSession(truncated.deps, { githubToken: 'gho_x' });
    expect((await resolveSession(db, again.token, 'cli'))?.verifiedEmails).toEqual([
      'alice@acme.com',
      'alice@work.io',
    ]);
  });

  test('links personal account installations only to their owner', async () => {
    await seedOrg();
    await upsertInstallation(db, {
      id: 21,
      accountLogin: 'bob',
      accountType: 'User',
      accountId: 2,
    });
    await upsertInstallation(db, {
      id: 22,
      accountLogin: 'Alice',
      accountType: 'User',
      accountId: 1,
    });
    const { deps } = fakeDeps({ installationIds: [INST, 21, 22] });
    const result = await startSession(deps, { githubToken: 'gho_x' });
    expect(result.orgs).toEqual([
      { installationId: INST, login: 'acme' },
      { installationId: 22, login: 'Alice' },
    ]);
    const member = await resolveSession(db, result.token, 'cli');
    expect(
      (await listMemberInstallations(db, member?.id ?? '')).map((i) => i.installationId),
    ).toEqual([INST, 22]);
  });

  test('maps github 401 and 403 to unauthorized', async () => {
    for (const status of [401, 403]) {
      const { deps } = fakeDeps({ profileError: Object.assign(new Error('bad'), { status }) });
      const error = await startSession(deps, { githubToken: 'gho_x' }).catch((e: unknown) => e);
      expect(error).toBeInstanceOf(DomainError);
      expect((error as DomainError).code).toBe('unauthorized');
    }
  });

  test('other github failures propagate', async () => {
    const boom = Object.assign(new Error('boom'), { status: 500 });
    const { deps } = fakeDeps({ profileError: boom });
    expect(await startSession(deps, { githubToken: 'gho_x' }).catch((e: unknown) => e)).toBe(boom);
  });

  test('slack failure is tolerated', async () => {
    await seedOrg();
    const { deps } = fakeDeps({
      findUserError: new ChatDeliveryError('token_revoked', 'revoked'),
    });
    const result = await startSession(deps, { githubToken: 'gho_x' });
    expect(result.orgs).toHaveLength(1);
    expect((await getIdentities(db, INST, 'slack')).size).toBe(0);
  });
});

describe('endSession', () => {
  test('revokes the session token', async () => {
    await seedOrg();
    const { deps } = fakeDeps();
    const { token } = await startSession(deps, { githubToken: 'gho_x' });
    await endSession(deps, token);
    expect(await resolveSession(db, token, 'cli')).toBeNull();
  });
});
