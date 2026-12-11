import { expect, test } from 'bun:test';
import { spawnSync } from 'node:child_process';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

test('wget uses --https-only only when the installed wget supports it', () => {
  if (process.platform === 'win32') return;

  const utilities = ['awk', 'chmod', 'cp', 'cut', 'grep', 'mkdir', 'mktemp', 'mv', 'rm'];
  for (const supportsHttpsOnly of [false, true]) {
    const temp = mkdtempSync(join(tmpdir(), 'standcast-install-'));
    try {
      const commandDir = join(temp, 'bin');
      const home = join(temp, 'home');
      const log = join(temp, 'wget.log');
      mkdirSync(commandDir);
      mkdirSync(home);

      for (const utility of utilities) {
        const executable = ['/usr/bin', '/bin'].map((dir) => join(dir, utility)).find(existsSync);
        if (!executable) throw new Error(`Missing test utility: ${utility}`);
        symlinkSync(executable, join(commandDir, utility));
      }

      writeFileSync(
        join(commandDir, 'uname'),
        '#!/bin/sh\ncase "$1" in -s) echo Linux ;; -m) echo x86_64 ;; esac\n',
        { mode: 0o755 },
      );
      writeFileSync(
        join(commandDir, 'sha256sum'),
        '#!/bin/sh\nprintf "%s  %s\\n" "$WGET_SUM" "$1"\n',
        { mode: 0o755 },
      );
      writeFileSync(
        join(commandDir, 'wget'),
        `#!/bin/sh
if [ "$1" = "--help" ]; then
  printf '%s\\n' '${supportsHttpsOnly ? 'GNU Wget supports --https-only' : 'GNU Wget without HTTPS-only support'}'
  exit 0
fi
printf '%s\\n' "$*" >> "$WGET_LOG"
[ "$1" = "-q" ] || exit 90
shift
if [ "$1" = "--https-only" ]; then
  [ "$WGET_SUPPORTS_HTTPS_ONLY" = "1" ] || exit 91
  shift
fi
[ "$1" = "-O" ] || exit 92
destination="$2"
url="$3"
case "$url" in https://*) ;; *) exit 93 ;; esac
case "$url" in
  */SHA256SUMS) printf '%s  standcast-bun-linux-x64\\n' "$WGET_SUM" > "$destination" ;;
  *) printf '%s\\n' 'fake binary' > "$destination" ;;
esac
`,
        { mode: 0o755 },
      );

      const result = spawnSync('/bin/sh', [join(import.meta.dir, 'install.sh')], {
        encoding: 'utf8',
        env: {
          ...process.env,
          HOME: home,
          PATH: commandDir,
          WGET_LOG: log,
          WGET_SUM: 'test-checksum',
          WGET_SUPPORTS_HTTPS_ONLY: supportsHttpsOnly ? '1' : '0',
        },
      });

      expect(result.status, result.stderr || result.stdout).toBe(0);
      const calls = readFileSync(log, 'utf8').trim().split('\n');
      expect(calls).toHaveLength(2);
      for (const call of calls) expect(call).toContain('https://');
      expect(calls.every((call) => call.includes('--https-only'))).toBe(supportsHttpsOnly);
      expect(existsSync(join(home, '.local', 'bin', 'standcast'))).toBe(true);
    } finally {
      rmSync(temp, { recursive: true, force: true });
    }
  }
});
