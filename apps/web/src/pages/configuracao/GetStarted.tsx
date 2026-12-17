import type { SetupStatus } from '@standcast/orchestrator';
import { type ReactNode, useState } from 'react';
import { Badge } from '../../components/ui/badge';
import { Button } from '../../components/ui/button';
import { Card, CardTitle } from '../../components/ui/card';
import { type MessageKey, useLang, useT } from '../../i18n';
import { DOCS_URL } from '../../lib/links';
import { copyText } from '../history/export';
import { ConfigAction } from './ConfigFile';
import { connectUrl } from './Connections';
import {
  jiraState,
  linearState,
  nextStep,
  type SetupStep,
  type SetupStepId,
  setupSteps,
} from './setup-steps';

const hiddenKey = (installationId: number) => `standcast.getStarted.hidden.${installationId}`;

export function readHidden(installationId: number): boolean {
  try {
    return localStorage.getItem(hiddenKey(installationId)) === '1';
  } catch {
    return false;
  }
}

function storeHidden(installationId: number) {
  try {
    localStorage.setItem(hiddenKey(installationId), '1');
  } catch {}
}

function LinkButton({
  href,
  primary,
  children,
}: {
  href: string;
  primary?: boolean;
  children: ReactNode;
}) {
  return (
    <Button asChild variant={primary ? 'default' : 'outline'}>
      <a href={href}>{children}</a>
    </Button>
  );
}

function MemberGuide({ installationId, admin }: { installationId: number; admin: boolean }) {
  const t = useT();
  const lang = useLang();
  const [copy, setCopy] = useState<'idle' | 'copied' | 'failed'>('idle');
  const url = `${DOCS_URL}${lang === 'pt-BR' ? '/pt-BR' : ''}/members/getting-started`;
  return (
    <div className="flex flex-wrap items-center gap-2">
      <a
        className="break-all text-[13px] text-accent-text underline underline-offset-[3px]"
        href={url}
      >
        {url}
      </a>
      <Button
        type="button"
        variant="outline"
        onClick={async () =>
          setCopy((await copyText(navigator.clipboard, url)) ? 'copied' : 'failed')
        }
      >
        {copy === 'copied' ? t('setup.start.team.copied') : t('setup.start.team.copy')}
      </Button>
      {admin ? (
        <LinkButton href={`/orgs/${installationId}/settings/people`}>
          {t('setup.start.team.people')}
        </LinkButton>
      ) : null}
      {copy === 'failed' ? (
        <p role="status" className="m-0 basis-full text-[13px] text-muted">
          {t('setup.secret.copyFailed')}
        </p>
      ) : null}
    </div>
  );
}

function chatNeeds(status: SetupStatus) {
  const { teams } = status;
  const spaces = new Set(status.googleChat.spaces.map((space) => space.name));
  const slack =
    !status.slack.connected && (teams.length === 0 || teams.some((team) => team.chat === 'slack'));
  const google =
    status.googleChat.available &&
    (teams.length === 0 ||
      teams.some(
        (team) => team.chat !== 'slack' && !(team.channel !== null && spaces.has(team.channel)),
      ));
  return { slack, google };
}

