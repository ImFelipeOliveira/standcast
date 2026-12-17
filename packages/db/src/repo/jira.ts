import { and, eq, inArray, isNull, lt, lte, ne, or, sql } from 'drizzle-orm';
import type { Db } from '../client';
import { decryptSecret, encryptSecret } from '../crypto';
import {
  connections,
  installations,
  memberIdentities,
  members,
  type Provider,
  pendingConnections,
} from '../schema';

export type IdentitySource = 'email' | 'self';
export type SiteChoice = { cloudId: string; name: string; host: string };
export type JiraWrite = 'written' | 'kept' | 'taken' | 'not_connected';

const jiraIdentities = (installationId: number) =>
  and(eq(memberIdentities.installationId, installationId), eq(memberIdentities.provider, 'jira'));

export async function writeJiraIdentity(
  db: Db,
  input: { installationId: number; memberId: string; accountId: string; source: IdentitySource },
): Promise<JiraWrite> {
  const { installationId, memberId, accountId, source } = input;
  return db.transaction(async (tx) => {
    const [connection] = await tx
      .select({ invalidatedAt: connections.invalidatedAt })
      .from(connections)
      .where(and(eq(connections.installationId, installationId), eq(connections.provider, 'jira')))
      .for('share');
    if (!connection || connection.invalidatedAt) return 'not_connected';
    await tx.execute(
      sql`select pg_advisory_xact_lock(hashtext(${`identity:${installationId}:jira:${accountId}`}))`,
    );
    const [holder] = await tx
      .select({ memberId: memberIdentities.memberId })
      .from(memberIdentities)
      .where(
        and(
          jiraIdentities(installationId),
          eq(memberIdentities.externalId, accountId),
          ne(memberIdentities.memberId, memberId),
        ),
      );
    if (holder) return 'taken';
    const written = await tx
      .insert(memberIdentities)
      .values({ installationId, memberId, provider: 'jira', externalId: accountId, source })
      .onConflictDoUpdate({
        target: [
          memberIdentities.installationId,
          memberIdentities.memberId,
          memberIdentities.provider,
        ],
        set: { externalId: accountId, source, updatedAt: sql`now()` },
        setWhere:
          source === 'email' ? sql`${memberIdentities.source} is distinct from 'self'` : undefined,
      })
      .returning({ memberId: memberIdentities.memberId });
    return written.length > 0 ? 'written' : 'kept';
  });
}

export async function clearJiraEmailIdentity(
  db: Db,
  installationId: number,
  memberId: string,
): Promise<void> {
  await db
    .delete(memberIdentities)
    .where(
      and(
        jiraIdentities(installationId),
        eq(memberIdentities.memberId, memberId),
        eq(memberIdentities.source, 'email'),
      ),
    );
}

export async function listJiraIdentities(
  db: Db,
  installationId: number,
): Promise<
  {
    memberId: string;
    login: string;
    accountId: string;
    source: IdentitySource | null;
    updatedAt: Date;
  }[]
> {
  return db
    .select({
      memberId: memberIdentities.memberId,
      login: members.login,
      accountId: memberIdentities.externalId,
      source: memberIdentities.source,
      updatedAt: memberIdentities.updatedAt,
    })
    .from(memberIdentities)
    .innerJoin(members, eq(members.id, memberIdentities.memberId))
    .where(jiraIdentities(installationId))
    .orderBy(members.login);
}

export async function deleteJiraIdentitiesByAccount(
  db: Db,
  installationId: number,
  accountIds: string[],
): Promise<number> {
  if (accountIds.length === 0) return 0;
  const deleted = await db
    .delete(memberIdentities)
    .where(and(jiraIdentities(installationId), inArray(memberIdentities.externalId, accountIds)))
    .returning({ memberId: memberIdentities.memberId });
  return deleted.length;
}

export async function deleteJiraConnection(db: Db, installationId: number): Promise<void> {
  const connection = and(
    eq(connections.installationId, installationId),
    eq(connections.provider, 'jira'),
  );
  await db.transaction(async (tx) => {
    await tx
      .select({ installationId: connections.installationId })
      .from(connections)
      .where(connection)
      .for('update');
    await tx.delete(memberIdentities).where(jiraIdentities(installationId));
    await tx
      .delete(pendingConnections)
      .where(
        and(
          eq(pendingConnections.installationId, installationId),
          eq(pendingConnections.provider, 'jira'),
        ),
      );
    await tx.delete(connections).where(connection);
  });
}

