'use strict';
// The only module that touches the data folder.
//   usage.json           latest reading
//   sessions/<id>.json   current task per session, so sessions never overwrite each other
//   warned/<id>.json     what the hook already warned about, per session and subagent
//   refresh.lock         exists while a background refresh is running
//   scan.json            numbers of past requests while they are being labelled
//   history.json         rough costs from past conversations, replaced by every new scan
//   costs.jsonl          one line per finished task, only ever appended to

const fs = require('node:fs');
const path = require('node:path');

const MINUTE = 60_000;
const LOCK_EXPIRES = 2 * MINUTE; // longer than reading usage can take
const SAME_MOMENT = 10_000;
const RENAME_ATTEMPTS = 10; // about half a second in total
const KEEP_SESSIONS = 7 * 24 * 60 * MINUTE;

function openStorage(dir) {
  const fileFor = (folder, id) => path.join(dir, folder, `${String(id).replace(/[^\w-]/g, '_')}.json`);
  const sessionFile = (id) => fileFor('sessions', id);
  const warnedFile = (id) => fileFor('warned', id);
  const usageFile = path.join(dir, 'usage.json');
  const scanFile = path.join(dir, 'scan.json');
  const historyFile = path.join(dir, 'history.json');
  const lockFile = path.join(dir, 'refresh.lock');
  const costsFile = path.join(dir, 'costs.jsonl');

  function readJson(file) {
    try {
      return JSON.parse(fs.readFileSync(file, 'utf8'));
    } catch {
      return null;
    }
  }

  // Not fs.rmSync: Node 24.12 on Windows was seen to leave the file behind without an error.
  function remove(file) {
    try {
      fs.unlinkSync(file);
    } catch (e) {
      if (e.code !== 'ENOENT') throw e;
    }
  }

  // Only one process can create the file, so only one refresh runs at a time.
  function createLock() {
    try {
      fs.mkdirSync(dir, { recursive: true });
      fs.writeFileSync(lockFile, String(process.pid), { flag: 'wx' });
      return true;
    } catch {
      return false;
    }
  }

  // Writes to a temporary file first, so readers never see half a file.
  function writeJson(file, value) {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    const tmp = `${file}.${process.pid}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(value, null, 2));
    for (let attempt = 1; ; attempt++) {
      try {
        return fs.renameSync(tmp, file);
      } catch (e) {
        // Windows refuses to replace a file while another process reads it.
        if (attempt === RENAME_ATTEMPTS || !['EPERM', 'EACCES', 'EBUSY'].includes(e.code)) {
          remove(tmp);
          throw e;
        }
        Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 10 * attempt);
      }
    }
  }

  return {
    readUsage: () => readJson(usageFile),
    saveUsage: (usage) => writeJson(usageFile, usage),
    readTask: (session) => readJson(sessionFile(session)),
    saveTask: (session, task) => writeJson(sessionFile(session), task),
    clearTask: (session) => remove(sessionFile(session)),
    readWarned: (reader) => readJson(warnedFile(reader)),
    saveWarned: (reader, warned) => writeJson(warnedFile(reader), warned),
    // Tools can run in parallel, and then several hooks want to give the same warning at the
    // same moment. Only one of them can create the file, so only one gets to speak.
    claimWarning(reader, now) {
      const file = path.join(dir, 'warned', `${path.basename(warnedFile(reader), '.json')}.claim`);
      try {
        fs.mkdirSync(path.dirname(file), { recursive: true });
        fs.writeFileSync(file, '', { flag: 'wx' });
        return true;
      } catch {
        try {
          if (now - fs.statSync(file).mtimeMs < SAME_MOMENT) return false;
          fs.utimesSync(file, now / 1000, now / 1000);
          return true;
        } catch {
          return false;
        }
      }
    },
    lockRefresh(now) {
      if (createLock()) return true;
      try {
        // A refresh that was killed leaves its lock behind.
        if (now - fs.statSync(lockFile).mtimeMs < LOCK_EXPIRES) return false;
        remove(lockFile);
      } catch {
        return false;
      }
      return createLock();
    },
    unlockRefresh: () => remove(lockFile),
    // Removes the files of sessions that ended long ago. Costs are kept.
    prune(now = Date.now()) {
      for (const folder of ['sessions', 'warned']) {
        const names = fs.existsSync(path.join(dir, folder)) ? fs.readdirSync(path.join(dir, folder)) : [];
        for (const name of names) {
          const file = path.join(dir, folder, name);
          if (now - fs.statSync(file).mtimeMs > KEEP_SESSIONS) remove(file);
        }
      }
    },
    readScan: () => readJson(scanFile),
    saveScan: (scan) => writeJson(scanFile, scan),
    clearScan: () => remove(scanFile),
    readHistory: () => readJson(historyFile) || [],
    saveHistory: (records) => writeJson(historyFile, records),
    addCost(record) {
      fs.mkdirSync(dir, { recursive: true });
      fs.appendFileSync(costsFile, `${JSON.stringify(record)}\n`);
    },
    readCosts() {
      let text;
      try {
        text = fs.readFileSync(costsFile, 'utf8');
      } catch {
        return [];
      }
      return text.split('\n').flatMap((line) => {
        try {
          return line ? [JSON.parse(line)] : [];
        } catch {
          return []; // skip a damaged line, keep the rest
        }
      });
    },
  };
}

module.exports = { openStorage };
