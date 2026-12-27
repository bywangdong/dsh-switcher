import { pickerCatalog } from './discovery.js';

const SEARCH_VISITS = 'dsh-session-search.visits.v1';

export function timestamp(value) {
  if (typeof value === 'number') return value < 1e11 ? value * 1000 : value;
  return Date.parse(value) || 0;
}

// DSH lists main sessions separately, but some versions also include child
// summaries and catalog projections. Use those only to identify the parent
// and its live activity. A side conversation never contributes activity.
function searchIndex(snapshot, statuses, archived) {
  const { ids = [], byId = {}, projectionsBySession = {} } = snapshot;
  const roots = new Set(ids), owners = new Map(), state = new Map();
  for (const [parent, projection] of Object.entries(projectionsBySession)) {
    const children = projection?.values?.subagentCatalog;
    if (Array.isArray(children)) for (const child of children) if (child?.id) owners.set(child.id, parent);
  }
  for (const [id, row] of Object.entries(byId)) {
    if (!row || row.origin === 'side' || row.origin === 'subagent' || row.delegationDepth > 0 || !roots.has(id)) {
      owners.set(id, row?.parentId || row?.parentSessionId || row?.parentSession || owners.get(id));
    }
  }
  function root(id) {
    const seen = new Set();
    while (owners.has(id)) {
      if (seen.has(id)) return;
      seen.add(id);
      id = owners.get(id);
    }
    if (roots.has(id) && byId[id]) return id;
  }
  for (const id of new Set([...ids, ...owners.keys()])) {
    const parent = root(id);
    if (!parent || archived.has(id) || byId[id]?.origin === 'side') continue;
    const item = state.get(parent) || {};
    const status = statuses?.get(id);
    item.pending ||= status?.pendingInteraction?.kind || !!status?.pendingInteraction;
    item.running ||= status?.running ?? byId[id]?.running;
    item.unread ||= status?.completionUnread;
    item.failed ||= status?.completionUnread && status?.completionFailed;
    state.set(parent, item);
  }
  return { root, state };
}

export function searchPlan(snapshot, workspaces, current, visits, statuses) {
  const archived = new Set(workspaces.archivedSessionIds);
  const { root, state } = searchIndex(snapshot, statuses, archived);
  const origin = root(current);
  const seen = new Map(visits);
  const dates = new Map();
  const ordered = [];
  for (const id of snapshot.ids || []) {
    const row = snapshot.byId?.[id];
    if (root(id) !== id || archived.has(id) || !row) continue;
    if (row.blank && !row.retainedBy?.draft && id !== origin) continue;
    dates.set(id, timestamp(row.updatedAt));
    ordered.push(id);
  }
  ordered.sort((a, b) => (seen.get(b) || 0) - (seen.get(a) || 0) || dates.get(b) - dates.get(a));
  return { origin, ordered, state };
}

// Retry only while the host is actively indexing. Cancelling an old query
// also cancels a pending retry. Never fetch individual chat histories.
function waitForIndex(delay, signal) {
  return new Promise(resolve => {
    function finish() {
      clearTimeout(timer);
      signal.removeEventListener('abort', finish);
      resolve();
    }
    const timer = setTimeout(finish, delay);
    signal.addEventListener('abort', finish, { once: true });
  });
}

export function messageProvider(sessions) {
  if (typeof sessions.searchStream === 'function') {
    return async (query, signal, progress) => {
      const hits = new Map();
      const request = { query, archived: 'exclude', expanded: true };
      for (let attempt = 0; ; attempt++) {
        if (attempt) {
          await waitForIndex(attempt * 450, signal);
          signal.throwIfAborted();
        }
        let done;
        const page = attempt ? { ...request, continuation: true } : request;
        for await (const frame of sessions.searchStream(page, signal)) {
          signal.throwIfAborted();
          if (frame.type === 'done') { done = frame; break; }
          if (frame.type !== 'matches') continue;
          const size = hits.size;
          for (const item of frame.items) hits.set(item.sessionId, item);
          if (hits.size !== size) progress?.({ items: [...hits.values()] });
        }
        signal.throwIfAborted();
        if (attempt < 2 && done?.complete === false && done.progress?.state === 'indexing') continue;
        return { items: [...hits.values()], available: done?.available,
          complete: done?.complete ?? false, hasMore: done?.hasMore };
      }
    };
  }
  if (typeof sessions.search === 'function') {
    return async (query, signal) => {
      const result = await sessions.search(query, signal);
      if (!result.ok) throw new Error('Session search unavailable');
      return result.value;
    };
  }
}

export function createSearchSource(ctx, storage) {
  const mounted = ctx.sidebarRight.mounted;
  const sessions = ctx.sessions.list;
  const groups = ctx.workspaces.list;
  const locale = ctx.get?.('locale') || ctx.locale;
  const statuses = () => ctx.uiSession?.sessionStatus;
  let visits = [];
  try {
    const data = JSON.parse(storage?.getItem(SEARCH_VISITS) || '[]');
    if (Array.isArray(data)) visits = data.filter(v => Array.isArray(v) && typeof v[0] === 'string' && Number.isFinite(v[1])).slice(0, 100);
  } catch { /* Private windows can rely on the in-memory list. */ }
  function record() {
    const id = mounted.getSnapshot();
    if (!id) return;
    visits = [[id, Date.now()], ...visits.filter(([previous]) => previous !== id).slice(0, 99)];
    try { storage?.setItem(SEARCH_VISITS, JSON.stringify(visits)); } catch { /* Storage is optional. */ }
  }
  record();
  const stopVisits = mounted.subscribe(record);
  function read() {
    const snapshot = sessions.getSnapshot(), workspaces = groups.getSnapshot();
    const plan = searchPlan(snapshot, workspaces, mounted.getSnapshot(), visits, statuses()?.getSnapshot());
    return { ...plan, snapshot, workspaces };
  }
  return {
    load() {
      const { ordered, origin, snapshot, workspaces, state } = read();
      const lang = /^zh\b/i.test(locale?.getSnapshot?.()?.active || document.documentElement.lang || 'zh') ? 'zh' : 'en';
      return { catalog: pickerCatalog(ordered, origin, snapshot, workspaces, lang, state), locale: lang };
    },
    theme: () => ctx.theme.getTheme().active.colorScheme === 'dark' ? 'dark' : 'light',
    subscribe(refresh) {
      const stops = [sessions.subscribe(refresh), groups.subscribe(refresh), statuses()?.subscribe?.(refresh),
        locale?.subscribe?.(refresh), mounted.subscribe(refresh), ctx.on?.('theme/change', refresh)];
      return () => stops.forEach(stop => stop?.());
    },
    open(id) {
      if (id && id !== mounted.getSnapshot() && read().ordered.includes(id)) ctx.uiWorkspace.openSession(id);
    },
    searchMessages: messageProvider(ctx.sessions),
    destroy: stopVisits,
  };
}
