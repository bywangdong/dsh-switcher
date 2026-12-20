import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readdir, readFile } from 'node:fs/promises';
import { runInNewContext } from 'node:vm';
import { quickClient, historyClient, bundle } from '../scripts/clients.mjs';

function registration(source) {
  const registrations = [];
  runInNewContext(source, { window: { __ModuleLoader__: { load(entry) { registrations.push(entry); } } } });
  assert.equal(registrations.length, 1);
  return registrations[0];
}

test('history declares its own status scope on DSH hosts with a nested service', async () => {
  const history = registration(await historyClient()).factory();
  const started = [];
  const scope = { effect: (_, name) => started.push(name) };
  history.apply({
    uiSession: { get sessionStatus() { throw new Error('missing injection'); } },
    inject(names, install) {
      assert.deepEqual([...names], ['uiSession.sessionStatus']);
      install(scope);
    },
  });
  assert.deepEqual(started, ['dsh-session-search: history']);
  history.apply({ ...scope, uiSession: { sessionStatus: {} } });
  assert.equal(started.length, 2);
});

test('the original Ctrl+Tab client stays byte-identical to the 0.1.14-dev.11 release', async () => {
  const source = await quickClient();
  assert.equal(createHash('sha256').update(source).digest('hex'),
    'be90fe7c1bd8f5be3535fbe9ef5290ff2f121df217774956a172b86067d4cc16');
  assert.doesNotMatch(source, /dsh-session-search|dsh-picker|dsh-history|dsh-switcher:search/);
});

test('the two standalone clients keep their own factories, styles and imports', async () => {
  const [quick, history] = await Promise.all([quickClient(), historyClient()]);
  const combined = bundle(quick, history);
  const original = registration(quick), search = registration(history);
  assert.equal(original.id, 'dsh-switcher');
  assert.equal(search.id, 'dsh-session-search');
  assert.equal(registration(combined).id, original.id);
  assert.ok(combined.includes(original.factory.toString()));
  assert.ok(combined.includes(search.factory.toString()));
  assert.doesNotMatch(history, /mountSwitcher|createHostAdapter|SwitchCycle|installSwitcherKeyboard|\.dsh-switcher|dsh-switcher\.(prefs|mru|activity)|--sw-/);
  const folder = new URL('../src/plugin/search/', import.meta.url);
  for (const name of await readdir(folder)) {
    const source = await readFile(new URL(name, folder), 'utf8');
    assert.doesNotMatch(source, /\.\.\/|@import|import\s*\(/, name);
  }
});
