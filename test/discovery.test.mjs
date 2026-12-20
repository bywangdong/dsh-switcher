import test from 'node:test';
import assert from 'node:assert/strict';
import { searchPlan, createSearchSource } from '../src/plugin/search/host.js';
import { pickerCatalog, localMatches, mergeMessageHits, messageLookup } from '../src/plugin/search/discovery.js';
import { isSearchKey, installPickerShortcuts, PICKER_REQUEST } from '../src/plugin/search/shortcuts.js';

function fixture() {
  const ids = Array.from({ length: 18 }, (_, i) => 's' + i);
  const byId = Object.fromEntries(ids.map((id, i) => [id, { title: 'Thread ' + i, updatedAt: 100 - i }]));
  byId.s0.title = '评估自定义搜索表单';
  byId.s11.title = '确认会话搜索能力';
  byId.s12.title = '工作区搜索';
  byId.s13.title = '分屏拖动';
  byId.s14.blank = true;
  byId.s15.origin = 'side';
  byId.s16.origin = 'subagent';
  const snapshot = { ids, byId };
  const workspaces = { archivedSessionIds: ['s17'], items: [
    { title: 'Shortcutter', sessionIds: ['s0', 's11'] },
    { title: 'Shortcutter', sessionIds: ['s12'] },
    { title: 'Splits', sessionIds: ['s13'] },
  ] };
  const plan = (statuses = new Map()) => searchPlan(snapshot, workspaces, 's0',
    [['s0', 5], ['s15', 4], ['s16', 3], ['s17', 2], ['s1', 1]], statuses);
  const catalog = () => pickerCatalog(plan().ordered, plan().cards, 's0', snapshot, workspaces, 'zh');
  return { byId, plan, catalog };
}

test('five destinations exclude the origin, even after filtering side chats, subagents, blanks and archives', () => {
  const { plan } = fixture();
  assert.deepEqual(plan().cards, ['s1', 's2', 's3', 's4', 's5']);
  assert.equal(plan().ordered.length, 14);
  assert.deepEqual(plan(new Map([['s7', { running: true }]])).cards, ['s1', 's7', 's2', 's3', 's4']);
});

test('only delegated activity rolls up, while side chats and hidden children stay out of results', () => {
  const snapshot = {
    ids: ['parent', 'child', 'side', 'other'],
    byId: { parent: {}, child: {}, side: { origin: 'side', parentId: 'other' }, other: {} },
    projectionsBySession: { parent: { values: { subagentCatalog: [{ id: 'child' }] } } },
  };
  const plan = searchPlan(snapshot, {}, 'child', [], new Map([
    ['child', { running: true }], ['side', { completionUnread: true }],
  ]));
  assert.deepEqual(plan.ordered, ['parent', 'other']);
  assert.deepEqual(plan.cards, ['other']);
  assert.equal(plan.state.get('parent').running, true);
  assert.ok(!plan.state.get('other').unread);
});

test('search tracks its own visits, requests messages on demand and leaves no subscriptions behind', async () => {
  const ids = ['a', 'b', 'c'], byId = { a: {}, b: {}, c: {} };
  const calls = [], opened = [], writes = new Map(), archived = [];
  let visit, current = 'a';
  const mounted = { getSnapshot: () => current, subscribe(fn) { visit = fn; return () => { visit = null; }; } };
  const ctx = {
    sidebarRight: { mounted },
    sessions: {
      list: { getSnapshot: () => ({ ids, byId }) },
      search: async (query, signal) => {
        calls.push([query, signal]);
        return query === 'err' ? { ok: false, error: { message: 'private' } }
          : { ok: true, value: { items: [{ sessionId: 'b', snippet: query }] } };
      },
    },
    workspaces: { list: { getSnapshot: () => ({ items: [], archivedSessionIds: archived }) } },
    uiWorkspace: { openSession: id => opened.push(id) },
    locale: { getSnapshot: () => ({ active: 'zh' }) },
  };
  const source = createSearchSource(ctx, {
    getItem(key) { assert.equal(key, 'dsh-session-search.visits.v1'); return null; },
    setItem(key, value) { writes.set(key, value); },
  });
  current = 'c'; visit();
  assert.deepEqual([...writes.keys()], ['dsh-session-search.visits.v1']);
  assert.deepEqual(source.load().cards, ['a', 'b']);
  assert.equal(calls.length, 0);
  const { signal } = new AbortController();
  assert.equal((await source.searchMessages('term', signal)).items[0].sessionId, 'b');
  assert.deepEqual(calls, [['term', signal]]);
  await assert.rejects(source.searchMessages('err', signal), /^Error: Session search unavailable$/);
  archived.push('b');
  for (const id of ['a', 'b', 'c']) source.open(id);
  assert.deepEqual(opened, ['a']);
  source.destroy();
  assert.equal(visit, null);
});

