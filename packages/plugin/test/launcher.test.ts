import { describe, expect, test } from 'bun:test';
import { mkdtemp, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const launcher = join(import.meta.dir, '..', 'bin', 'standcast-mcp.js');

describe('chooseCommand', () => {
  const { chooseCommand } = require(launcher);

  test('uses the PATH standcast when it is at least the plugin version', () => {
    expect(chooseCommand('0.21.0', '0.21.0')).toEqual({ command: 'standcast', args: ['mcp'] });
    expect(chooseCommand('0.22.1', '0.21.0').command).toBe('standcast');
    expect(chooseCommand('0.100.0', '0.21.0').command).toBe('standcast');
  });

  test('falls back to npx pinned to the plugin version', () => {
    expect(chooseCommand('0.20.0', '0.21.0')).toEqual({
      command: expect.stringMatching(/^npx(\.cmd)?$/),
      args: ['-y', 'standcast@0.21.0', 'mcp'],
    });
    expect(chooseCommand(null, '0.21.0').args).toEqual(['-y', 'standcast@0.21.0', 'mcp']);
    expect(chooseCommand('standcast version unknown', '0.21.0').args[1]).toBe('standcast@0.21.0');
  });
});

async function runWithFakeNpx(pinnedError: string) {
  const dir = await mkdtemp(join(tmpdir(), 'standcast-launcher-'));
  await writeFile(
    join(dir, 'npx'),
    `#!/bin/sh\ncase "$2" in\n  standcast@latest) read line; echo "latest:$line"; exit 0;;\n  *) (while kill -0 $$ 2>/dev/null; do /bin/sleep 0.01; done; echo "${pinnedError}" >&2) & exit 1;;\nesac\n`,
    { mode: 0o755 },
  );
  const node = Bun.which('node');
  if (!node) throw new Error('node is required');
  const proc = Bun.spawn([node, launcher], {
    env: { PATH: dir, HOME: dir },
    stdin: new Blob(['initialize\n']),
    stdout: 'pipe',
    stderr: 'pipe',
  });
  return { code: await proc.exited, out: await new Response(proc.stdout).text() };
}

describe.skipIf(process.platform === 'win32')('launcher with npx', () => {
  test('retries with standcast@latest when the pinned version is not on npm yet', async () => {
    const { code, out } = await runWithFakeNpx('npm error code ETARGET');
    expect(code).toBe(0);
    expect(out).toBe('latest:initialize\n');
  });

  test('does not retry other npx failures', async () => {
    const { code, out } = await runWithFakeNpx('npm error code ECONNRESET');
    expect(code).toBe(1);
    expect(out).toBe('');
  });
});
