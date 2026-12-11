import { getPeople } from '../api';
import { type Ctx, EXIT } from '../io';
import { requireBoundCredentials, resolveOrg } from '../session';

export async function people(ctx: Ctx): Promise<number> {
  const { credentials, apiUrl } = await requireBoundCredentials(ctx);
  const org = resolveOrg(ctx, credentials);
  ctx.io.stdout(`${JSON.stringify(await getPeople(apiUrl, credentials.token, org))}\n`);
  return EXIT.ok;
}
