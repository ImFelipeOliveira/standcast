export class JiraAuthError extends Error {
  constructor(message = 'jira authentication failed') {
    super(message);
    this.name = 'JiraAuthError';
  }
}

export class JiraRateLimitError extends Error {
  constructor(
    public retryAfterSeconds: number | null,
    public reason: string | null,
    message = 'jira rate limited',
  ) {
    super(message);
    this.name = 'JiraRateLimitError';
  }
}

export class JiraNotFoundError extends Error {
  constructor(message = 'jira not found') {
    super(message);
    this.name = 'JiraNotFoundError';
  }
}

export class JiraQueryError extends Error {
  constructor(public messages: string[]) {
    super(messages.length > 0 ? messages.join('; ').slice(0, 300) : 'jira bad request');
    this.name = 'JiraQueryError';
  }
}

export class JiraHttpError extends Error {
  constructor(public status: number) {
    super(`jira http ${status}`);
    this.name = 'JiraHttpError';
  }
}
