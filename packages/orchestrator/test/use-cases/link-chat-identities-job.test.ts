import { describe, expect, test } from 'bun:test';
import { ChatDeliveryError } from '@standcast/core';
import {
  getIdentities,
  saveConnection,
  setIdentity,
  setMemberInstallations,
  upsertMember,
} from '@standcast/db';
import { db, useCleanDb } from '../../../db/test/setup';
import {
  completeSlackConnect,
  createMembershipCheck,
  LINK_CHAT_IDENTITIES_JOB,
  linkInstallationChatIdentities,
  startSlackConnect,
} from '../../src';
import { config, fakeDeps, INST, seedMember, seedOrg } from './fakes';

useCleanDb();

const KEY = new Uint8Array(32).fill(7);
const connectSlack = () => saveConnection(db, INST, 'slack', 'T1', 'xoxb-1', KEY, 'Acme');

async function seedTeam(cfg = config('[alice, bob]')) {
  await seedOrg(cfg);
  const alice = await seedMember();
  const bob = await upsertMember(db, { githubUserId: 2, login: 'Bob', email: 'bob@acme.com' });
  await setMemberInstallations(db, alice.id, [INST]);
  await setMemberInstallations(db, bob.id, [INST]);
  return { alice, bob };
}

describe('connecting Slack', () => {
  test('connecting Slack enqueues the chat identity job', async () => {
    await seedOrg();
    const member = await seedMember();
    await setMemberInstallations(db, member.id, [INST]);
    const { deps, queue, roles } = fakeDeps();
    roles.set('alice', { role: 'admin', state: 'active' });
    const isMember = createMembershipCheck(deps);
    const { url } = await startSlackConnect(deps, isMember, member, {
      sessionToken: 'tok',
      installationId: INST,
    });
    await completeSlackConnect(deps, isMember, member, {
      sessionToken: 'tok',
      code: 'c',
      state: new URL(url).searchParams.get('state') ?? '',
    });
    expect(queue.enqueued).toContainEqual({
      name: LINK_CHAT_IDENTITIES_JOB,
      data: { installationId: INST },
    });
  });
});

describe('linkInstallationChatIdentities', () => {
  test('the job links members without a Slack identity by their stored email', async () => {
    await seedTeam();
    await connectSlack();
    const { deps } = fakeDeps();
    const emails: string[] = [];
    deps.chatFor = async () =>
      ({
        findUserByEmail: async (email: string) => {
          emails.push(email);
          return `U-${email}`;
        },
      }) as never;
    await linkInstallationChatIdentities(deps, INST);
    expect(emails.sort()).toEqual(['alice@acme.com', 'bob@acme.com']);
    expect([...(await getIdentities(db, INST, 'slack'))].sort()).toEqual([
      ['alice', 'U-alice@acme.com'],
      ['bob', 'U-bob@acme.com'],
    ]);
  });

  test('the job leaves linked members as they are and does not store overrides', async () => {
    const { alice } = await seedTeam(config('[alice, bob]', 'members:\n  Bob: { slack: U0BOB }'));
    await connectSlack();
    await setIdentity(db, INST, alice.id, 'slack', 'U0ALICE');
    const { deps } = fakeDeps();
    const emails: string[] = [];
    deps.chatFor = async () =>
      ({
        findUserByEmail: async (email: string) => {
          emails.push(email);
          return 'U9';
        },
      }) as never;
    await linkInstallationChatIdentities(deps, INST);
    expect(emails).toEqual([]);
    expect([...(await getIdentities(db, INST, 'slack'))]).toEqual([['alice', 'U0ALICE']]);
  });

  test('the job does nothing when Slack is not connected', async () => {
    await seedTeam();
    const { deps } = fakeDeps();
    await linkInstallationChatIdentities(deps, INST);
    expect((await getIdentities(db, INST, 'slack')).size).toBe(0);
  });

  test('a rate-limited lookup makes the job reject', async () => {
    await seedTeam();
    await connectSlack();
    const { deps } = fakeDeps();
    deps.chatFor = async () =>
      ({
        findUserByEmail: async () => {
          throw new ChatDeliveryError('ratelimited', 'slow down');
        },
      }) as never;
    await expect(linkInstallationChatIdentities(deps, INST)).rejects.toThrow('slow down');
  });

  test('a transient lookup failure links the others, then the retry links only the rest', async () => {
    await seedTeam();
    await connectSlack();
    const { deps } = fakeDeps();
    const emails: string[] = [];
    let attempt = 1;
    deps.chatFor = async () =>
      ({
        findUserByEmail: async (email: string) => {
          emails.push(email);
          if (email === 'alice@acme.com' && attempt === 1) {
            throw new ChatDeliveryError('request_failed', 'down');
          }
          return `U-${email}`;
        },
      }) as never;
    await expect(linkInstallationChatIdentities(deps, INST)).rejects.toThrow('down');
    expect([...(await getIdentities(db, INST, 'slack'))]).toEqual([['bob', 'U-bob@acme.com']]);
    attempt = 2;
    await linkInstallationChatIdentities(deps, INST);
    expect(emails.filter((email) => email === 'bob@acme.com')).toHaveLength(1);
    expect([...(await getIdentities(db, INST, 'slack'))].sort()).toEqual([
      ['alice', 'U-alice@acme.com'],
      ['bob', 'U-bob@acme.com'],
    ]);
  });

  test('a failed identity write links the others, then makes the job reject', async () => {
    await seedTeam();
    await connectSlack();
    const { deps } = fakeDeps();
    deps.chatFor = async () =>
      ({
        findUserByEmail: async (email: string) => (email === 'alice@acme.com' ? 'U\u0000' : 'U2'),
      }) as never;
    await expect(linkInstallationChatIdentities(deps, INST)).rejects.toThrow('member_identities');
    expect([...(await getIdentities(db, INST, 'slack'))]).toEqual([['bob', 'U2']]);
  });

  test('a permanent Slack error does not stop the next member or fail the job', async () => {
    await seedTeam();
    await connectSlack();
    const { deps } = fakeDeps();
    deps.chatFor = async () =>
      ({
        findUserByEmail: async (email: string) => {
          if (email === 'alice@acme.com') throw new ChatDeliveryError('account_inactive', 'gone');
          return 'U2';
        },
      }) as never;
    await linkInstallationChatIdentities(deps, INST);
    expect([...(await getIdentities(db, INST, 'slack'))]).toEqual([['bob', 'U2']]);
  });
});
