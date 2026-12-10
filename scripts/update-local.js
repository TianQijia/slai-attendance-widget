// Deploy only the tested Chrome archive into an existing unpacked installation.
// No profile edits, network downloads or elevated permissions.
const fs = require('node:fs');
const path = require('node:path');
const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const { unzipSync } = require('fflate');
const { root, audit } = require('./audit');

function replace(file, bytes) {
  const temp = file + '.' + randomUUID() + '.tmp';
  fs.writeFileSync(temp, bytes, { flag: 'wx' });
  try { fs.renameSync(temp, file); }
  finally { if (fs.existsSync(temp)) fs.unlinkSync(temp); }
}

function deploy(directory, archive, names) {
  const target = fs.realpathSync(directory);
  const files = unzipSync(archive);
  assert.deepEqual(Object.keys(files).sort(), [...names].sort(), 'Unexpected ZIP contents');
  const manifest = JSON.parse(Buffer.from(files['manifest.json']));
  const old = JSON.parse(fs.readFileSync(path.join(target, 'manifest.json'), 'utf8'));
  assert(old.name === manifest.name && old.background?.service_worker === manifest.background.service_worker &&
    !old.update_url && !old.key, 'Target must be the existing unpacked SLAI widget');
  assert(/^\d+\.\d+\.\d+$/.test(old.version) && /^\d+\.\d+\.\d+$/.test(manifest.version), 'Invalid release version');
  assert(manifest.version.localeCompare(old.version, 'en', { numeric: true }) > 0, 'Increase the version before deploying');

  // Preflight every destination before touching any runtime file. Leave
  // unrelated files alone and refuse symlinked paths into other directories.
  const changes = [];
  for (const name of [...names.filter(n => n !== 'manifest.json'), 'manifest.json']) {
    assert(/^[\w.-]+(?:\/[\w.-]+)*$/.test(name) && !name.split('/').includes('..'), 'Unsafe archive path');
    const file = path.join(target, name);
    assert(fs.realpathSync(path.dirname(file)) === path.dirname(file), 'Unexpected destination directory');
    const exists = fs.existsSync(file);
    if (exists) assert(fs.lstatSync(file).isFile(), 'Expected a regular file');
    const before = exists ? fs.readFileSync(file) : null;
    if (!before?.equals(files[name])) changes.push({ name, file, before });
  }
  const written = [];
  try {
    for (const change of changes) {
      replace(change.file, files[change.name]);
      written.push(change);
      assert(fs.readFileSync(change.file).equals(files[change.name]), 'File verification failed: ' + change.name);
    }
  } catch (error) {
    for (const { file, before } of written.reverse()) {
      if (before) replace(file, before);
      else fs.unlinkSync(file);
    }
    throw error;
  }
  return { from: old.version, to: manifest.version };
}

if (require.main === module) {
  const config = path.join(root, 'local-data', 'chrome-extension-path.txt');
  const directory = process.argv[2] || (fs.existsSync(config) && fs.readFileSync(config, 'utf8').trim());
  assert(directory, 'Pass the existing Chrome extension directory to npm run update:local -- "<directory>"');
  const { archive } = audit();
  const version = require('../package.json').version;
  const zip = fs.readFileSync(path.join(root, 'dist', `slai-attendance-widget-v${version}.zip`));
  const files = unzipSync(zip);
  for (const name of archive) {
    const source = ['LICENSE', 'PRIVACY.md'].includes(name) ? name : path.join('extension', name);
    assert(fs.readFileSync(path.join(root, source)).equals(files[name]), 'ZIP differs from source: ' + name);
  }
  const { from, to } = deploy(directory, zip, archive);
  fs.mkdirSync(path.dirname(config), { recursive: true });
  fs.writeFileSync(config, fs.realpathSync(directory) + '\n');
  console.log(`Updated local files from ${from} to ${to}. Chrome 1.6.0 widget needs one Reload. Widget 1.6.1+ checks locally every five minutes.`);
}

module.exports = { deploy };
