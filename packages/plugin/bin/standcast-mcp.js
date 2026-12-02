#!/usr/bin/env node
const { spawn, spawnSync } = require('node:child_process');
const { readFileSync } = require('node:fs');
const { homedir } = require('node:os');
const { join } = require('node:path');

const isWindows = process.platform === 'win32';
const versionPattern = /(\d+)\.(\d+)\.(\d+)/;

const parts = (version) => {
  const match = versionPattern.exec(version ?? '');
  return match ? match.slice(1).map(Number) : null;
};

const isAtLeast = (version, minimum) => {
  const have = parts(version);
  const need = parts(minimum);
  if (!have || !need) return false;
  const diff = have.findIndex((part, i) => part !== need[i]);
  return diff === -1 || have[diff] > need[diff];
};

const chooseCommand = (pathVersion, pluginVersion) =>
  isAtLeast(pathVersion, pluginVersion)
    ? { command: 'standcast', args: ['mcp'] }
    : {
        command: isWindows ? 'npx.cmd' : 'npx',
        args: ['-y', `standcast@${pluginVersion}`, 'mcp'],
      };

const readPathVersion = () => {
  const probe = spawnSync('standcast', ['--version'], {
    encoding: 'utf8',
    timeout: 5000,
    shell: isWindows,
  });
  if (probe.error || probe.status !== 0) return null;
  return versionPattern.test(probe.stdout) ? probe.stdout : null;
};

const run = () => {
  const manifest = join(__dirname, '..', '.claude-plugin', 'plugin.json');
  const pluginVersion = JSON.parse(readFileSync(manifest, 'utf8')).version;
  const { command, args } = chooseCommand(readPathVersion(), pluginVersion);
  const cwd = command === 'standcast' ? undefined : homedir();
  const child = spawn(command, args, { stdio: 'inherit', shell: isWindows, cwd });
  for (const signal of ['SIGINT', 'SIGTERM']) process.on(signal, () => child.kill(signal));
  child.on('error', (error) => {
    process.stderr.write(`standcast launcher: ${error.message}\n`);
    process.exit(1);
  });
  child.on('exit', (code, signal) => process.exit(code ?? (signal ? 1 : 0)));
};

if (require.main === module) run();

module.exports = { chooseCommand };
