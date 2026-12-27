function fold(value) {
  return value.normalize('NFKC').toLowerCase();
}

const PROJECT_SIGNALS = ['unread', 'failed', 'pending', 'running'];

function sessionSignals(status) {
  const result = [];
  if (status?.unread) result.push(status.failed ? 'failed' : 'unread');
  if (status?.pending) result.push('pending');
  if (status?.running) result.push('running');
  return result;
}

// Only eligible main sessions enter the catalog. The workspace ID, never
// its display name or its path, identifies a registered workspace.
export function pickerCatalog(ordered, origin, snapshot, workspaces, locale, state) {
  const membership = new Map(), byGroup = new Map();
  const basename = path => path?.trim().split(/[\\/]+/).filter(Boolean).at(-1);
  for (const [index, ws] of (workspaces.items || []).entries()) {
    const group = ws.workspaceId != null ? 'ws:' + ws.workspaceId : 'legacy:' + (ws.id ?? index);
    const name = ws.title?.trim() || basename(ws.path);
    for (const id of ws.sessionIds || []) {
      if (!membership.has(id)) membership.set(id, { group, name, path: ws.path });
    }
  }
  const all = ordered.map(id => {
    const summary = snapshot.byId[id], ws = membership.get(id);
    // DSH's displayTitle can be a directory name or ID for a cold session.
    const display = summary.displayTitle?.trim();
    const title = summary.title?.trim() || (display !== id && display !== basename(summary.cwd) ? display : '');
    const placeholder = summary.blank
      ? (locale === 'zh' ? '新会话' : 'New session') : (locale === 'zh' ? '未命名会话' : 'Untitled');
    const name = ws?.name || basename(summary.cwd) || (locale === 'zh' ? '未分组' : 'Ungrouped');
    const group = ws?.group ?? 'cwd:' + (summary.cwd || '');
    const live = state.get(id);
    const row = {
      id, group, title: title || placeholder, current: id === origin,
      updatedAt: summary.updatedAt, draft: !!summary.retainedBy?.draft,
      nameKey: fold(title || ''), projectKey: fold(name), folderKey: fold(basename(summary.cwd) || ''),
      kinds: sessionSignals(live), approval: live?.pending === 'approval',
    };
    if (!byGroup.has(group)) byGroup.set(group, {
      id: group, name, path: ws?.path || summary.cwd, rows: [], signals: new Map(), rank: 3,
    });
    const project = byGroup.get(group);
    project.rows.push(row);
    for (const kind of row.kinds) {
      if (!project.signals.has(kind)) project.signals.set(kind, []);
      project.signals.get(kind).push(id);
    }
    return row;
  });
  const projects = [...byGroup.values()];
  for (const project of projects) {
    // A failed completion stays visible without a success check mark.
    project.signals = PROJECT_SIGNALS.filter(kind => project.signals.has(kind))
      .map(kind => ({ kind, ids: project.signals.get(kind) }));
    const first = project.signals[0]?.kind;
    if (first) project.rank = first === 'running' ? 2 : first === 'pending' ? 1 : 0;
  }
  return { all, projects, byGroup, byId: new Map(all.map(row => [row.id, row])) };
}

// Search preserves relevance. Project signals always summarize the entire
// project, even when only one of its conversations is in the result set.
export function visibleProjects(catalog, hits, scope, priority) {
  if (!hits || scope) {
    const list = catalog.projects.slice();
    return priority ? list.sort((a, b) => a.rank - b.rank) : list;
  }
  const groups = new Map();
  for (const row of hits) {
    if (!groups.has(row.group)) groups.set(row.group, { ...catalog.byGroup.get(row.group), rows: [] });
    groups.get(row.group).rows.push(row);
  }
  return [...groups.values()];
}

function matchScore(text, word) {
  if (text === word) return 20;
  const at = text.indexOf(word);
  if (at >= 0) return at === 0 ? 14 : 10;
  if (word.length < 2) return 0;
  // A bounded subsequence lets "分拖" find "分屏拖动" without treating every
  // distant pair in a long title as a match.
  let start = -1, pos = -1;
  for (const char of word) {
    pos = text.indexOf(char, pos + 1);
    if (pos < 0) return 0;
    if (start < 0) start = pos;
  }
  return pos - start < word.length * 3 ? 3 : 0;
}

export function localMatches(catalog, query) {
  const terms = Array.from(new Set(fold(query).trim().split(/\s+/).filter(Boolean)));
  if (!terms.length) return catalog.all;
  const ranked = [];
  for (const row of catalog.all) {
    let score = 0;
    for (const term of terms) {
      const match = Math.max(matchScore(row.nameKey, term), .7 * matchScore(row.projectKey, term),
        .6 * matchScore(row.folderKey, term));
      if (!match) { score = 0; break; }
      score += match;
    }
    if (score) ranked.push({ row, score });
  }
  return ranked.sort((a, b) => b.score - a.score).map(result => result.row);
}

export function mergeMessageHits(catalog, local, items) {
  const result = new Map(local.map(row => [row.id, row]));
  const seen = new Set();
  for (const hit of items || []) {
    const row = catalog.byId.get(hit.sessionId);
    if (!row || seen.has(row.id)) continue;
    seen.add(row.id);
    const title = row.nameKey ? row.title : hit.title?.trim() || row.title;
    const snippet = hit.field === 'title' ? undefined : hit.snippet?.replace(/\s+/g, ' ').trim();
    result.set(row.id, { ...row, title, snippet });
  }
  return [...result.values()];
}

// The full-text provider treats the input as a phrase. Also try the
// non-project part of e.g. "NAS 掉帧", limited to the matching projects.
export function projectPhrase(catalog, query) {
  const terms = query.trim().split(/\s+/);
  if (terms.length < 2) return;
  const keys = catalog.projects.map(p => ({ id: p.id, name: fold(p.name) }));
  const matchesName = (p, term) => p.name.includes(fold(term));
  const prefixes = terms.filter(term => keys.some(p => matchesName(p, term)));
  const text = terms.filter(term => !prefixes.includes(term)).join(' ');
  if (!text || !prefixes.length) return;
  const groups = new Set(keys.filter(p => prefixes.every(term => matchesName(p, term))).map(p => p.id));
  if (groups.size) return { text, groups };
}

// The host may resolve after a cancellation. Neither a superseded result nor
// its error can change the current selection.
export function messageLookup(search, delay = 170) {
  let active;
  function cancel() {
    if (!active) return;
    clearTimeout(active.timer);
    active.ctrl.abort();
    active = undefined;
  }
  function run(query, apply) {
    cancel();
    const ctrl = new AbortController();
    const timer = setTimeout(async () => {
      let value;
      try {
        value = await search(query, ctrl.signal, page => {
          if (!ctrl.signal.aborted) apply(page, true);
        });
      }
      catch { value = null; }
      if (ctrl.signal.aborted) return;
      active = undefined;
      apply(value);
    }, delay);
    active = { ctrl, timer };
  }
  return { run, cancel };
}
