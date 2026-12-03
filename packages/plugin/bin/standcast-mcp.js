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

const npx = (version) => ({
  command: isWindows ? 'npx.cmd' : 'npx',
  args: ['-y', `standcast@${version}`, 'mcp'],
});

const chooseCommand = (pathVersion, pluginVersion) =>
  isAtLeast(pathVersion, pluginVersion)
    ? { command: 'standcast', args: ['mcp'] }
    : npx(pluginVersion);

const isMissingVersion = (stderr) => /\bETARGET\b/.test(stderr);

const readPathVersion = () => {
  const probe = spawnSync('standcast', ['--version'], {
    encoding: 'utf8',
    timeout: 5000,
    shell: isWindows,
  });
  if (probe.error || probe.status !== 0) return null;
  return versionPattern.test(probe.stdout) ? probe.stdout : null;
};

let child;

const start = ({ command, args }, fallback) => {
  const cwd = command === 'standcast' ? undefined : homedir();
  child = spawn(command, args, { stdio: ['inherit', 'inherit', 'pipe'], shell: isWindows, cwd });
  let stderr = '';
  child.stderr.on('data', (chunk) => {
    process.stderr.write(chunk);
    if (stderr.length < 65536) stderr += chunk;
  });
  child.on('error', (error) => {
    process.stderr.write(`standcast launcher: ${error.message}\n`);
    process.exit(1);
  });
  child.on('close', (code, signal) => {
    if (code !== 0 && fallback && isMissingVersion(stderr)) return start(fallback);
    process.exit(code ?? (signal ? 1 : 0));
  });
};

const run = () => {
  const manifest = join(__dirname, '..', '.claude-plugin', 'plugin.json');
  const pluginVersion = JSON.parse(readFileSync(manifest, 'utf8')).version;
  const chosen = chooseCommand(readPathVersion(), pluginVersion);
  for (const signal of ['SIGINT', 'SIGTERM']) process.on(signal, () => child.kill(signal));
  start(chosen, chosen.command === 'standcast' ? undefined : npx('latest'));
};

if (require.main === module) run();

module.exports = { chooseCommand, isMissingVersion };
