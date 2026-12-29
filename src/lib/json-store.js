// JSON persistence. By default, flat files with atomic writes (tmp + rename).
// Where there is no disk (cloudflare/worker.mjs) another backend takes over with
// the same contract: both calls synchronous, so a read-modify-write is never
// interrupted.
const fs = require('fs');
const path = require('path');
const { DATA_DIR } = require('../config');

const dataFile = (f) => path.join(DATA_DIR, f);

const disk = {
  read: (file) => JSON.parse(fs.readFileSync(dataFile(file), 'utf-8')),
  write(file, data) {
    const fp = dataFile(file);
    const tmp = fp + '.tmp';
    fs.writeFileSync(tmp, JSON.stringify(data, null, 2));
    fs.renameSync(tmp, fp);
  },
};
let backend = disk;

// `read` throws or returns undefined when there is nothing under that name.
function readJSON(file, fallback) {
  try {
    return backend.read(file) ?? fallback;
  } catch {
    return fallback;
  }
}
const writeJSON = (file, data) => backend.write(file, data);
const useBackend = (other) => (backend = other);

module.exports = { readJSON, writeJSON, useBackend };
