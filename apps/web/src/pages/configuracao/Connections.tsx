import type { SetupStatus } from '@standcast/orchestrator';
import { type FormEvent, type ReactNode, useEffect, useId, useState } from 'react';
import { apiUrl } from '../../api/client';
import {
  useChooseJiraSite,
  useDisconnectJira,
  useLinkGoogleChatSpace,
  useUnlinkGoogleChatSpace,
} from '../../api/mutations';
import { Alert, AlertDescription, AlertTitle } from '../../components/ui/alert';
import { Badge } from '../../components/ui/badge';
import { Button } from '../../components/ui/button';
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from '../../components/ui/dialog';
import { Input } from '../../components/ui/input';
import { Label } from '../../components/ui/label';
import { useLang, useT } from '../../i18n';
import {
  errorMessage,
  formatDate,
  linkErrorMessage,
  reasonText,
  TRACKER_NOTICES,
  type Translate,
} from './labels';
import { jiraState, linearState, usesJira, usesLinear } from './setup-steps';

const JIRA_LINK_GRACE_DAYS = 14;
const DAY_MS = 24 * 60 * 60 * 1000;

export const connectUrl = (provider: 'slack' | 'linear' | 'jira', installationId: number) =>
  `${apiUrl}/connect/${provider}?installation_id=${installationId}`;

