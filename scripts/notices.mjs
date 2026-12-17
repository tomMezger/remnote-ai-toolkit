// Run after scripts/build.mjs. Everything needed for this step is local.
import { createHash } from 'node:crypto';
import { readFileSync, readdirSync, writeFileSync } from 'node:fs';

const read = file => readFileSync(file, 'utf8').replaceAll('\r\n', '\n').trimEnd();
const lock = JSON.parse(read('package-lock.json')).packages;
const inputs = JSON.parse(read('build/inputs.json'));
const dirs = new Set(['node_modules/esbuild']); // generated runtime helpers
for (const input of inputs) {
  const file = input.replaceAll('\\', '/');
  if (file.startsWith('src/')) continue;
  // Account for scoped names and nested dependencies with different versions.
  const dir = file.match(/^(?:node_modules\/(?:@[^/]+\/)?[^/]+\/)+/)?.[0].slice(0, -1);
  if (!dir || !lock[dir] || file.split('/').includes('..')) {
    throw new Error('Review new bundle input: ' + file);
  }
  dirs.add(dir);
}

const sections = [
  'RemNote AI Toolkit | Third-party notices\n' +
  '=======================================\n\n' +
  'These notices cover the JavaScript bundles and generated runtime helpers.\n' +
  'Each component retains its own terms. Keep this file with the distribution.'
];
for (const dir of [...dirs].sort()) {
  const {name, version, license} = JSON.parse(read(dir + '/package.json'));
  if (!license || version !== lock[dir].version || license !== lock[dir].license) {
    throw new Error('Check installed version and license for ' + name);
  }
  const title = name + '@' + version + ' | ' + license;
  if (name === '@remnote/plugin-sdk') {
    // This npm archive ships a prebuilt bundle with no separate LICENSE.
    // Its embedded packages are invisible to the esbuild dependency graph.
    const hash = createHash('sha256').update(readFileSync(dir + '/dist/index.js')).digest('hex');
    if (version !== '0.0.46' || hash !== '50553350d166343e7e342482990c33c7812c144c837e6acac1bb6f92a082a6b6') {
      throw new Error('Review the embedded libraries and update licenses/remnote-sdk.txt.');
    }
    sections.push(title + '\n\n' + read('licenses/remnote-sdk.txt'));
    continue;
  }
  const files = readdirSync(dir).filter(f => /^(?:licen[cs]e|copying|notice)(?:\.(?:txt|md))?$/i.test(f)).sort();
  if (!files.some(f => /^(?:licen[cs]e|copying)/i.test(f))) {
    throw new Error('Missing license for ' + title);
  }
  const notices = files.map(file => read(dir + '/' + file));
  if (notices.some(text => !text.trim())) throw new Error('Empty notice for ' + title);
  sections.push(title + '\nhttps://www.npmjs.com/package/' + name + '/v/' + version +
    '\n\n' + notices.join('\n\n'));
}

// These packages credit additional sources in comments removed by bundling.
// Check those comments again when upgrading them.
for (const [name, version] of Object.entries({
  '@remnote/plugin-sdk':'0.0.46', 'ws':'8.23.3', 'zod':'4.6.7', 'ajv':'8.20.0', 'ajv-formats':'3.0.1'
})) {
  const dir = 'node_modules/' + name;
  if (!dirs.has(dir) || lock[dir].version !== version) {
    throw new Error('Review source notices for ' + name + ' in licenses/.');
  }
}
sections.push(read('licenses/source-notices.txt'));
const file = 'build/THIRD_PARTY_NOTICES.txt';
writeFileSync(file, sections.join('\n\n' + '-'.repeat(72) + '\n\n') + '\n');
console.log('Wrote ' + file + ' for ' + dirs.size + ' packages and their source credits.');