test('four recent suggestions and one matching older title, or simple recency without a project match', () => {
  const { plan, catalog, byId } = fixture();
  const rest = catalog().rest.map(r => r.id);
  assert.deepEqual(rest.slice(0, 6), ['s6', 's7', 's8', 's9', 's11', 's10']);
  assert.equal(new Set([...plan().cards, ...rest, 's0']).size, 14);
  assert.equal(rest.length, 8);
  byId.s11.title = '评估快捷键';
  assert.equal(catalog().rest[4].id, 's10');
});

test('multi-term local search includes the current session and cards, with bounded CJK matching', () => {
  const c = fixture().catalog();
  assert.equal(localMatches(c, '自定义')[0].current, true);
  assert.equal(localMatches(c, 'THREAD ２')[0].id, 's2');
  assert.equal(localMatches(c, 'SPLITS 分拖')[0].id, 's13');
  assert.equal(localMatches(c, '   '), c.rest);
  const local = localMatches(c, '自定义');
  const results = mergeMessageHits(c, local, ['s0', 's15', 's16', 's17', 's2', 's2', 'unknown']
    .map(sessionId => ({ sessionId, snippet: '聊天\n   内容' })));
  assert.deepEqual(results.map(r => r.id), ['s0', 's2']);
  assert.equal(results[1].snippet, '聊天 内容');
});

test('late message results and rejected cancelled requests cannot repaint a newer query', async () => {
  const calls = [], seen = [];
  const lookup = messageLookup((query, signal) => new Promise((resolve, reject) => {
    calls.push({ query, signal, resolve, reject });
  }), 0);
  const tick = () => new Promise(resolve => setTimeout(resolve, 5));
  lookup.run('old', result => seen.push(result)); await tick();
  lookup.run('new', result => seen.push(result)); await tick();
  assert.equal(calls[0].signal.aborted, true);
  calls[1].resolve('new'); calls[0].resolve('old'); await tick();
  lookup.run('leaving', result => seen.push(result)); await tick();
  lookup.cancel(); calls[2].reject(new Error('disposed')); await tick();
  assert.deepEqual(seen, ['new']);
});

test('desktop shortcut honors the accepted native binding, revision, conflicts and menu action', () => {
  const command = { id: 'session.search', binding: { code: 'KeyP', modifiers: ['meta', 'shift'] }, conflicts: [] };
  const shortcuts = { catalog: { getSnapshot: () => [command] }, config: { getSnapshot: () => ({ revision: 8 }) } };
  const input = { revision: 8, code: 'KeyP', meta: true, shift: true };
  assert(isSearchKey(input, shortcuts));
  assert(!isSearchKey({ ...input, revision: 7 }, shortcuts));
  assert(!isSearchKey({ ...input, shift: false }, shortcuts));
  assert(!isSearchKey({ code: 'KeyK', meta: true }, shortcuts));
  command.conflicts = ['another.command'];
  assert(!isSearchKey(input, shortcuts));
  assert(isSearchKey({ kind: 'menu', commandId: 'session.search' }, shortcuts));
});

test('Shortcutter receives a synchronous acknowledgement only while the overlay can open', () => {
  const win = new EventTarget();
  let native, opened = 0, allowed = true;
  win.dshDesktop = { keyboard: { subscribe(fn) { native = fn; return () => { native = null; }; } } };
  const controller = { openPicker() { if (!allowed) return false; opened++; return true; } };
  const trigger = () => win.dispatchEvent(new Event(PICKER_REQUEST, { cancelable: true }));
  assert.equal(trigger(), true);
  const stop = installPickerShortcuts(win, controller);
  assert.equal(trigger(), false);
  native({ kind: 'keyboard', code: 'KeyK', meta: true });
  assert.equal(opened, 2);
  allowed = false; assert.equal(trigger(), true);
  stop();
  assert.equal(trigger(), true); assert.equal(native, null);
});
