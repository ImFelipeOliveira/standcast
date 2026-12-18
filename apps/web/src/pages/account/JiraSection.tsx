import { useParams, useSearch } from '@tanstack/react-router';
import { apiUrl } from '../../api/client';
import { useMyLinks, useSession } from '../../api/queries';
import { Alert, AlertTitle } from '../../components/ui/alert';
import { Button } from '../../components/ui/button';
import { Card, CardDescription, CardTitle } from '../../components/ui/card';
import { useT } from '../../i18n';

export function JiraSection() {
  const t = useT();
  const session = useSession();
  const params = useParams({ strict: false }) as { installationId?: string | number };
  const search = useSearch({ strict: false }) as { linked?: unknown };
  const installations = session.data?.installations ?? [];
  const installation =
    installations.find((entry) => entry.id === Number(params.installationId)) ?? installations[0];
  const links = useMyLinks(installation?.owner ?? '', installation !== undefined);
  const jira = links.data?.tracker.find((link) => link.provider === 'jira');
  if (!installation || !jira) return null;
  const linked = jira.status === 'linked';
  return (
    <Card aria-labelledby="account-jira">
      <div className="flex flex-col gap-0.5">
        <CardTitle id="account-jira">{t('account.jira.title')}</CardTitle>
        <CardDescription>{t('account.jira.hint')}</CardDescription>
      </div>
      {search.linked === 'jira' ? (
        <Alert variant="info" role="status">
          <AlertTitle>{t('account.jira.justLinked')}</AlertTitle>
        </Alert>
      ) : null}
      <p className="m-0 text-[13px] text-text2">
        {linked ? t('account.jira.linked') : t('account.jira.notLinked')}
      </p>
      <Button asChild variant={linked ? 'outline' : 'default'} className="w-fit">
        <a href={`${apiUrl}/connect/jira/me?org=${encodeURIComponent(installation.owner)}`}>
          {linked ? t('account.jira.relink') : t('account.jira.link')}
        </a>
      </Button>
    </Card>
  );
}