export async function deleteIdentitiesOfInvalidConnections(
  db: Db,
  provider: Provider,
  invalidBefore: Date,
): Promise<number> {
  const deleted = await db
    .delete(memberIdentities)
    .where(
      and(
        eq(memberIdentities.provider, provider),
        inArray(
          memberIdentities.installationId,
          db
            .select({ id: connections.installationId })
            .from(connections)
            .where(
              and(eq(connections.provider, provider), lt(connections.invalidatedAt, invalidBefore)),
            ),
        ),
      ),
    )
    .returning({ memberId: memberIdentities.memberId });
  return deleted.length;
}

export async function removeJiraOverrides(
  db: Db,
  installationId: number,
  accountIds: string[],
): Promise<string[]> {
  if (accountIds.length === 0) return [];
  return db.transaction(async (tx) => {
    const [row] = await tx
      .select({ config: installations.config })
      .from(installations)
      .where(eq(installations.id, installationId))
      .for('update');
    const config = row?.config;
    if (!config) return [];
    const affected: string[] = [];
    const next = {
      ...config,
      members: Object.fromEntries(
        Object.entries(config.members).map(([login, overrides]) => {
          if (overrides.jira === undefined || !accountIds.includes(overrides.jira)) {
            return [login, overrides];
          }
          affected.push(login.toLowerCase());
          const { jira: _jira, ...rest } = overrides;
          return [login, rest];
        }),
      ),
    };
    if (affected.length > 0) {
      await tx
        .update(installations)
        .set({ config: next })
        .where(eq(installations.id, installationId));
    }
    return affected;
  });
}

export async function savePendingConnection(
  db: Db,
  input: {
    installationId: number;
    provider: Provider;
    secret: string;
    choices: SiteChoice[];
    expiresAt: Date;
  },
  key: Uint8Array,
): Promise<void> {
  const values = {
    secretCiphertext: encryptSecret(input.secret, key),
    choices: input.choices,
    expiresAt: input.expiresAt,
    createdAt: sql`now()`,
  };
  await db
    .insert(pendingConnections)
    .values({ installationId: input.installationId, provider: input.provider, ...values })
    .onConflictDoUpdate({
      target: [pendingConnections.installationId, pendingConnections.provider],
      set: values,
    });
}

export async function getPendingConnection(
  db: Db,
  installationId: number,
  provider: Provider,
  key: Uint8Array,
  now: Date,
): Promise<{ secret: string; choices: SiteChoice[] } | null> {
  const [row] = await db
    .select()
    .from(pendingConnections)
    .where(
      and(
        eq(pendingConnections.installationId, installationId),
        eq(pendingConnections.provider, provider),
      ),
    );
  if (!row || row.expiresAt <= now) return null;
  return { secret: decryptSecret(row.secretCiphertext, key), choices: row.choices };
}

export async function deletePendingConnection(
  db: Db,
  installationId: number,
  provider: Provider,
): Promise<void> {
  await db
    .delete(pendingConnections)
    .where(
      and(
        eq(pendingConnections.installationId, installationId),
        eq(pendingConnections.provider, provider),
      ),
    );
}

export async function pruneExpiredPendingConnections(db: Db, now: Date): Promise<number> {
  const deleted = await db
    .delete(pendingConnections)
    .where(lte(pendingConnections.expiresAt, now))
    .returning({ installationId: pendingConnections.installationId });
  return deleted.length;
}

export async function listConnectionsDueForReport(
  db: Db,
  provider: Provider,
  now: Date,
): Promise<number[]> {
  const rows = await db
    .select({ installationId: connections.installationId })
    .from(connections)
    .where(
      and(
        eq(connections.provider, provider),
        isNull(connections.invalidatedAt),
        or(isNull(connections.reportDueAt), lte(connections.reportDueAt, now)),
      ),
    )
    .orderBy(connections.installationId);
  return rows.map((row) => row.installationId);
}

export async function setReportDueAt(
  db: Db,
  installationId: number,
  provider: Provider,
  at: Date,
): Promise<void> {
  await db
    .update(connections)
    .set({ reportDueAt: at })
    .where(and(eq(connections.installationId, installationId), eq(connections.provider, provider)));
}
