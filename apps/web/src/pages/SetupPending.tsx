import { useEffect } from 'react';
import { Button } from '../components/ui/button';
import { Card } from '../components/ui/card';
import { useT } from '../i18n';

export const SETUP_RETRY_MS = 3000;
export const SETUP_MAX_RETRIES = 20;

export function nextSetupUrl(installationId: number, retry: number): string | null {
  if (retry >= SETUP_MAX_RETRIES) return null;
  return `/setup?installation_id=${installationId}&resynced=1&retry=${retry + 1}`;
}

export function SetupPending({ installationId, retry }: { installationId: number; retry: number }) {
  const t = useT();
  const next = nextSetupUrl(installationId, retry);
  useEffect(() => {
    if (next === null) return;
    const timer = setTimeout(() => window.location.assign(next), SETUP_RETRY_MS);
    return () => clearTimeout(timer);
  }, [next]);
  return (
    <Card role="status" className="m-4 items-start">
      <h1 className="m-0 font-bold text-[17px]">{t('setup.pending.title')}</h1>
      <p className="m-0 text-text2">{t('setup.pending.body')}</p>
      {next !== null && <p className="m-0 text-text2">{t('setup.pending.checking')}</p>}
      <Button asChild variant="outline">
        <a href={`/setup?installation_id=${installationId}&resynced=1`}>
          {t('setup.pending.refresh')}
        </a>
      </Button>
    </Card>
  );
}
