import { parseLinearIssueUrl } from './linear-ref';

export type TrackerProvider = 'linear' | 'jira';
export type ParsedCard = {
  provider: TrackerProvider;
  workspace: string;
  identifier: string;
  url: string;
};

const JIRA_HOST = /^[a-z0-9][a-z0-9-]*\.atlassian\.net$/;
const JIRA_KEY = /^[A-Za-z][A-Za-z0-9_]+-\d+$/;

export function jiraIssueUrl(host: string, key: string): string {
  return `https://${host}/browse/${key}`;
}

function jiraKey(url: URL): string | null {
  const segments = url.pathname.split('/').filter(Boolean);
  const candidates = [
    segments[0] === 'browse' ? segments[1] : undefined,
    segments[0] === 'jira' ? segments[segments.length - 1] : undefined,
    url.searchParams.get('selectedIssue') ?? undefined,
  ];
  const key = candidates.find((candidate) => candidate && JIRA_KEY.test(candidate));
  return key ? key.toUpperCase() : null;
}

export function parseCardUrl(url: string): ParsedCard | null {
  const trimmed = url.trim();
  const linear = parseLinearIssueUrl(trimmed);
  if (linear) return { provider: 'linear', ...linear, url: trimmed };
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return null;
  }
  const host = parsed.hostname.toLowerCase();
  if (parsed.protocol !== 'https:' || !JIRA_HOST.test(host)) return null;
  const key = jiraKey(parsed);
  if (!key) return null;
  return { provider: 'jira', workspace: host, identifier: key, url: jiraIssueUrl(host, key) };
}
