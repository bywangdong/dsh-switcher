import test from 'node:test';
import assert from 'node:assert/strict';
import { searchPlan, createSearchSource, messageProvider } from '../src/plugin/search/host.js';
import { pickerCatalog, localMatches, mergeMessageHits, messageLookup } from '../src/plugin/search/discovery.js';
import { PickerModel, pickerLookup } from '../src/plugin/search/model.js';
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
  const catalog = statuses => {
    const { ordered, state } = plan(statuses);
    return pickerCatalog(ordered, 's0', snapshot, workspaces, 'zh', state);
  };
  return { byId, plan, catalog };
}

test('the catalog includes the current session and excludes side chats, subagents, blanks and archives', () => {
  const { plan } = fixture();
  assert.deepEqual(plan().ordered.slice(0, 3), ['s0', 's1', 's2']);
  assert.equal(plan().ordered.length, 14);
  assert.deepEqual(plan(new Map([['s7', { running: true }]])).ordered, plan().ordered);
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
  assert.equal(plan.origin, 'parent');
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
  assert.equal(source.load().catalog.all.find(row => row.current).id, 'c');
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

test('multi-term local search includes the current session and all projects, with bounded CJK matching', () => {
  const c = fixture().catalog();
  assert.equal(localMatches(c, '自定义')[0].current, true);
  assert.equal(localMatches(c, 'THREAD ２')[0].id, 's2');
  assert.equal(localMatches(c, 'SPLITS 分拖')[0].id, 's13');
  assert.equal(localMatches(c, '   '), c.all);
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

test('identity, not title or cwd, separates project groups, and ties retain visit order', () => {
  const { catalog } = fixture();
  const states = new Map([
    ['s0', { running: true }], ['s12', { pendingInteraction: { kind: 'question' } }],
    ['s13', { completionUnread: true }], ['s9', { completionUnread: true }],
    ['s17', { completionUnread: true }], ['s15', { completionUnread: true }],
  ]);
  const model = new PickerModel(catalog(states), true);
  assert.deepEqual(model.projects.map(p => p.name), ['未分组', 'Splits', 'Shortcutter', 'Shortcutter']);
  assert.deepEqual(model.projects.map(p => p.signals[0].ids), [['s9'], ['s13'], ['s12'], ['s0']]);
  model.priority = false;
  model.rebuild();
  assert.deepEqual(model.projects.map(p => p.rows[0].id), ['s0', 's1', 's12', 's13']);
  assert.equal(model.active.rows[0].id, 's1');
  assert.equal(model.projects.flatMap(p => p.rows).length, 14);
  assert.equal(model.projects[0].signals[0].kind, 'running');
});

test('mixed signals count distinct destinations, cycle, and keep the selected ID as a project moves', () => {
  const { catalog } = fixture();
  const states = new Map([
    ['s1', { completionUnread: true }], ['s8', { completionUnread: true }],
    ['s4', { running: true }], ['s2', { pendingInteraction: { kind: 'question' } }],
    ['s13', { completionUnread: true, completionFailed: true }],
  ]);
  const model = new PickerModel(catalog(states), true);
  const project = model.active;
  assert.deepEqual(project.signals.map(s => s.kind), ['unread', 'pending', 'running']);
  assert.equal(model.projects[1].signals[0].kind, 'failed');
  model.jump(project, project.signals[0]);
  assert.equal(model.selected.id, 's1');
  model.jump(project, project.signals[0]);
  assert.equal(model.selected.id, 's8');
  states.delete('s1');
  model.catalog = catalog(states);
  model.rebuild();
  assert.deepEqual(model.active.signals[0].ids, ['s8']);
  states.delete('s8');
  model.catalog = catalog(states);
  model.rebuild();
  assert.equal(model.projectIndex, 1);
  assert.equal(model.selected.id, 's8');
  assert.equal(model.active.signals[0].kind, 'pending');
  model.search('Thread 4');
  assert.equal(model.count, 1);
  assert.equal(model.active.signals.length, 2);
});

test('project and row navigation, scoping, broadening, late matches and project removal', () => {
  const { catalog } = fixture();
  const model = new PickerModel(catalog(), true);
  model.move(1);
  assert.equal(model.active.name, '未分组');
  model.changeColumn();
  model.move(1);
  assert.equal(model.selected.id, 's2');
  model.scopeTo(model.active.id);
  model.search('分屏拖动');
  assert.equal(model.count, 0);
  assert.equal(model.selected, undefined);
  model.scopeTo(undefined);
  assert.equal(model.selected.id, 's13');
  model.messageHits = [{ sessionId: 's0', snippet: '分屏拖动' }];
  model.rebuild();
  assert.equal(model.selected.id, 's13');
  model.scopeTo(model.active.id);
  model.catalog = catalog();
  model.catalog.byGroup.delete(model.scope);
  model.catalog.projects = model.catalog.projects.filter(p => p.id !== model.scope);
  model.catalog.all = model.catalog.all.filter(r => r.group !== model.scope);
  model.rebuild();
  assert.equal(model.scope, undefined);
  assert.equal(model.selected.id, 's0');
});

test('0.4 streamed search prefers the bounded stream, reports coverage, handles disabled and cancelled streams', async () => {
  const pages = [];
  const provider = messageProvider({
    search: () => assert.fail('legacy provider called'),
    async *searchStream(request, signal) {
      assert.equal(request.archived, 'exclude');
      assert.equal(request.expanded, true);
      assert.ok(signal);
      if (request.query === 'off') { yield { type: 'done', available: false, complete: true }; return; }
      yield { type: 'matches', items: [{ sessionId: 'a' }] };
      yield { type: 'matches', items: [{ sessionId: 'b' }] };
      yield { type: 'done', available: true, hasMore: true, complete: false };
    },
  });
  const ctrl = new AbortController();
  const page = await provider('term', ctrl.signal, value => pages.push(value.items.length));
  assert.deepEqual(pages, [1, 2]);
  assert.equal(page.complete, false);
  assert.equal(page.hasMore, true);
  assert.equal((await provider('off', ctrl.signal)).available, false);
  await assert.rejects(provider('term', ctrl.signal, () => ctrl.abort()), { name: 'AbortError' });
});

test('project plus message searches a second phrase only in matching projects', async () => {
  const model = new PickerModel(fixture().catalog(), true);
  const calls = [];
  const lookup = pickerLookup(async text => {
    calls.push(text);
    return { items: text === '掉帧' ? [{ sessionId: 's1' }, { sessionId: 's13' }] : [] };
  }, model, 0);
  const page = await new Promise(resolve => lookup.run('Splits 掉帧', resolve));
  assert.deepEqual(calls, ['Splits 掉帧', '掉帧']);
  assert.deepEqual(page.items, [{ sessionId: 's13' }]);
});

test('a cold title uses the index instead of the cwd or session ID without duplicating the title as an excerpt', () => {
  const snapshot = { byId: { s: { cwd: '/sandbox/Orchid', displayTitle: 'Orchid' } } };
  const catalog = pickerCatalog(['s'], null, snapshot, {}, 'zh', new Map());
  const page = [{ sessionId: 's', title: '工作区的顺序', snippet: '工作区的顺序', field: 'title' }];
  const [hit] = mergeMessageHits(catalog, [], page);
  assert.equal(hit.title, '工作区的顺序');
  assert.equal(hit.snippet, undefined);
  assert.equal(catalog.all[0].title, '未命名会话');
  const results = mergeMessageHits(catalog, catalog.all, [{ ...page[0], field: 'prompt', snippet: '测试内容' }]);
  assert.equal(results.length, 1);
  assert.equal(results[0].snippet, '测试内容');
});

test('only a building index is retried, with a bounded continuation and no duplicate hits', async () => {
  const requests = [];
  const search = messageProvider({
    async *searchStream(request) {
      requests.push(request);
      yield { type: 'matches', items: [{ sessionId: 'a' }] };
      if (request.continuation) yield { type: 'matches', items: [{ sessionId: 'b' }] };
      yield { type: 'done', complete: false, progress: { state: request.continuation ? 'settled' : 'indexing' } };
    },
  });
  const result = await search('term', new AbortController().signal);
  assert.equal(requests.length, 2);
  assert.equal(requests[1].continuation, true);
  assert.deepEqual(result.items.map(hit => hit.sessionId), ['a', 'b']);
  assert.equal(result.complete, false);
});

test('workspace IDs keep identical labels and paths distinct through live workspace reorder', () => {
  const items = ['a', 'b'].map(id => ({ workspaceId: id, title: 'Shared', path: '/tmp/Shared', sessionIds: [id] }));
  const snapshot = { byId: { a: { title: 'A' }, b: { title: 'B' } } };
  const catalog = () => pickerCatalog(['a', 'b'], null, snapshot, { items }, 'en', new Map());
  const model = new PickerModel(catalog(), true);
  model.scopeTo(model.projects[1].id);
  items.reverse();
  model.catalog = catalog();
  model.rebuild();
  assert.equal(model.active.id, 'ws:b');
  assert.equal(model.selected.title, 'B');
  assert.equal(model.rows.length, 1);
});