function ConnectionCard({
  id,
  title,
  badge,
  description,
  action,
  children,
}: {
  id?: string;
  title: string;
  badge: ReactNode;
  description: ReactNode;
  action?: ReactNode;
  children?: ReactNode;
}) {
  return (
    <article
      id={id}
      className="flex flex-col gap-2.5 rounded-[14px] border border-border bg-surface px-5 py-[18px]"
    >
      <div className="flex items-center justify-between gap-2">
        <h3 className="m-0 font-bold text-[15px]">{title}</h3>
        {badge}
      </div>
      <p className="m-0 text-[13px] text-muted">{description}</p>
      {children}
      {action ? <div className="self-start">{action}</div> : null}
    </article>
  );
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

function Note({ children }: { children: ReactNode }) {
  return <p className="m-0 text-[12px] text-muted">{children}</p>;
}

function GithubCard({ t, status }: { t: Translate; status: SetupStatus }) {
  return (
    <ConnectionCard
      title={t('setup.github.title')}
      badge={<Badge variant="ok">{t('setup.badge.installed')}</Badge>}
      description={t('setup.github.installed', { owner: status.owner })}
    >
      {status.accessWarning ? (
        <Alert variant="warn" role="status">
          <AlertTitle>{reasonText(t, status.accessWarning)}</AlertTitle>
          <AlertDescription>{t('setup.accessWarning')}</AlertDescription>
        </Alert>
      ) : null}
    </ConnectionCard>
  );
}

function SlackCard({ t, status }: { t: Translate; status: SetupStatus }) {
  const href = connectUrl('slack', status.installationId);
  const { slack } = status;
  return (
    <ConnectionCard
      id="setup-slack"
      title={t('setup.slack.title')}
      badge={
        slack.connected ? (
          <Badge variant="ok">{t('setup.badge.connected')}</Badge>
        ) : (
          <Badge variant="neutral">{t('setup.badge.todo')}</Badge>
        )
      }
      description={
        slack.connected
          ? t('setup.slack.connectedTo', { workspace: slack.workspace })
          : t('setup.slack.description')
      }
      action={
        status.admin ? (
          <LinkButton href={href} primary={!slack.connected}>
            {slack.connected ? t('setup.slack.reconnect') : t('setup.slack.connect')}
          </LinkButton>
        ) : null
      }
    >
      {status.admin || slack.connected ? null : <Note>{t('setup.slack.adminOnly')}</Note>}
    </ConnectionCard>
  );
}

type GoogleChatSpace = SetupStatus['googleChat']['spaces'][number];
type CopyState = 'idle' | 'copied' | 'failed';

function SpaceRow({
  t,
  space,
  admin,
  unlinking,
  onUnlink,
}: {
  t: Translate;
  space: GoogleChatSpace;
  admin: boolean;
  unlinking: boolean;
  onUnlink: (space: GoogleChatSpace) => void;
}) {
  const [copy, setCopy] = useState<CopyState>('idle');
  const [confirming, setConfirming] = useState(false);
  const copyName = async () => {
    try {
      await navigator.clipboard.writeText(space.name);
      setCopy('copied');
    } catch {
      setCopy('failed');
    }
  };
  return (
    <li className="flex flex-col gap-1.5 rounded-[10px] border border-border px-3 py-2.5">
      <span className="break-words font-semibold text-[13px]">{space.displayName}</span>
      <div className="flex flex-wrap items-center gap-2">
        <code className="min-w-0 flex-[1_1_140px] select-all break-all font-mono text-[12px] text-muted">
          {space.name}
        </code>
        <Button type="button" variant="outline" size="sm" onClick={() => void copyName()}>
          {copy === 'copied' ? t('setup.secret.copied') : t('setup.secret.copy')}
          <span className="sr-only"> {space.name}</span>
        </Button>
        {admin && !confirming ? (
          <Button
            type="button"
            variant="destructive"
            size="sm"
            disabled={unlinking}
            onClick={() => setConfirming(true)}
          >
            {t('setup.googleChat.unlink')}
            <span className="sr-only"> {space.displayName}</span>
          </Button>
        ) : null}
      </div>
      {admin && confirming ? (
        <div className="flex flex-wrap items-center gap-2">
          <p className="m-0 basis-full text-[12px] text-text2">
            {t('setup.googleChat.unlinkWarning')}
          </p>
          <Button
            type="button"
            variant="destructive"
            size="sm"
            disabled={unlinking}
            onClick={() => {
              setConfirming(false);
              onUnlink(space);
            }}
          >
            {t('setup.googleChat.confirmUnlink')}
            <span className="sr-only"> {space.displayName}</span>
          </Button>
          <Button type="button" variant="ghost" size="sm" onClick={() => setConfirming(false)}>
            {t('setup.cancel')}
          </Button>
        </div>
      ) : null}
      <span role="status" className="sr-only">
        {copy === 'copied' ? t('setup.secret.copied') : ''}
      </span>
      {copy === 'failed' ? (
        <p role="alert" className="m-0 text-[12px] text-bad-ink">
          {t('setup.secret.copyFailed')}
        </p>
      ) : null}
    </li>
  );
}

function LinkSpaceForm({
  t,
  installationId,
  initialCode,
  onLinked,
}: {
  t: Translate;
  installationId: number;
  initialCode: string;
  onLinked: (displayName: string) => void;
}) {
  const id = useId();
  const link = useLinkGoogleChatSpace(installationId);
  const [code, setCode] = useState(initialCode);
  const [problem, setProblem] = useState<string | null>(null);
  const [fromLink, setFromLink] = useState(initialCode !== '');

  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const value = code.trim();
    if (!value) return;
    setProblem(null);
    try {
      const linked = await link.mutateAsync(value);
      setCode('');
      setFromLink(false);
      if (typeof window !== 'undefined') {
        const url = new URL(window.location.href);
        url.searchParams.delete('link_code');
        window.history.replaceState(window.history.state, '', url);
      }
      onLinked(linked.displayName);
    } catch (error) {
      setProblem(linkErrorMessage(t, error));
    }
  };

  return (
    <form className="flex flex-col gap-1.5" onSubmit={(event) => void submit(event)}>
      {fromLink ? (
        <Alert variant="warn" role="status">
          <AlertDescription>{t('setup.googleChat.fromLink')}</AlertDescription>
        </Alert>
      ) : null}
      <Label htmlFor={`${id}-code`}>{t('setup.googleChat.code')}</Label>
      <p id={`${id}-hint`} className="m-0 text-[12px] text-muted">
        {t('setup.googleChat.instructions')}
      </p>
      <div className="flex flex-wrap items-center gap-2">
        <Input
          id={`${id}-code`}
          className="flex-[1_1_120px] font-mono uppercase"
          value={code}
          onChange={(event) => setCode(event.target.value)}
          required
          maxLength={32}
          autoComplete="off"
          autoCapitalize="characters"
          spellCheck={false}
          aria-describedby={problem ? `${id}-hint ${id}-problem` : `${id}-hint`}
          aria-invalid={problem ? true : undefined}
        />
        <Button type="submit" disabled={link.isPending}>
          {t('setup.googleChat.link')}
        </Button>
      </div>
      {problem ? (
        <p id={`${id}-problem`} role="alert" className="m-0 text-[13px] text-bad-ink">
          {problem}
        </p>
      ) : null}
    </form>
  );
}

