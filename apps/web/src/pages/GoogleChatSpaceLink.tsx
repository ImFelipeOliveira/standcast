import { Card } from '../components/ui/card';
import { useT } from '../i18n';
import { Logo } from '../shell/Logo';
import { ThemeToggle } from '../shell/ThemeToggle';
import { NoInstallations } from './NoInstallations';

type Target = { kind: 'redirect'; to: string } | { kind: 'pick' } | { kind: 'none' };

const settingsUrl = (id: number, code: string) =>
  `/orgs/${id}/settings?link_code=${encodeURIComponent(code)}`;

export function spaceLinkTarget(installations: { id: number }[], code: string): Target {
  const [first] = installations;
  if (!code || !first) return { kind: 'none' };
  if (installations.length === 1) return { kind: 'redirect', to: settingsUrl(first.id, code) };
  return { kind: 'pick' };
}

export function GoogleChatSpaceLink({
  code,
  installations,
}: {
  code: string;
  installations: { id: number; owner: string }[];
}) {
  const t = useT();
  const target = spaceLinkTarget(installations, code);
  if (target.kind === 'none' && code) return <NoInstallations />;
  return (
    <main className="mx-auto box-border flex min-h-screen max-w-xl flex-col gap-6 px-4 py-10 text-sm leading-normal">
      <div className="flex items-center gap-2.5">
        <Logo />
        <ThemeToggle />
      </div>
      <Card className="items-start gap-4 p-6">
        {target.kind === 'pick' ? (
          <>
            <h1 className="m-0 font-bold text-[20px] leading-tight">{t('spaceLink.title')}</h1>
            <ul className="m-0 flex list-none flex-col gap-2 p-0">
              {installations.map((installation) => (
                <li key={installation.id}>
                  <a className="font-semibold" href={settingsUrl(installation.id, code)}>
                    {installation.owner}
                  </a>
                </li>
              ))}
            </ul>
          </>
        ) : (
          <p className="m-0 text-[15px] text-text2">{t('spaceLink.incomplete')}</p>
        )}
      </Card>
    </main>
  );
}
