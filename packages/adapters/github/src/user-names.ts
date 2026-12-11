import type { Octokit } from '@octokit/core';
import { queryGraphql } from './graphql';

const BATCH_SIZE = 100;

type UserNode = { login: string; name: string | null } | null;

function chunk<T>(items: T[], size: number): T[][] {
  const chunks: T[][] = [];
  for (let i = 0; i < items.length; i += size) chunks.push(items.slice(i, i + size));
  return chunks;
}

export async function listUserNames(
  octokit: Octokit,
  logins: string[],
): Promise<Map<string, string>> {
  const names = new Map<string, string>();
  for (const batch of chunk(logins, BATCH_SIZE)) {
    const declarations = batch.map((_, i) => `$l${i}: String!`).join(', ');
    const fields = batch.map((_, i) => `u${i}: user(login: $l${i}) { login name }`).join('\n');
    const variables = Object.fromEntries(batch.map((login, i) => [`l${i}`, login]));
    const { data } = await queryGraphql<Record<string, UserNode>>(
      octokit,
      `query(${declarations}) {\n${fields}\n}`,
      variables,
    );
    for (const user of Object.values(data)) {
      const name = user?.name?.trim();
      if (user && name) names.set(user.login.toLowerCase(), name);
    }
  }
  return names;
}
