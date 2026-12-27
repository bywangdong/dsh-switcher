import { readFile } from 'node:fs/promises';

async function compile(folder, modules, sheet, constant) {
  const read = name => readFile(new URL('../src/plugin/' + folder + name, import.meta.url), 'utf8');
  let client = await read('client.js');
  for (const name of modules) {
    const source = (await read(name + '.js'))
      .replace(/^import\b[\s\S]*?\bfrom\s+['"][^'"]+['"];\r?\n/gm, '')
      .replace(/^export /gm, '');
    client = client.replace('/* BUILD_' + name.toUpperCase() + ' */', () => source);
  }
  const css = await read(sheet);
  return client.replace('/* BUILD_CSS */', () => 'const ' + constant + ' = ' + JSON.stringify(css) + ';');
}

export const quickClient = () => compile('',
  ['core', 'motion', 'host', 'keyboard', 'view', 'settings'], 'switcher.css', 'SWITCHER_CSS');
export const historyClient = () => compile('search/',
  ['discovery', 'host', 'model', 'icons', 'picker', 'shortcuts', 'controller'], 'picker.css', 'SEARCH_CSS');

// DSH accepts one ./client registration per package. Retain the two factories
// verbatim, dropping only their standalone registration calls.
function definition(client) {
  const prefix = 'window.__ModuleLoader__.load(';
  const entry = client.trim();
  if (!entry.startsWith(prefix) || !entry.endsWith(');')) throw new Error('Invalid DSH client entry');
  return entry.slice(prefix.length, -2);
}

export function bundle(quick, history) {
  return `window.__ModuleLoader__.load({
  id: 'dsh-switcher',
  factory(require) {
    const quick = (${definition(quick)}).factory(require);
    const history = (${definition(history)}).factory(require);
    return {
      inject: quick.inject,
      apply(ctx) {
        quick.apply(ctx);
        try {
          if (typeof ctx.inject === 'function') ctx.inject(history.inject, scope => history.apply(scope));
          else history.apply(ctx);
        }
        catch (error) { console.warn('[Session Search] Could not start', error); }
      },
    };
  },
});
`;
}
