import type { SetupStatus } from '@standcast/orchestrator';
import type { Lang } from '../../i18n';

export type TemplateChat = { provider: 'slack' | 'google-chat'; channel: string };

export function browserTimezone(): string {
  try {
    const timeZone = Intl.DateTimeFormat().resolvedOptions().timeZone;
    if (!timeZone) return 'UTC';
    new Intl.DateTimeFormat('en', { timeZone });
    return timeZone;
  } catch {
    return 'UTC';
  }
}

export function templateChat(status: SetupStatus): TemplateChat {
  const space = status.googleChat.available ? status.googleChat.spaces[0] : undefined;
  return !status.slack.connected && space
    ? { provider: 'google-chat', channel: space.name }
    : { provider: 'slack', channel: '#daily' };
}

export function standcastYmlTemplate(input: {
  login: string;
  teamName: string;
  lang: Lang;
  timezone: string;
  chat: TemplateChat;
}): string {
  const { login, teamName, lang, timezone, chat } = input;
  return `teams:
  - name: ${teamName}
    language: ${lang}
    timezone: ${timezone}
    remind_at: "09:00"
    digest_at: "10:00"
    managers: [${login}]
    members: [${login}]
    chat:
      provider: ${chat.provider}
      channel: "${chat.channel}"
`;
}