function GoogleChatCard({
  t,
  status,
  linkCode,
}: {
  t: Translate;
  status: SetupStatus;
  linkCode: string;
}) {
  const { googleChat } = status;
  useEffect(() => {
    if (linkCode && typeof document !== 'undefined') {
      document.getElementById('setup-google-chat')?.scrollIntoView?.({ block: 'center' });
    }
  }, [linkCode]);
  const unlink = useUnlinkGoogleChatSpace(status.installationId);
  const [linked, setLinked] = useState<string | null>(null);
  const [unlinked, setUnlinked] = useState<string | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const connected = googleChat.spaces.length > 0;

  const unlinkSpace = (space: GoogleChatSpace) => {
    setProblem(null);
    setLinked(null);
    setUnlinked(null);
    unlink.mutate(space.name, {
      onSuccess: () => setUnlinked(space.displayName),
      onError: (error) => setProblem(linkErrorMessage(t, error)),
    });
  };

  const badge = !googleChat.available ? (
    <Badge variant="neutral">{t('setup.badge.unavailable')}</Badge>
  ) : connected ? (
    <Badge variant="ok">{t('setup.badge.connected')}</Badge>
  ) : (
    <Badge variant="neutral">{t('setup.badge.optional')}</Badge>
  );

  if (!googleChat.available && !connected) {
    return (
      <ConnectionCard
        id="setup-google-chat"
        title={t('setup.googleChat.title')}
        badge={badge}
        description={t('setup.googleChat.unavailable')}
      />
    );
  }

  return (
    <ConnectionCard
      id="setup-google-chat"
      title={t('setup.googleChat.title')}
      badge={badge}
      description={
        googleChat.available ? t('setup.googleChat.description') : t('setup.googleChat.unavailable')
      }
    >
      {connected ? (
        <div className="flex flex-col gap-1.5">
          <h4 className="m-0 font-semibold text-[13px] text-text2">
            {t('setup.googleChat.spaces')}
          </h4>
          <ul className="m-0 flex list-none flex-col gap-2 p-0">
            {googleChat.spaces.map((space) => (
              <SpaceRow
                key={space.name}
                t={t}
                space={space}
                admin={status.admin}
                unlinking={unlink.isPending && unlink.variables === space.name}
                onUnlink={unlinkSpace}
              />
            ))}
          </ul>
        </div>
      ) : (
        <Note>{t('setup.googleChat.none')}</Note>
      )}
      {linked ? (
        <p role="status" className="m-0 text-[13px] text-ok-ink">
          {t('setup.googleChat.linked', { space: linked })}
        </p>
      ) : null}
      {unlinked ? (
        <p role="status" className="m-0 text-[13px] text-ok-ink">
          {t('setup.googleChat.unlinked', { space: unlinked })}
        </p>
      ) : null}
      {problem ? (
        <p role="alert" className="m-0 text-[13px] text-bad-ink">
          {problem}
        </p>
      ) : null}
      {status.admin && googleChat.available ? (
        <LinkSpaceForm
          t={t}
          installationId={status.installationId}
          initialCode={linkCode}
          onLinked={(displayName) => {
            setProblem(null);
            setUnlinked(null);
            setLinked(displayName);
          }}
        />
      ) : null}
      {status.admin ? null : <Note>{t('setup.googleChat.adminOnly')}</Note>}
    </ConnectionCard>
  );
}

