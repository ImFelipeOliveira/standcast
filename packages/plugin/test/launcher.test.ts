import { describe, expect, test } from 'bun:test';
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
