'use strict';
// The only module that touches the data folder.
//   usage.json           latest reading
//   sessions/<id>.json   current task per session, so sessions never overwrite each other
//   costs.jsonl          one line per finished task, only ever appended to

const fs = require('node:fs');
const path = require('node:path');

function openStorage(dir) {
  const sessionFile = (id) => path.join(dir, 'sessions', `${String(id).replace(/[^\w-]/g, '_')}.json`);
  const costsFile = path.join(dir, 'costs.jsonl');

  function readJson(file) {
    try {
      return JSON.parse(fs.readFileSync(file, 'utf8'));
    } catch {
      return null;
    }
  }

  // Writes to a temporary file first, so readers never see half a file.
  function writeJson(file, value) {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    const tmp = `${file}.${process.pid}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(value, null, 2));
    fs.renameSync(tmp, file);
  }

  return {
    saveUsage: (usage) => writeJson(path.join(dir, 'usage.json'), usage),
    readTask: (session) => readJson(sessionFile(session)),
    saveTask: (session, task) => writeJson(sessionFile(session), task),
    clearTask(session) {
      // Not fs.rmSync: Node 24.12 on Windows was seen to leave the file behind without an error.
      try {
        fs.unlinkSync(sessionFile(session));
      } catch (e) {
        if (e.code !== 'ENOENT') throw e;
      }
    },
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