function LinearCard({ t, status }: { t: Translate; status: SetupStatus }) {
  const href = connectUrl('linear', status.installationId);
  const { linear } = status;
  const state = linearState(status);
  const badge =
    state === 'error' ? (
      <Badge variant="bad">{t('setup.badge.needsAttention')}</Badge>
    ) : !usesLinear(status) ? (
      <Badge variant="neutral">{t('setup.badge.optional')}</Badge>
    ) : state === 'done' ? (
      <Badge variant="ok">{t('setup.badge.connected')}</Badge>
    ) : (
      <Badge variant="neutral">{t('setup.badge.todo')}</Badge>
    );
  const action = !status.admin ? null : state === 'done' ? (
    <LinkButton href={href}>{t('setup.linear.reconnect')}</LinkButton>
  ) : state === 'todo' ? (
    <LinkButton href={href} primary>
      {t('setup.linear.connect')}
    </LinkButton>
  ) : null;
  return (
    <ConnectionCard
      id="setup-linear"
      title={t('setup.linear.title')}
      badge={badge}
      description={
        linear.connected
          ? t('setup.linear.connected', { workspace: linear.workspace })
          : t('setup.linear.description')
      }
      action={action}
    >
      {linear.connected && linear.invalid ? (
        <Alert variant="destructive" role="status">
          <AlertTitle>{t('setup.linear.stopped')}</AlertTitle>
          <AlertDescription className="flex flex-col items-start gap-2">
            <p>{t('setup.linear.invalid', { workspace: linear.workspace })}</p>
            {status.admin ? (
              <Button asChild variant="destructive">
                <a href={href}>{t('setup.linear.reconnect')}</a>
              </Button>
            ) : null}
          </AlertDescription>
        </Alert>
      ) : null}
      {status.trackerNotices
        .filter((notice) => notice.startsWith('linear_'))
        .map((notice) => (
          <Alert key={notice} variant="warn" role="status">
            <AlertTitle>{t(TRACKER_NOTICES[notice])}</AlertTitle>
          </Alert>
        ))}
      {status.admin || state === 'done' ? null : <Note>{t('setup.linear.adminOnly')}</Note>}
    </ConnectionCard>
  );
}

