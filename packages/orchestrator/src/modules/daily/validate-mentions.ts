import type { DailySubmission } from '@standcast/core';

export type MentionIssue = { path: (string | number)[]; message: string };

export function mentionIssues(
  daily: DailySubmission,
  allowed: ReadonlyMap<string, unknown>,
  author: string,
  complete = true,
): MentionIssue[] {
  const self = author.toLowerCase();
  const issues: MentionIssue[] = [];
  for (const field of ['blockers', 'support'] as const) {
    daily[field].forEach((item, index) => {
      item.mentions?.forEach((login, at) => {
        const path = [field, index, 'mentions', at];
        if (login === self) issues.push({ path, message: 'you cannot mention yourself' });
        else if (!allowed.has(login))
          issues.push({
            path,
            message: complete
              ? `${login} is not in a team of this organization`
              : `${login} could not be checked because GitHub did not list every team; try again later`,
          });
      });
    });
  }
  return issues;
}
