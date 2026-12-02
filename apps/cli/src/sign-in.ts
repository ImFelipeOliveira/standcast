import { t } from '@standcast/core';
import { createSession, getMeta, type Session } from './api';
import { writeCredentials } from './credentials';
import {
  type DeviceCode,
  type DeviceFlowError,
  GITHUB_URL,
  pollAccessToken,
  requestDeviceCode,
} from './device-flow';
import type { Ctx } from './io';
import { loginApiUrl } from './session';
import { isLocalHost } from './url';

export type StartedSignIn = {
  code: DeviceCode;
  apiUrl: string;
  githubUrl: string;
  clientId: string;
  override: string | undefined;
};

export function deviceMessage(ctx: Ctx, error: DeviceFlowError): string {
  if (error.reason === 'expired_token') return t(ctx.lang, 'cli.deviceExpired');
  if (error.reason === 'access_denied') return t(ctx.lang, 'cli.deviceDenied');
  return t(ctx.lang, 'cli.deviceFailed', { reason: error.reason });
}

export function githubOverride(ctx: Ctx): string | undefined {
  const value = ctx.io.env.STANDCAST_GITHUB_URL;
  if (!value) return undefined;
  try {
    const parsed = new URL(value);
    if (
      (parsed.protocol === 'http:' || parsed.protocol === 'https:') &&
      isLocalHost(parsed.hostname)
    ) {
      return value.replace(/\/+$/, '');
    }
  } catch {}
  ctx.io.stderr(`${t(ctx.lang, 'cli.githubUrlIgnored')}\n`);
  return undefined;
}

export async function startSignIn(ctx: Ctx): Promise<StartedSignIn> {
  const apiUrl = loginApiUrl(ctx);
  const override = githubOverride(ctx);
  const githubUrl = override ?? GITHUB_URL;
  const meta = await getMeta(apiUrl);
  const code = await requestDeviceCode(githubUrl, meta.githubClientId);
  return { code, apiUrl, githubUrl, clientId: meta.githubClientId, override };
}

function abortableSleep(
  sleep: (ms: number) => Promise<void>,
  signal: AbortSignal,
): (ms: number) => Promise<void> {
  return (ms) => {
    signal.throwIfAborted();
    return new Promise((resolve, reject) => {
      const onAbort = () => reject(signal.reason);
      signal.addEventListener('abort', onAbort, { once: true });
      sleep(ms).then(resolve, reject);
    });
  };
}

export async function finishSignIn(
  ctx: Ctx,
  started: StartedSignIn,
  signal?: AbortSignal,
): Promise<Session> {
  const sleep = signal ? abortableSleep(ctx.io.sleep, signal) : ctx.io.sleep;
  const githubToken = await pollAccessToken(
    started.githubUrl,
    started.clientId,
    started.code,
    sleep,
  );
  signal?.throwIfAborted();
  const session = await createSession(started.apiUrl, githubToken);
  signal?.throwIfAborted();
  await writeCredentials(ctx.io.env, {
    apiUrl: started.apiUrl,
    token: session.token,
    login: session.login,
    orgs: session.orgs,
  });
  return session;
}
