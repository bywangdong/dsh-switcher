import { mkdir, writeFile, rename } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { quickClient, historyClient, bundle } from './clients.mjs';

const root = new URL('../', import.meta.url);
async function emit(path, source) {
  const target = fileURLToPath(new URL(path, root)), temporary = target + '.next';
  await writeFile(temporary, source);
  await rename(temporary, target);
}

const target = process.argv[2] || 'package';
await mkdir(new URL('dist/', root), { recursive: true });
if (target === 'quick') {
  await emit('dist/quick.js', await quickClient());
} else if (target === 'search') {
  await emit('dist/search.js', await historyClient());
} else if (target === 'package') {
  await mkdir(new URL('lib/', root), { recursive: true });
  const [quick, history] = await Promise.all([quickClient(), historyClient()]);
  await emit('lib/client.js', bundle(quick, history));
  await emit('lib/index.js', '// Client-only plugin. No host tools or service replacements.\nexport function apply() {}\n');
} else {
  throw new Error('Unknown build target ' + target);
}
