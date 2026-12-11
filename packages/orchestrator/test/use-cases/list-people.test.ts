import { describe, expect, test } from 'bun:test';
import { parseConfig } from '@standcast/core';
import { setMemberInstallations } from '@standcast/db';
import { db, useCleanDb } from '../../../db/test/setup';
import { createMembershipCheck, listPeople } from '../../src';
import { type FakeOptions, fakeDeps, INST, seedMember, seedOrg } from './fakes';

useCleanDb();

function twoTeams() {
  const parsed = parseConfig(`
teams:
  - name: Partner
    timezone: America/Sao_Paulo
    remind_at: "09:00"
    digest_at: "10:00"
    managers: [carol]
    members: [author, alice]
    chat: { provider: slack, channel: "#partner" }
  - name: Marketplace
    timezone: America/Sao_Paulo
    remind_at: "09:00"
    digest_at: "10:00"
    managers: [alice]
    members: [bruno-dev, alice]
    chat: { provider: slack, channel: "#market" }
`);
  if (!parsed.ok) throw new Error(JSON.stringify(parsed.errors));
  return parsed.config;
}

async function setup(opts: FakeOptions = {}) {
  await seedOrg(twoTeams());
  const member = await seedMember('author', 1);
  await setMemberInstallations(db, member.id, [INST]);
  const fake = fakeDeps(opts);
  fake.orgMembers.add('author');
  fake.users.set(1, 'author');
  return { member, deps: fake.deps, isMember: createMembershipCheck(fake.deps) };
}

describe('listPeople', () => {
  test('excludes the author, lists managers and orders teammates first', async () => {
    const { member, deps, isMember } = await setup({
      userNames: async () =>
        new Map([
          ['alice', 'Zed Alice'],
          ['carol', 'Bia Carol'],
          ['bruno-dev', 'Aaron'],
        ]),
    });
    const result = await listPeople(deps, isMember, member, 'acme');
    expect(result).toEqual({
      org: 'acme',
      people: [
        { login: 'carol', name: 'Bia Carol', teams: ['Partner'] },
        { login: 'alice', name: 'Zed Alice', teams: ['Partner', 'Marketplace'] },
        { login: 'bruno-dev', name: 'Aaron', teams: ['Marketplace'] },
      ],
    });
  });

  test('orders by login when there is no name, case-insensitive', async () => {
    const { member, deps, isMember } = await setup();
    const result = await listPeople(deps, isMember, member, 'acme');
    expect(result.people.map((p) => p.login)).toEqual(['alice', 'carol', 'bruno-dev']);
  });

  test('a failed name lookup gives null names', async () => {
    const { member, deps, isMember } = await setup({
      userNames: async () => {
        throw new Error('rate limited');
      },
    });
    const result = await listPeople(deps, isMember, member, 'acme');
    expect(result.people).toHaveLength(3);
    expect(result.people.every((p) => p.name === null)).toBe(true);
  });
});
