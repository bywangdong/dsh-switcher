import { HISTORY_KEY, HISTORY_TIMES_KEY, ACTIVITY_KEY, READ_DWELL_MS, DEFAULT_PREFS, UI_COPY, normalizeLocale, detectEnvironmentLocale, uiCopy, readHistory, remember, readVisitTimes, rememberVisit, readActivityState, serializeActivityState, latestActivityTimestamp, getSessionIndex, resolveSessionTarget, aggregateSessionStatus, candidates, sessionTimestamp, latestUserInput, hasDraft, sessionPresentation, sessionWorkspaceName } from './core.js';

// Adapter for the public client services shipped in DSH 0.2.1+ / 0.2.2+.
export function createHostAdapter(ctx, options = {}) {
  const getPrefs = options.getPrefs || (() => DEFAULT_PREFS);
  const clock = options.now || (() => Date.now());
  const readDwellMs = typeof options.readDwellMs === 'number' && options.readDwellMs >= 0 ? options.readDwellMs : READ_DWELL_MS;
  const activityStorage = options.activityStorage !== undefined
    ? options.activityStorage
    : (typeof sessionStorage !== 'undefined' ? sessionStorage : undefined);
  const sessionStatus = ctx.uiSession.sessionStatus;
  const readingReady = sessionStatus.readingReady;
  const localeService = typeof ctx.get === 'function' ? ctx.get('locale') : ctx.locale;
  const resolveLocale = options.getLocale || (() => {
    const active = localeService?.getSnapshot?.()?.active;
    return active ? normalizeLocale(active) : detectEnvironmentLocale();
  });

  let history = [], visitTimes = {}, disposed = false, observedId, recordedId, observedBinding, stopCurrent = () => {};
  let dwellId, dwellTimer, lastSnapshot = null, lastStatusMap = null, baselineSeeded = false;
  const listeners = new Set(), cache = new Map(), previewOwners = new Set();
  const wasRunning = new Map(), rawRunning = new Map(), completedAt = new Map(), prevStatusSnapshot = new Map();
  const localUnread = new Set(), seenHostUnread = new Set(), knownIds = new Set(), activeRawStatusIds = new Set();
  // Native marks belong to DSH. Only reminders rolled up from children are acknowledged locally.
  const childUnread = new Set();
  let nativeReading = false;
  const subagentFallbackCache = new WeakMap();

  try {
    history = readHistory(sessionStorage.getItem(HISTORY_KEY));
    visitTimes = readVisitTimes(sessionStorage.getItem(HISTORY_TIMES_KEY));
  } catch { /* Memory-only history remains usable. */ }
  try {
    const saved = readActivityState(activityStorage?.getItem(ACTIVITY_KEY));
    for (const [id, at] of Object.entries(saved.activity)) completedAt.set(id, at);
    for (const id of saved.unread) localUnread.add(id);
    for (const id of saved.childUnread) childUnread.add(id);
  } catch { /* Memory-only activity state remains usable. */ }

  const persistActivity = () => {
    // DSH restores confirmed child marks itself, including reads made while this client was closed.
    const inferredChildren = [...childUnread].filter(id => !seenHostUnread.has(id));
    try { activityStorage?.setItem(ACTIVITY_KEY, serializeActivityState(completedAt, localUnread, null, inferredChildren)); } catch { /* Ignore quota/access errors. */ }
  };

  const current = () => ctx.sidebarRight.mounted.getSnapshot();
  const checkHostSubagent = (snapshot, id) => {
    if (!id || typeof ctx.sessions.subagentAddress !== 'function') return false;
    if (snapshot && typeof snapshot === 'object') {
      let map = subagentFallbackCache.get(snapshot);
      if (!map) { map = new Map(); subagentFallbackCache.set(snapshot, map); }
      if (map.has(id)) return map.get(id);
      const res = Boolean(ctx.sessions.subagentAddress(id));
      map.set(id, res);
      return res;
    }
    return Boolean(ctx.sessions.subagentAddress(id));
  };
  const isNested = (snapshot, id) => {
    if (!id) return false;
    const index = getSessionIndex(snapshot);
    if (index.nested.has(id)) return true;
    // Top-level rows in `snapshot.ids` that passed `index.nested` are authoritative main sessions;
    // never invoke DSH's linear `ctx.sessions.subagentAddress` fallback on normal top-level sessions.
    if (index.topSet?.has(id) && snapshot?.byId?.[id]) return false;
    return checkHostSubagent(snapshot, id);
  };
  const activeSession = () => {
    const snapshot = ctx.sessions.list.getSnapshot(), id = current();
    return isNested(snapshot, id) ? resolveSessionTarget(snapshot, id) : id;
  };
  const isForegroundWindow = () => {
    if (typeof document === 'undefined') return true;
    if (document.hidden) return false;
    if (typeof document.hasFocus === 'function' && !document.hasFocus()) return false;
    if (typeof document.querySelector === 'function' && document.querySelector('[aria-modal="true"], dialog[open]')) return false;
    return true;
  };
  const foregroundViewedId = (snapshot, rawMounted) => (
    rawMounted && !isNested(snapshot, rawMounted) && snapshot?.byId?.[rawMounted] && isForegroundWindow()
      ? rawMounted
      : undefined
  );
  const clearDwell = () => {
    if (dwellTimer !== undefined) { clearTimeout(dwellTimer); dwellTimer = undefined; }
    dwellId = undefined;
  };
  const publish = () => { if (!disposed) for (const listener of listeners) listener(); };
  const childrenOf = id => getSessionIndex(ctx.sessions.list.getSnapshot()).childrenByRoot.get(id) || [];
  const markReadNow = id => {
    if (dwellId === id) clearDwell();
    let changed = false;
    if (nativeReading) {
      for (const child of childrenOf(id)) if (childUnread.delete(child)) changed = true;
    } else {
      changed = localUnread.delete(id);
    }
    if (!changed) return false;
    persistActivity();
    return true;
  };
  const syncReadDwell = fgId => {
    if (!fgId || !(nativeReading ? childrenOf(fgId).some(id => childUnread.has(id)) : localUnread.has(fgId))) {
      clearDwell();
      return false;
    }
    if (readDwellMs <= 0) return markReadNow(fgId);
    if (dwellId === fgId && dwellTimer !== undefined) return false;
    clearDwell();
    dwellId = fgId;
    dwellTimer = setTimeout(() => {
      dwellTimer = undefined;
      const target = dwellId;
      dwellId = undefined;
      if (disposed || !target) return;
      const snap = ctx.sessions.list.getSnapshot();
      if (foregroundViewedId(snap, current()) === target && markReadNow(target)) publish();
    }, readDwellMs);
    return false;
  };

  function evaluateTopSession(snapshot, statusMap, id, summary, viewedTopId, at) {
    let dirty = false;
    const runningNow = aggregateSessionStatus(snapshot, statusMap, id).running;
    const prevTop = wasRunning.get(id);
    wasRunning.set(id, runningNow);
    if (runningNow) {
      if (localUnread.delete(id)) dirty = true;
      return dirty;
    }
    if (prevTop === true || (!nativeReading && prevTop === undefined && rawRunning.get(id) === false && !knownIds.has(id) && baselineSeeded && !summary.blank)) {
      completedAt.set(id, at);
      if (!nativeReading && id !== viewedTopId) localUnread.add(id);
      return true;
    }
    if (!nativeReading && baselineSeeded && !knownIds.has(id) && !summary.blank && id !== viewedTopId) {
      const summaryTime = sessionTimestamp(summary.updatedAt);
      if (!summaryTime || (at - summaryTime <= 5 * 60_000)) {
        completedAt.set(id, at);
        localUnread.add(id);
        return true;
      }
    }
    return dirty;
  }

  function syncCompletionState(snapshot, statusMap, rawMounted, at) {
    const index = getSessionIndex(snapshot);
    const listChanged = snapshot !== lastSnapshot;
    const prevById = listChanged ? lastSnapshot?.byId : null;
    const prevChildren = listChanged && lastSnapshot ? getSessionIndex(lastSnapshot).childrenByRoot : null;
    lastSnapshot = snapshot;

    const viewedTopId = foregroundViewedId(snapshot, rawMounted);
    const dirtyParents = new Set();
    let dirtyStorage = false;
    let statusDiffChanged = false;
    // The first native baseline supersedes legacy guesses, even when the status Map is unchanged.
    // DSH retains its last confirmed marks on disconnect, so continue using them until reconnection.
    if (!nativeReading && readingReady?.getSnapshot() === true) {
      nativeReading = true;
      dirtyStorage = localUnread.size > 0;
      localUnread.clear();
      seenHostUnread.clear();
      clearDwell();
      lastStatusMap = null;
      statusDiffChanged = true;
    }

    if (statusMap instanceof Map && (listChanged || statusMap !== lastStatusMap)) {
      lastStatusMap = statusMap;
      for (const rawId of activeRawStatusIds) {
        if (!statusMap.has(rawId)) {
          activeRawStatusIds.delete(rawId);
          prevStatusSnapshot.delete(rawId);
          if (seenHostUnread.delete(rawId) && nativeReading && childUnread.delete(rawId)) dirtyStorage = true;
          statusDiffChanged = true;
          const parent = resolveSessionTarget(snapshot, rawId) || rawId;
          if (parent) dirtyParents.add(parent);
        }
      }
      for (const [rawId, st] of statusMap.entries()) {
        if (snapshot?.byId?.[rawId]?.origin === 'side') continue;
        const r = st?.running;
        const u = Boolean(st?.completionUnread);
        const failed = Boolean(st?.completionFailed);
        const p = st?.pendingInteraction;
        const sub = u && !seenHostUnread.has(rawId) ? isNested(snapshot, rawId) : undefined;
        const prev = prevStatusSnapshot.get(rawId);
        const wasUnread = prev?.completionUnread === true;
        if (
          prev !== undefined &&
          prev.running === r &&
          prev.completionUnread === u &&
          prev.completionFailed === failed &&
          prev.pendingInteraction === p &&
          (!u || seenHostUnread.has(rawId))
        ) {
          continue;
        }
        if (prev === undefined) {
          prevStatusSnapshot.set(rawId, { running: r, completionUnread: u, completionFailed: failed, pendingInteraction: p });
        } else {
          prev.running = r; prev.completionUnread = u; prev.completionFailed = failed; prev.pendingInteraction = p;
        }
        if (r === true || u || p) activeRawStatusIds.add(rawId);
        else activeRawStatusIds.delete(rawId);
        statusDiffChanged = true;

        const isSub = sub !== undefined ? sub : isNested(snapshot, rawId);
        const resolved = isSub ? resolveSessionTarget(snapshot, rawId) : rawId;
        const targetId = resolved || (!isSub ? rawId : undefined);
        if (targetId) dirtyParents.add(targetId);

        const newlyUnread = u && !seenHostUnread.has(rawId);
        const justFinished = r === false && rawRunning.get(rawId) === true;
        if (typeof r === 'boolean') rawRunning.set(rawId, r);
        if (!u) seenHostUnread.delete(rawId);
        else if (targetId && (!nativeReading || isSub || index.topSet.has(rawId))) seenHostUnread.add(rawId);

        if (nativeReading) {
          if (!isSub || !targetId) continue;
          if (newlyUnread && childUnread.has(rawId)) dirtyStorage = true;
          // Reading the parent dismisses its child reminders without marking the child in DSH.
          if (r || (wasUnread && !u)) {
            if (childUnread.delete(rawId)) dirtyStorage = true;
          } else if (targetId !== viewedTopId && (newlyUnread || justFinished) && !childUnread.has(rawId)) {
            childUnread.add(rawId);
            dirtyStorage = true;
          }
        } else if (targetId) {
          if (newlyUnread && targetId !== viewedTopId) {
            if (!localUnread.has(targetId)) { localUnread.add(targetId); dirtyStorage = true; }
            if (baselineSeeded) { completedAt.set(targetId, at); dirtyStorage = true; }
          }
          if (r && !isSub && localUnread.delete(targetId)) dirtyStorage = true;
          if (justFinished && targetId !== viewedTopId && !snapshot?.byId?.[targetId]) {
            localUnread.add(targetId);
            completedAt.set(targetId, at);
            dirtyStorage = true;
          }
        }
      }
    }

    if (listChanged) {
      const topIds = Array.isArray(snapshot?.ids) ? snapshot.ids : [];
      const byId = snapshot?.byId || {};
      const listReady = snapshot?.phase ? snapshot.phase === 'ready' : topIds.length > 0;
      for (let i = 0; i < topIds.length; i++) {
        const id = topIds[i];
        const summary = byId[id];
        if (!summary || index.nested.has(id)) continue;
        if (
          baselineSeeded &&
          knownIds.has(id) &&
          !dirtyParents.has(id) &&
          prevById?.[id] === summary &&
          !index.childrenByRoot.has(id) &&
          !prevChildren?.has(id)
        ) {
          continue;
        }
        if (evaluateTopSession(snapshot, statusMap, id, summary, viewedTopId, at)) dirtyStorage = true;
        if (listReady) knownIds.add(id);
      }
      if (listReady) {
        baselineSeeded = true;
        for (const id of knownIds) {
          if (!byId[id]) {
            knownIds.delete(id);
            if (localUnread.delete(id)) dirtyStorage = true;
            if (completedAt.delete(id)) dirtyStorage = true;
            wasRunning.delete(id);
            rawRunning.delete(id);
            seenHostUnread.delete(id);
            prevStatusSnapshot.delete(id);
            activeRawStatusIds.delete(id);
          }
        }
      }
    } else if (dirtyParents.size > 0) {
      const byId = snapshot?.byId;
      if (byId) {
        for (const id of dirtyParents) {
          const summary = byId[id];
          if (!summary || index.nested.has(id)) continue;
          if (evaluateTopSession(snapshot, statusMap, id, summary, viewedTopId, at)) dirtyStorage = true;
        }
      }
    }

    if (syncReadDwell(viewedTopId)) statusDiffChanged = true;
    if (dirtyStorage) persistActivity();
    return listChanged || statusDiffChanged || dirtyStorage;
  }

  function watch(binding, includeHistory = true) {
    const id = binding.sessionId, session = binding.session;
    const prevCached = cache.get(id);
    let input, eventWindow, windowHasInput = false;
    let text = prevCached?.text || '', attachmentOnly = Boolean(prevCached?.attachmentOnly);
    try { input = ctx.conversation.input.for(binding.ctx).state; } catch { /* Some sources have no composer. */ }
    const extractInput = entries => {
      const zhText = latestUserInput(entries, 'zh');
      if (!zhText) return null;
      const isAttachment = zhText === UI_COPY.zh.sentAttachment && latestUserInput(entries, 'en') === UI_COPY.en.sentAttachment;
      return { text: isAttachment ? '' : zhText, attachmentOnly: isAttachment };
    };
    const refresh = () => {
      if (disposed) return;
      const previous = cache.get(id);
      let activityPublished = false;
      const nextWindow = includeHistory ? session.eventSource.getSnapshot() : undefined;
      if (nextWindow !== eventWindow) {
        // DSH exposes contiguous event-window changes. Streaming assistant chunks
        // must not materialize and scan the complete history for an unchanged user line.
        const contiguous = eventWindow && Number.isInteger(nextWindow.revision) && nextWindow.revision === eventWindow.revision + 1;
        const change = contiguous ? nextWindow.change : undefined;
        let found = null, latestAt = 0, settled = false;
        if (change?.kind === 'append' && Array.isArray(change.entries)) {
          found = extractInput(change.entries);
          latestAt = latestActivityTimestamp(change.entries);
          if (found && id === foregroundViewedId(ctx.sessions.list.getSnapshot(), current())) activityPublished = markReadNow(id);
        } else if (change?.kind === 'prepend' && Array.isArray(change.entries)) {
          // A cached fallback can predate this window's actual latest user input.
          if (!windowHasInput) found = extractInput(change.entries);
        } else if (change?.kind === 'settle-assistant') {
          latestAt = change.entry ? latestActivityTimestamp([change.entry]) : 0;
          settled = true;
        } else {
          const windowEntries = nextWindow.entries;
          found = extractInput(windowEntries); windowHasInput = Boolean(found);
          latestAt = latestActivityTimestamp(windowEntries);
          settled = true;
        }
        if (found) { text = found.text; attachmentOnly = found.attachmentOnly; windowHasInput = true; }
        const prevRecorded = Math.max(
          completedAt.get(id) || 0,
          sessionTimestamp(ctx.sessions.list.getSnapshot()?.byId?.[id]?.updatedAt),
        );
        if (latestAt > (completedAt.get(id) || 0)) {
          completedAt.set(id, latestAt);
          if (settled || latestAt - prevRecorded >= 30_000) {
            persistActivity();
            activityPublished ||= latestAt > prevRecorded;
          }
        }
        eventWindow = nextWindow;
      }
      const draftState = input?.getSnapshot();
      const textDraft = hasDraft(draftState?.draft);
      const attachmentDraft = Boolean(draftState?.attachmentIds?.length);
      if (previous && !previous.textDraft && !previous.attachmentDraft && (textDraft || attachmentDraft) && id === foregroundViewedId(ctx.sessions.list.getSnapshot(), current())) {
        if (markReadNow(id)) activityPublished = true;
      }
      const openState = includeHistory ? session.getSnapshot().openState : undefined;
      const next = {
        text: includeHistory ? text : previous?.text,
        attachmentOnly: includeHistory ? attachmentOnly : previous?.attachmentOnly,
        ready: includeHistory ? openState === 'open' : previous?.ready,
        error: includeHistory ? openState === 'error' : previous?.error,
        textDraft,
        attachmentDraft,
      };
      if (
        !activityPublished &&
        previous &&
        next.text === previous.text &&
        next.attachmentOnly === previous.attachmentOnly &&
        next.ready === previous.ready &&
        next.error === previous.error &&
        next.textDraft === previous.textDraft &&
        next.attachmentDraft === previous.attachmentDraft
      ) return;
      cache.set(id, next);
      if (cache.size > 100) cache.delete(cache.keys().next().value);
      publish();
    };
    const stops = includeHistory ? [session.eventSource.subscribe(refresh), session.subscribe(refresh)] : [];
    if (input) stops.push(input.subscribe(refresh));
    refresh();
    return () => { for (const stop of stops) stop(); };
  }

  function reconcile() {
    if (disposed) return;
    const snapshot = ctx.sessions.list.getSnapshot(), id = current(), at = clock();
    syncCompletionState(snapshot, sessionStatus.getSnapshot(), id, at);

    const cleaned = history.filter(item => !isNested(snapshot, item));
    let historyChanged = cleaned.length !== history.length;
    let timesChanged = false;
    if (historyChanged) {
      history = cleaned;
      visitTimes = rememberVisit(visitTimes, '', at, history);
      timesChanged = true;
    }
    const targetId = isNested(snapshot, id)
      ? resolveSessionTarget(snapshot, id)
      : (snapshot?.byId?.[id] ? id : undefined);
    if (targetId && targetId !== recordedId) {
      const previousId = recordedId;
      recordedId = targetId;
      history = remember(history, targetId);
      if (previousId && previousId !== targetId && history.includes(previousId)) {
        visitTimes = rememberVisit(visitTimes, previousId, at, history);
      }
      visitTimes = rememberVisit(visitTimes, targetId, at, history);
      historyChanged = true;
      timesChanged = true;
    }
    if (historyChanged) {
      try { sessionStorage.setItem(HISTORY_KEY, JSON.stringify(history)); } catch { /* Storage may be unavailable. */ }
    }
    if (timesChanged) {
      try { sessionStorage.setItem(HISTORY_TIMES_KEY, JSON.stringify(visitTimes)); } catch { /* Storage may be unavailable. */ }
    }
    observedId = id;
    let binding;
    try { binding = id && !isNested(snapshot, id) ? ctx.sessions.binding(id) : undefined; } catch { /* Mount is still resolving. */ }
    if (binding !== observedBinding) {
      stopCurrent(); observedBinding = binding;
      stopCurrent = binding ? watch(binding) : () => {};
    }
    publish();
  }

  function onStatusChange() {
    if (disposed) return;
    if (syncCompletionState(ctx.sessions.list.getSnapshot(), sessionStatus.getSnapshot(), current(), clock())) {
      publish();
    }
  }

  function onForegroundChange() {
    if (disposed) return;
    if (syncReadDwell(foregroundViewedId(ctx.sessions.list.getSnapshot(), current()))) publish();
  }

  const stops = [
    ctx.sessions.list.subscribe(reconcile),
    ctx.sidebarRight.mounted.subscribe(reconcile),
    sessionStatus.subscribe(onStatusChange),
    ctx.workspaces.list.subscribe(publish),
    ctx.on('theme/change', publish),
  ];
  let projectSource, targets;
  const projectTargets = () => {
    if (targets === undefined) targets = projectSource?.targets() ?? null;
    return targets;
  };
  const invalidateProjects = () => { targets = undefined; publish(); };
  const projectScope = ctx.inject?.(['projectSwitcher'], scope => {
    scope.effect(() => {
      projectSource = scope.projectSwitcher;
      const stop = projectSource.subscribe(invalidateProjects);
      invalidateProjects();
      return () => { stop(); projectSource = undefined; invalidateProjects(); };
    }, 'dsh-switcher: project targets');
  });
  if (projectScope) stops.push(() => projectScope.dispose());
  if (readingReady) stops.push(readingReady.subscribe(() => {
    if (!nativeReading && readingReady.getSnapshot()) onStatusChange();
  }));
  if (typeof window !== 'undefined' && typeof window.addEventListener === 'function') {
    window.addEventListener('focus', onForegroundChange);
    window.addEventListener('blur', onForegroundChange);
    stops.push(() => {
      window.removeEventListener('focus', onForegroundChange);
      window.removeEventListener('blur', onForegroundChange);
    });
  }
  if (typeof document !== 'undefined' && typeof document.addEventListener === 'function') {
    document.addEventListener('visibilitychange', onForegroundChange);
    stops.push(() => document.removeEventListener('visibilitychange', onForegroundChange));
  }
  if (typeof localeService?.subscribe === 'function') stops.push(localeService.subscribe(publish));
  if (typeof ctx.on === 'function') stops.push(ctx.on('locale/change', publish));
  reconcile();

  function cachedDraft(id, summary) {
    const data = cache.get(id);
    // On newer hosts the catalog reflects attachment removal even after the preview watcher is released.
    const useInputAttachments = !readingReady || !summary?.retainedBy || (id === observedId && observedBinding);
    return Boolean(data?.textDraft || (useInputAttachments && data?.attachmentDraft));
  }

  return {
    current,
    activeSession,
    projectMode: () => projectTargets() !== null,
    locale: resolveLocale,
    canPreview: () => {
      const projects = projectTargets();
      if (projects) return projects.size >= 2;
      const snapshot = ctx.sessions.list.getSnapshot();
      const topIds = Array.isArray(snapshot?.ids) ? snapshot.ids : [];
      if (topIds.length < 2) return false;
      const byId = snapshot?.byId;
      if (!byId) return false;
      const index = getSessionIndex(snapshot);
      const archivedIds = ctx.workspaces.list.getSnapshot().archivedSessionIds;
      const excluded = archivedIds?.length ? new Set(archivedIds) : null;
      const activeCurrent = activeSession();
      let count = 0;
      for (let i = 0; i < topIds.length; i++) {
        const id = topIds[i];
        const summary = byId[id];
        if (!summary || index.nested.has(id) || excluded?.has(id)) continue;
        if (id === activeCurrent || summary.blank !== true || summary.retainedBy?.draft > 0 || cachedDraft(id, summary)) {
          if (++count >= 2) return true;
        }
      }
      return false;
    },
    candidates() {
      const snapshot = ctx.sessions.list.getSnapshot();
      const draftIds = [...cache.keys()].filter(id => cachedDraft(id, snapshot.byId?.[id]));
      return candidates(snapshot, ctx.workspaces.list.getSnapshot().archivedSessionIds || [], history, activeSession(), draftIds, {
        projects: projectTargets(),
        scope: getPrefs()?.scope,
        visitedAt: visitTimes,
        statuses: sessionStatus.getSnapshot(),
        unreadIds: nativeReading ? undefined : localUnread,
        childUnreadIds: nativeReading ? childUnread : undefined,
        completedAt,
        now: clock(),
      });
    },
    exists: id => {
      const projects = projectTargets();
      if (projects) return projects.has(id);
      const snapshot = ctx.sessions.list.getSnapshot();
      return Boolean(snapshot?.byId?.[id]) && !isNested(snapshot, id) && !(ctx.workspaces.list.getSnapshot().archivedSessionIds || []).includes(id);
    },
    theme: () => ctx.theme.getTheme().active.colorScheme === 'dark' ? 'dark' : 'light',
    row(id) {
      const snapshot = ctx.sessions.list.getSnapshot();
      const statusMap = sessionStatus.getSnapshot();
      const summary = snapshot.byId[id], data = cache.get(id), nowAt = clock();
      const locale = resolveLocale(), copy = uiCopy(locale);
      const effectiveUpdatedAt = Math.max(sessionTimestamp(summary?.updatedAt), completedAt.get(id) || 0) || summary?.updatedAt;
      const project = projectTargets()?.get(id);
      if (project) {
        const { title, notice, running } = project;
        if (notice) {
          const kind = notice.kind === 'attention' ? 'approval' : 'unread';
          return { id, title, kind, label: notice.label, shortLabel: notice.label };
        }
        const display = sessionPresentation({ running }, { updatedAt: effectiveUpdatedAt }, false, nowAt, locale);
        return { id, title, ...display, label: display.shortLabel };
      }
      const effectiveStatus = aggregateSessionStatus(snapshot, statusMap, id, nativeReading
        ? { childUnreadIds: childUnread }
        : { unread: localUnread.has(id) || Boolean(statusMap.get(id)?.completionUnread && foregroundViewedId(snapshot, current()) !== id) });
      const draft = summary?.retainedBy?.draft > 0 || cachedDraft(id, summary);
      const text = data?.attachmentOnly ? copy.sentAttachment : (data?.text || '');
      return {
        id,
        title: summary?.displayTitle || summary?.title || copy.newSession,
        workspaceName: sessionWorkspaceName(ctx.workspaces.list.getSnapshot(), id, summary, locale),
        text,
        placeholder: data?.error ? copy.inputError : data?.ready ? copy.inputEmpty : copy.inputLoading,
        ...sessionPresentation(effectiveStatus, { updatedAt: effectiveUpdatedAt }, draft, nowAt, locale),
      };
    },
    subscribe(listener) { listeners.add(listener); return () => listeners.delete(listener); },
    preview(ids, { includeHistory = true } = {}) {
      let active = true;
      const owners = [];
      const release = () => {
        if (!active) return;
        active = false; previewOwners.delete(release);
        for (const owner of owners) { owner.stop?.(); owner.reference.release(); }
      };
      previewOwners.add(release);
      for (const id of ids) {
        // The mounted conversation already has a host-owned binding and watcher.
        if (id === observedId && observedBinding) continue;
        let owner;
        try {
          const reference = ctx.sessions.retain(id, { source: 'plugin:dsh-switcher', connection: includeHistory });
          owner = { reference }; owners.push(owner);
          owner.stop = watch(reference.binding, includeHistory);
          reference.ready.catch(() => {
            if (includeHistory && active && !disposed) { cache.set(id, { ...cache.get(id), error: true }); publish(); }
          });
        } catch {
          if (includeHistory) cache.set(id, { ...cache.get(id), error: true });
        }
      }
      publish();
      return release;
    },
    open(id) {
      if (projectTargets()) projectSource.open(id);
      else ctx.uiWorkspace.openSession(id);
    },
    destroy() {
      disposed = true; clearDwell(); stopCurrent();
      for (const release of [...previewOwners]) release();
      for (const stop of stops) stop();
      listeners.clear(); cache.clear();
      wasRunning.clear(); rawRunning.clear(); completedAt.clear(); prevStatusSnapshot.clear();
      localUnread.clear(); childUnread.clear(); seenHostUnread.clear(); knownIds.clear(); activeRawStatusIds.clear();
      lastSnapshot = null; lastStatusMap = null;
    },
  };
}
