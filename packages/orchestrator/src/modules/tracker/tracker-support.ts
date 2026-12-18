import type { StandcastConfig } from '@standcast/core';
import type { Deps } from '../../deps';
import { logError } from '../../log-error';
import { resolveTeams } from '../../teams';

export async function configPeople(
  deps: Pick<Deps, 'github' | 'now'>,
  installationId: number,
  owner: string,
  config: StandcastConfig,
): Promise<Set<string>> {
  const teams = await resolveTeams(deps, installationId, owner, config);
  const people = new Set<string>();
  for (const team of teams) {
    for (const login of [...team.memberLogins, ...team.managerLogins])
      people.add(login.toLowerCase());
  }
  return people;
}

export class TrackerSupport {
  private people: Promise<Set<string>> | null = null;

  constructor(
    private readonly deps: Pick<Deps, 'github' | 'now'>,
    private readonly installationId: number,
    private readonly owner: string,
    private readonly config: StandcastConfig,
    private readonly label: string,
    private readonly isAuthError: (error: unknown) => boolean,
    private readonly invalidate: () => Promise<void>,
  ) {}

  resolvePeople(): Promise<Set<string>> {
    this.people ??= configPeople(this.deps, this.installationId, this.owner, this.config).catch(
      (error: unknown) => {
        this.people = null;
        throw error;
      },
    );
    return this.people;
  }

  async guard<T>(call: () => Promise<T>): Promise<T> {
    try {
      return await call();
    } catch (error) {
      if (this.isAuthError(error)) await this.invalidateQuietly();
      throw error;
    }
  }

  async invalidateQuietly(): Promise<void> {
    try {
      await this.invalidate();
    } catch (failure) {
      logError(`${this.label} connection invalidation failed`, failure, {
        installationId: String(this.installationId),
      });
    }
  }
}
