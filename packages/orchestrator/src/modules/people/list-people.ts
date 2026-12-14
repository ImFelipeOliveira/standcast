import type { MemberRow } from '@standcast/db';
import type { Deps } from '../../deps';
import { logError } from '../../log-error';
import { resolveTeamsWithNotices } from '../../teams';
import { type MembershipCheck, type OrgContext, resolveOrgContext } from '../access/org-context';

export type PickablePerson = { login: string; name: string | null; teams: string[] };
export type PeopleList = { org: string; people: PickablePerson[] };

export type Pickable = { people: Map<string, string[]>; complete: boolean };

const INCOMPLETE = new Set(['truncated', 'managers_truncated', 'managers_unavailable']);

export async function pickablePeople(deps: Deps, ctx: OrgContext): Promise<Pickable> {
  const { teams, notices } = await resolveTeamsWithNotices(
    deps,
    ctx.installationId,
    ctx.owner,
    ctx.config,
  );
  const author = ctx.member.login.toLowerCase();
  const people = new Map<string, string[]>();
  for (const team of teams) {
    const logins = new Set(
      [...team.memberLogins, ...team.managerLogins].map((l) => l.toLowerCase()),
    );
    for (const login of logins) {
      if (login === author) continue;
      people.set(login, [...(people.get(login) ?? []), team.name]);
    }
  }
  return { people, complete: !notices.some((notice) => INCOMPLETE.has(notice.kind)) };
}

export async function listPeople(
  deps: Deps,
  isMember: MembershipCheck,
  member: MemberRow,
  org: string | undefined,
): Promise<PeopleList> {
  const ctx = await resolveOrgContext(deps, isMember, member, org);
  const { people: pickable } = await pickablePeople(deps, ctx);
  let names = new Map<string, string>();
  try {
    names = await deps.github.listUserNames(
      await deps.github.installationOctokit(ctx.installationId),
      [...pickable.keys()],
    );
  } catch (error) {
    logError('people names lookup failed', error, { org: ctx.owner });
  }
  const mine = new Set(ctx.mine.map((t) => t.name));
  const people = [...pickable].map(([login, teams]) => ({
    login,
    name: names.get(login) ?? null,
    teams,
    shared: teams.some((t) => mine.has(t)),
  }));
  people.sort(
    (a, b) =>
      Number(b.shared) - Number(a.shared) ||
      (a.name ?? a.login).toLowerCase().localeCompare((b.name ?? b.login).toLowerCase()),
  );
  return {
    org: ctx.owner,
    people: people.map(({ login, name, teams }) => ({ login, name, teams })),
  };
}
