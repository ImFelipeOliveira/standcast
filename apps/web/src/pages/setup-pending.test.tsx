import { describe, expect, jest, test } from 'bun:test';
import { renderToStaticMarkup } from 'react-dom/server';
import { applyLang } from '../i18n';
import {
  nextSetupUrl,
  SETUP_MAX_RETRIES,
  SETUP_RETRY_MS,
  SetupPending,
  scheduleSetupRetry,
} from './SetupPending';

describe('nextSetupUrl', () => {
  test('advances the retry count', () => {
    expect(nextSetupUrl(7, 0)).toBe('/setup?installation_id=7&resynced=1&retry=1');
    expect(nextSetupUrl(7, 19)).toBe('/setup?installation_id=7&resynced=1&retry=20');
  });

  test('stops at the maximum', () => {
    expect(nextSetupUrl(7, SETUP_MAX_RETRIES)).toBeNull();
  });
});

describe('SetupPending', () => {
  const render = (retry: number) => {
    applyLang('en');
    return renderToStaticMarkup(<SetupPending installationId={7} retry={retry} />);
  };

  test('says it is checking again while retries remain', () => {
    expect(render(0)).toContain('Checking again');
  });

  test('drops the message once retries run out', () => {
    expect(render(20)).not.toContain('Checking again');
  });
});

describe('scheduleSetupRetry', () => {
  const run = (fn: (go: ReturnType<typeof jest.fn>) => void) => {
    jest.useFakeTimers();
    try {
      const go = jest.fn();
      fn(go);
    } finally {
      jest.useRealTimers();
    }
  };

  test('navigates only once the delay has passed', () => {
    run((go) => {
      scheduleSetupRetry('/next', go);
      jest.advanceTimersByTime(SETUP_RETRY_MS - 1);
      expect(go).not.toHaveBeenCalled();
      jest.advanceTimersByTime(1);
      expect(go).toHaveBeenCalledWith('/next');
    });
  });

  test('cancelling stops the navigation', () => {
    run((go) => {
      scheduleSetupRetry('/next', go)();
      jest.advanceTimersByTime(SETUP_RETRY_MS * 2);
      expect(go).not.toHaveBeenCalled();
    });
  });

  test('schedules nothing when there is no next url', () => {
    run((go) => {
      scheduleSetupRetry(nextSetupUrl(7, SETUP_MAX_RETRIES), go);
      jest.advanceTimersByTime(SETUP_RETRY_MS * 2);
      expect(go).not.toHaveBeenCalled();
    });
  });
});
