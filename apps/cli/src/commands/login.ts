import { stripUnsafeChars, t } from '@standcast/core';
import { canOpen, DeviceFlowError } from '../device-flow';
import { type Ctx, EXIT, ExitError } from '../io';
import { deviceMessage, finishSignIn, startSignIn } from '../sign-in';

export async function login(ctx: Ctx): Promise<number> {
  const { io, lang } = ctx;
  try {
    const started = await startSignIn(ctx);
    const { code, override } = started;
    io.stderr(
      `${t(lang, 'cli.deviceCode', { uri: stripUnsafeChars(code.verificationUri), code: stripUnsafeChars(code.userCode) })}\n${t(lang, 'cli.waitingAuth')}\n`,
    );
    if (canOpen(code.verificationUri, override)) io.openBrowser(code.verificationUri);
    const session = await finishSignIn(ctx, started);
    io.stderr(`${t(lang, 'cli.loggedIn', { login: session.login })}\n`);
    return EXIT.ok;
  } catch (error) {
    if (error instanceof DeviceFlowError) {
      throw new ExitError(EXIT.error, deviceMessage(ctx, error));
    }
    throw error;
  }
}
