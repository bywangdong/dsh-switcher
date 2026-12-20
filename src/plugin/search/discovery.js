function fold(value) {
  return value.normalize('NFKC').toLowerCase();
}

function cues(title) {
  // Keep identifiers and adjacent CJK pairs. A shared generic verb is not
  // enough to displace an otherwise more recent conversation.
  const text = title.replace(/评估|设计|安装|实现|优化|项目|讨论|调研|如何|问题|确认|处理|方案|检查|修改|更新|修复|测试|规划|配置|使用|分析|调整|\b(?:the|and|for|fix|update|add|with|from|this|review|implement|build|design)\b/g, ' ');
  return new Set(Array.from(text.matchAll(/(?=([\p{Script=Han}]{2}))|([a-z0-9][a-z0-9._-]{1,})/gu), m => m[1] || m[2]));
}

export function pickerCatalog(ordered, cards, origin, snapshot, workspaces, locale) {
  const membership = new Map();
  const copy = locale === 'zh' ? { newSession: '新会话', ungrouped: '未分组' }
    : { newSession: 'New Session', ungrouped: 'Ungrouped' };
  const basename = path => path?.trim().split(/[\\/]+/).filter(Boolean).at(-1);
  for (const ws of workspaces.items || []) {
    const name = ws.title?.trim() || basename(ws.path);
    for (const id of ws.sessionIds || []) if (!membership.has(id)) membership.set(id, { ws, name });
  }
  const all = ordered.map(id => {
    const summary = snapshot.byId[id], group = membership.get(id);
    const title = summary.displayTitle?.trim() || summary.title?.trim() || copy.newSession;
    const project = group?.name || basename(summary.cwd) || copy.ungrouped;
    return { id, title, project, current: id === origin, group: group?.ws || summary.cwd,
      updatedAt: summary.updatedAt, draft: !!summary.retainedBy?.draft,
      nameKey: fold(title), projectKey: fold(project), folderKey: fold(basename(summary.cwd) || '') };
  });
  const hidden = new Set([origin, ...cards]);
  const rest = all.filter(item => !hidden.has(item.id));
  const current = all.find(item => item.current);
  // Preserve four close neighbours. Promote at most one older session, and
  // only if both its workspace identity and a concrete title cue match.
  if (current?.group && rest.length > 5) {
    const terms = cues(current.nameKey);
    let score = 0, candidate = -1;
    for (let i = 4; i < rest.length && terms.size; i++) {
      const row = rest[i];
      if (row.group !== current.group) continue;
      let weight = 0;
      for (const term of cues(row.nameKey)) if (terms.has(term)) weight += term.length;
      if (weight > score) { score = weight; candidate = i; }
    }
    if (candidate > 4) {
      const [match] = rest.splice(candidate, 1);
      rest.splice(4, 0, { ...match, related: true });
    }
  }
  return { all, rest, byId: new Map(all.map(row => [row.id, row])) };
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
  if (!terms.length) return catalog.rest;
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
  const result = [...local], seen = new Set(result.map(item => item.id));
  for (const { sessionId, snippet } of items || []) {
    const row = catalog.byId.get(sessionId);
    if (!row || seen.has(sessionId)) continue;
    seen.add(sessionId);
    result.push({ ...row, snippet: snippet?.replace(/\s+/g, ' ').trim() });
  }
  return result;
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
      try { value = await search(query, ctrl.signal); }
      catch { value = null; }
      if (ctrl.signal.aborted) return;
      active = undefined;
      apply(value);
    }, delay);
    active = { ctrl, timer };
  }
  return { run, cancel };
}