function StepAction({ id, status }: { id: SetupStepId; status: SetupStatus }) {
  const t = useT();
  const adminLine = <p className="m-0 text-[13px] text-muted">{t('setup.start.chat.adminOnly')}</p>;
  if (id === 'chat') {
    if (!status.admin) return adminLine;
    const need = chatNeeds(status);
    return (
      <div className="flex flex-wrap items-center gap-2">
        {need.slack ? (
          <LinkButton primary href={connectUrl('slack', status.installationId)}>
            {t('setup.slack.connect')}
          </LinkButton>
        ) : null}
        {need.google ? (
          <>
            <LinkButton primary={!need.slack} href="#setup-google-chat">
              {t('setup.googleChat.title')}
            </LinkButton>
            <p className="m-0 text-[13px] text-muted">{t('setup.start.chat.google')}</p>
          </>
        ) : null}
        {!need.slack && !need.google ? (
          <p className="m-0 text-[13px] text-muted">{t('setup.start.chat.unavailable')}</p>
        ) : null}
      </div>
    );
  }
  if (id === 'config') {
    if (!status.admin) return adminLine;
    if (status.config.status === 'invalid')
      return <LinkButton href="#setup-config">{t('setup.start.config.review')}</LinkButton>;
    if (
      status.config.status === 'unconfigured' &&
      !status.configRepo.exists &&
      status.configRepo.repositorySelection === 'selected'
    )
      return (
        <div className="flex flex-col items-start gap-2">
          <p className="m-0 text-[13px] text-muted">
            {t('setup.config.selectedRepositories', { repo: status.configRepo.name })}
          </p>
          <div className="flex flex-wrap items-center gap-2">
            <ConfigAction status={status} />
            <LinkButton href={status.configRepo.installationSettingsUrl}>
              {t('setup.config.chooseRepositories')}
            </LinkButton>
          </div>
        </div>
      );
    return <ConfigAction status={status} />;
  }
  if (id === 'linear') {
    if (!status.admin) return adminLine;
    const href = connectUrl('linear', status.installationId);
    return linearState(status) === 'todo' ? (
      <LinkButton primary href={href}>
        {t('setup.linear.connect')}
      </LinkButton>
    ) : (
      <LinkButton href={href}>{t('setup.linear.reconnect')}</LinkButton>
    );
  }
  if (id === 'jira') {
    if (!status.admin) return adminLine;
    return (
      <LinkButton primary={jiraState(status) === 'todo'} href="#setup-jira">
        {t('setup.jira.title')}
      </LinkButton>
    );
  }
  return null;
}

function StepRow({
  step,
  index,
  next,
  status,
}: {
  step: SetupStep;
  index: number;
  next: boolean;
  status: SetupStatus;
}) {
  const t = useT();
  const badge = !step.counted ? null : step.state === 'error' ? (
    <Badge variant="bad">{t('setup.start.badge.error')}</Badge>
  ) : step.state === 'done' ? (
    <Badge variant="ok">{t('setup.start.badge.done')}</Badge>
  ) : next ? (
    <Badge>{t('setup.start.badge.next')}</Badge>
  ) : (
    <Badge variant="neutral">{t('setup.start.badge.todo')}</Badge>
  );
  return (
    <li
      data-step={step.id}
      aria-current={next ? 'step' : undefined}
      className="flex flex-col gap-2 rounded-xl border border-border px-4 py-3"
    >
      <div className="flex items-center justify-between gap-2">
        <h3 className="m-0 font-bold text-[15px]">
          {index + 1}. {t(`setup.start.${step.id}.title` as MessageKey)}
        </h3>
        {badge}
      </div>
      <p className="m-0 text-[13px] text-muted">
        {t(`setup.start.${step.id}.description` as MessageKey)}
      </p>
      {next ? <StepAction id={step.id} status={status} /> : null}
      {step.id === 'team' ? (
        <MemberGuide installationId={status.installationId} admin={status.admin} />
      ) : null}
    </li>
  );
}

export function GetStarted({
  status,
  installationId,
}: {
  status: SetupStatus;
  installationId: number;
}) {
  const t = useT();
  const [hidden, setHidden] = useState(() => readHidden(installationId));
  const steps = setupSteps(status);
  const next = nextStep(steps);
  if (hidden && next === null) return null;
  return (
    <Card aria-labelledby="setup-start">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <CardTitle id="setup-start">
          {next === null ? t('setup.start.complete') : t('setup.start.title')}
        </CardTitle>
        {next === null ? (
          <Button
            type="button"
            variant="outline"
            onClick={() => {
              storeHidden(installationId);
              setHidden(true);
            }}
          >
            {t('setup.start.hide')}
          </Button>
        ) : null}
      </div>
      <ol className="m-0 flex list-none flex-col gap-2 p-0">
        {steps.map((step, index) => (
          <StepRow
            key={step.id}
            step={step}
            index={index}
            next={step.id === next}
            status={status}
          />
        ))}
      </ol>
    </Card>
  );
}
