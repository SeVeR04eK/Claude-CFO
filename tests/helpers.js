'use strict';
// A temporary folder with a fake `claude` that is found before the real one.
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const SCRIPTS = path.join(__dirname, '..', 'scripts');

// Not fs.rmSync, for the reason given in storage.js.
function removeFolder(dir) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const file = path.join(dir, entry.name);
    if (entry.isDirectory()) removeFolder(file);
    else fs.unlinkSync(file);
  }
  fs.rmdirSync(dir);
}

function setup(t) {
  // The space and the Cyrillic letters are here on purpose: both have broken things before.
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'claude cfo Андрей '));
  t.after(() => removeFolder(dir));
  fs.writeFileSync(path.join(dir, 'claude.cmd'), '@echo %*> "%~dp0args.txt"\r\n@cd > "%~dp0cwd.txt"\r\n@type "%~dp0usage.txt"\r\n');
  fs.writeFileSync(
    path.join(dir, 'claude'),
    '#!/bin/sh\necho "$@" > "$(dirname "$0")/args.txt"\npwd > "$(dirname "$0")/cwd.txt"\ncat "$(dirname "$0")/usage.txt"\n',
    { mode: 0o755 }
  );

  const data = path.join(dir, 'data');
  const env = { ...process.env, CLAUDE_PLUGIN_DATA: data };
  delete env.CLAUDE_CFO_REFRESHING;
  delete env.CLAUDE_CODE_EXECPATH; // it names the real `claude`, which would win over the fake one
  const pathKey = Object.keys(env).find((k) => k.toLowerCase() === 'path');
  env[pathKey] = dir + path.delimiter + env[pathKey];

  const run = (script, args, input) => {
    const r = spawnSync(process.execPath, [path.join(SCRIPTS, script), ...args], { env, input, encoding: 'utf8' });
    return { code: r.status, out: r.stdout, err: r.stderr };
  };
  return {
    dir,
    data,
    env,
    setRaw: (text) => fs.writeFileSync(path.join(dir, 'usage.txt'), text),
    setUsage(session, week = 10, reset = '6:40pm') {
      this.setRaw(
        `Current session: ${session}% used · 1h of 5h · resets Dec 25, ${reset} (UTC)\n` +
          `Current week (all models): ${week}% used · day 6 of 7 · resets Dec 26, 7pm (UTC)\n`
      );
    },
    run: (...args) => run('cli.js', [...args, '--data', data, '--session', 's1']),
    hook: (event, extra = {}) =>
      run('hook.js', [], JSON.stringify({ session_id: 's1', hook_event_name: event, ...extra })),
  };
}

module.exports = { setup };
