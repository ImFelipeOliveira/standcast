export type StopReason = 'auth' | 'rate_limited' | 'workspace_changed';

export class LinkStopped extends Error {
  constructor(
    readonly reason: StopReason,
    options?: ErrorOptions,
  ) {
    super(`tracker identity linking stopped: ${reason}`, options);
    this.name = 'LinkStopped';
  }
}
