import { t } from '@standcast/core';
import { type Ctx, EXIT } from '../io';
import { requireBoundCredentials, resolveOrg } from '../session';
import { isLocalHost } from '../url';

export async function link(ctx: Ctx): Promise<number> {
  const { io, lang } = ctx;
  const args = ctx.args ?? [];
  if (args.length !== 1 || args[0] !== 'jira') {
    io.stderr(`${t(lang, 'cli.link.unknown')}\n`);
    return EXIT.error;
  }
  const { credentials, apiUrl } = await requireBoundCredentials(ctx);
  const org = resolveOrg(ctx, credentials);
  const url = `${apiUrl.replace(/\/+$/, '')}/connect/jira/me?org=${encodeURIComponent(org)}`;
  io.stdout(`${t(lang, 'cli.link.open', { url })}\n`);
  const { protocol, hostname } = new URL(url);
  if (protocol === 'https:' || (protocol === 'http:' && isLocalHost(hostname))) io.openBrowser(url);
  return EXIT.ok;
}
