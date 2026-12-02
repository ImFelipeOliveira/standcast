import { type Ctx, EXIT } from '../io';
import { linksPerOrg, requireCredentials } from '../session';

export async function whoami(ctx: Ctx): Promise<number> {
  const credentials = await requireCredentials(ctx);
  const { login, orgs } = credentials;
  const links = await linksPerOrg(credentials);
  ctx.io.stdout(`${JSON.stringify({ login, orgs, ...(links ? { links } : {}) })}\n`);
  return EXIT.ok;
}
