import { pickerCatalog } from './discovery.js';

const SEARCH_VISITS = 'dsh-session-search.visits.v1';

function timestamp(value) {
  return typeof value === 'number' ? value : Date.parse(value) || 0;
}

// DSH lists main sessions separately, but some versions also include child
// summaries and catalog projections. Use those only to identify the parent
// and its live activity. A side conversation never contributes activity.
function searchIndex(snapshot, statuses) {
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
    if (!parent || byId[id]?.origin === 'side') continue;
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

export function searchPlan(snapshot, workspaces, current, visits, statuses, now = Date.now()) {
  const { root, state } = searchIndex(snapshot, statuses);
  const origin = root(current);
  const archived = new Set(workspaces.archivedSessionIds);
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
  const available = ordered.filter(id => id !== origin);
  const active = [], remaining = [];
  for (const id of available) {
    const live = state.get(id);
    const recent = Math.max(seen.get(id) || 0, dates.get(id)) >= now - 2 * 60 * 60 * 1000;
    const promote = recent || live?.pending || live?.running || live?.unread || snapshot.byId[id].retainedBy?.draft ||
      (id === available[0] && seen.has(id));
    (promote ? active : remaining).push(id);
  }
  return { origin, ordered, cards: active.concat(remaining).slice(0, 5), state };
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
      const { cards, ordered, origin, snapshot, workspaces, state } = read();
      const lang = /^zh\b/i.test(locale?.getSnapshot?.()?.active || document.documentElement.lang || 'zh') ? 'zh' : 'en';
      return { cards, catalog: pickerCatalog(ordered, cards, origin, snapshot, workspaces, lang), locale: lang, state };
    },
    theme: () => ctx.theme.getTheme().active.colorScheme === 'dark' ? 'dark' : 'light',
    subscribe(refresh) {
      const stops = [sessions.subscribe(refresh), groups.subscribe(refresh), statuses()?.subscribe?.(refresh),
        ctx.on?.('theme/change', refresh)];
      return () => stops.forEach(stop => stop?.());
    },
    open(id) {
      if (id && id !== mounted.getSnapshot() && read().ordered.includes(id)) ctx.uiWorkspace.openSession(id);
    },
    searchMessages: typeof ctx.sessions.search !== 'function' ? undefined : async (query, signal) => {
      const result = await ctx.sessions.search(query, signal);
      if (!result.ok) throw new Error('Session search unavailable');
      return result.value;
    },
    destroy: stopVisits,
  };
}