function DisconnectJira({ t, installationId }: { t: Translate; installationId: number }) {
  const disconnect = useDisconnectJira(installationId);
  const [open, setOpen] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        setOpen(next);
        if (!next) setProblem(null);
      }}
    >
      <DialogTrigger asChild>
        <Button type="button" variant="destructive">
          {t('setup.jira.disconnect')}
        </Button>
      </DialogTrigger>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{t('setup.jira.disconnectTitle')}</DialogTitle>
          <DialogDescription>{t('setup.jira.disconnectBody')}</DialogDescription>
        </DialogHeader>
        {problem ? (
          <p role="alert" className="m-0 text-[13px] text-bad-ink">
            {problem}
          </p>
        ) : null}
        <DialogFooter>
          <DialogClose asChild>
            <Button type="button" variant="outline">
              {t('setup.cancel')}
            </Button>
          </DialogClose>
          <Button
            type="button"
            variant="destructive"
            disabled={disconnect.isPending}
            onClick={() =>
              disconnect.mutate(undefined, {
                onSuccess: () => setOpen(false),
                onError: (error) => setProblem(errorMessage(t, error)),
              })
            }
          >
            {t('setup.jira.disconnectConfirm')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function JiraCard({ t, status }: { t: Translate; status: SetupStatus }) {
  const lang = useLang();
  const href = connectUrl('jira', status.installationId);
  const { jira } = status;
  const choose = useChooseJiraSite(status.installationId);
  const [problem, setProblem] = useState<string | null>(null);
  const state = jiraState(status);
  const connected = jira.available && jira.connected;
  const choices = jira.available ? jira.choices : [];
  const notices = status.trackerNotices.filter((notice) => notice.startsWith('jira_'));

  const badge = !jira.available ? (
    <Badge variant="neutral">{t('setup.badge.unavailable')}</Badge>
  ) : state === 'error' ? (
    <Badge variant="bad">{t('setup.badge.needsAttention')}</Badge>
  ) : !usesJira(status) ? (
    <Badge variant="neutral">{t('setup.badge.optional')}</Badge>
  ) : state === 'done' ? (
    <Badge variant="ok">{t('setup.badge.connected')}</Badge>
  ) : (
    <Badge variant="neutral">{t('setup.badge.todo')}</Badge>
  );

  const description = !jira.available
    ? t('setup.jira.unavailable')
    : jira.connected
      ? t('setup.jira.connected', { site: jira.site, host: jira.host })
      : t('setup.jira.description');

  const action =
    !jira.available || !status.admin ? null : jira.connected ? (
      <div className="flex flex-wrap items-center gap-2">
        {jira.invalid ? null : <LinkButton href={href}>{t('setup.jira.reconnect')}</LinkButton>}
        <DisconnectJira t={t} installationId={status.installationId} />
      </div>
    ) : choices.length === 0 ? (
      <LinkButton href={href} primary>
        {t('setup.jira.connect')}
      </LinkButton>
    ) : null;

  const pickSite = (cloudId: string) => {
    setProblem(null);
    choose.mutate(cloudId, { onError: (error) => setProblem(errorMessage(t, error)) });
  };

  return (
    <ConnectionCard
      id="setup-jira"
      title={t('setup.jira.title')}
      badge={badge}
      description={description}
      action={action}
    >
      {jira.available && jira.connected && jira.invalid ? (
        <Alert variant="destructive" role="status">
          <AlertTitle>{t('setup.jira.stopped')}</AlertTitle>
          <AlertDescription className="flex flex-col items-start gap-2">
            <p>{t('setup.jira.invalid', { site: jira.site })}</p>
            {jira.invalidSince ? (
              <p>
                {t('setup.jira.deletion', {
                  date: formatDate(
                    lang,
                    new Date(new Date(jira.invalidSince).getTime() + JIRA_LINK_GRACE_DAYS * DAY_MS),
                  ),
                })}
              </p>
            ) : null}
            {status.admin ? (
              <Button asChild variant="destructive">
                <a href={href}>{t('setup.jira.reconnect')}</a>
              </Button>
            ) : null}
          </AlertDescription>
        </Alert>
      ) : null}
      {choices.length > 0 ? (
        <div className="flex flex-col items-start gap-2">
          <p className="m-0 text-[13px] text-text2">{t('setup.jira.chooseSite')}</p>
          {choices.map((choice) => (
            <Button
              key={choice.cloudId}
              type="button"
              disabled={choose.isPending}
              onClick={() => pickSite(choice.cloudId)}
            >
              {t('setup.jira.useSite', { site: choice.name, host: choice.host })}
            </Button>
          ))}
        </div>
      ) : null}
      {problem ? (
        <p role="alert" className="m-0 text-[13px] text-bad-ink">
          {problem}
        </p>
      ) : null}
      {notices.map((notice) => (
        <Alert key={notice} variant="warn" role="status">
          <AlertTitle>{t(TRACKER_NOTICES[notice])}</AlertTitle>
        </Alert>
      ))}
      {jira.available && !connected && status.admin && choices.length === 0 ? (
        <Note>{t('setup.jira.advice')}</Note>
      ) : null}
      {jira.available && !status.admin && !connected ? (
        <Note>{t('setup.jira.adminOnly')}</Note>
      ) : null}
    </ConnectionCard>
  );
}

export function Connections({ status, linkCode = '' }: { status: SetupStatus; linkCode?: string }) {
  const t = useT();
  return (
    <section aria-labelledby="setup-connections" className="flex flex-col gap-3">
      <h2 id="setup-connections" className="m-0 font-bold text-[17px]">
        {t('setup.connections')}
      </h2>
      <div className="grid grid-cols-[repeat(auto-fit,minmax(240px,1fr))] gap-3">
        <GithubCard t={t} status={status} />
        <SlackCard t={t} status={status} />
        <GoogleChatCard t={t} status={status} linkCode={linkCode} />
        <LinearCard t={t} status={status} />
        <JiraCard t={t} status={status} />
      </div>
    </section>
  );
}
