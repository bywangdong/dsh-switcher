import { timestamp } from './host.js';
import { PickerModel, pickerLookup } from './model.js';
import { pickerIcon } from './icons.js';

const PICKER_COPY = {
  zh: {
    search: '搜索项目、会话或聊天内容', within: '搜索此项目', clear: '清空搜索', close: '关闭搜索',
    projects: '项目', matched: '匹配的项目', recent: '最近会话', results: '匹配会话', current: '当前',
    priority: '状态优先', recency: '最近使用', order: '切换项目排序',
    scope: '只搜此项目', all: '全部项目', broaden: '在所有项目中搜索',
    chooseProject: '切换项目', chooseRow: '选择会话', enter: '只看此项目', open: '打开会话',
    unread: '新结果', pending: '待回复', approval: '待确认', running: '运行中', failed: '上轮失败', draft: '有草稿',
    locate: '定位会话', cycle: '逐条定位', empty: '没有找到匹配的会话', none: '暂无会话',
    searching: '正在搜索正文…', partial: '仅搜索标题和项目', incomplete: '正文索引覆盖不全',
    more: '还有更多结果，请缩小范围', count: n => n + ' 条匹配',
  },
  en: {
    search: 'Search projects, sessions or messages', within: 'Search this project', clear: 'Clear search', close: 'Close search',
    projects: 'Projects', matched: 'Matching projects', recent: 'Recent sessions', results: 'Matching sessions', current: 'Current',
    priority: 'Status first', recency: 'Recent first', order: 'Change project order',
    scope: 'This project only', all: 'All projects', broaden: 'Search all projects',
    chooseProject: 'Select project', chooseRow: 'Select session', enter: 'Limit to project', open: 'Open session',
    unread: 'New result', pending: 'Needs reply', approval: 'Approval', running: 'Running', failed: 'Failed', draft: 'Draft',
    locate: 'Select session', cycle: 'Cycle sessions', empty: 'No matching sessions', none: 'No sessions yet',
    searching: 'Searching messages…', partial: 'Titles and projects only', incomplete: 'Partial message index',
    more: 'More results available. Refine your search.', count: n => n + (n === 1 ? ' match' : ' matches'),
  },
};

function pickerElement(tag, name, text, doc = document) {
  const el = doc.createElement(tag);
  el.className = 'dsh-picker-' + name;
  if (tag === 'button') { el.type = 'button'; el.tabIndex = -1; }
  if (text) el.textContent = text;
  return el;
}

function highlightMatch(target, text, terms) {
  if (!terms.length) { target.textContent = text; return; }
  const doc = target.ownerDocument || document;
  const folded = text.toLowerCase();
  let pos = 0;
  while (pos < text.length) {
    let index = -1, length = 0;
    for (const term of terms) {
      const hit = folded.indexOf(term, pos);
      if (hit >= 0 && (index < 0 || hit < index)) { index = hit; length = term.length; }
    }
    if (index < 0) { target.append(text.slice(pos)); break; }
    target.append(text.slice(pos, index), pickerElement('mark', 'match', text.slice(index, index + length), doc));
    pos = index + length;
  }
}

function relativeTime(updatedAt, locale) {
  const stamp = timestamp(updatedAt);
  if (!stamp) return '';
  const zh = locale === 'zh';
  const mins = Math.floor((Date.now() - stamp) / 60000);
  if (mins < 1) return zh ? '刚刚' : 'Now';
  if (mins < 60) return mins + (zh ? ' 分钟前' : 'm ago');
  const today = new Date(), date = new Date(stamp);
  today.setHours(0, 0, 0, 0);
  if (date >= today) return Math.floor(mins / 60) + (zh ? ' 小时前' : 'h ago');
  today.setDate(today.getDate() - 1);
  if (date >= today) return zh ? '昨天' : 'Yesterday';
  const year = date.getFullYear() === new Date().getFullYear() ? '' : date.getFullYear() + '/';
  return year + (date.getMonth() + 1) + '/' + date.getDate();
}

// DSH also publishes unrelated session changes while a response streams.
// Do not replace interactive rows just because the host took a new snapshot.
function sameCatalog(previous, next) {
  if (previous.all.length !== next.all.length) return false;
  return previous.all.every((a, i) => {
    const b = next.all[i];
    return a.id === b.id && a.group === b.group && a.title === b.title && a.current === b.current &&
      a.projectKey === b.projectKey && a.folderKey === b.folderKey && a.updatedAt === b.updatedAt &&
      a.draft === b.draft && a.approval === b.approval && a.kinds.join() === b.kinds.join() &&
      previous.byGroup.get(a.group).name === next.byGroup.get(b.group).name &&
      previous.byGroup.get(a.group).path === next.byGroup.get(b.group).path;
  });
}

function revealOption(list, node) {
  if (!node) return;
  const view = list.getBoundingClientRect(), box = node.getBoundingClientRect();
  if (box.top < view.top) list.scrollTop += box.top - view.top - 4;
  else if (box.bottom > view.bottom) list.scrollTop += box.bottom - view.bottom + 4;
  if (box.left < view.left) list.scrollLeft += box.left - view.left - 4;
  else if (box.right > view.right) list.scrollLeft += box.right - view.right + 4;
}

export function mountSessionPicker({ panel, data, host, close, preferences }) {
  const doc = panel.ownerDocument || document;
  const orderKey = 'dsh-session-search.order.v1';
  let priority = true;
  try { priority = preferences?.getItem(orderKey) !== 'recent'; } catch { /* Optional preference. */ }
  const model = new PickerModel(data.catalog, priority);
  const lookup = host.searchMessages && pickerLookup(host.searchMessages, model);
  let locale = data.locale, copy = PICKER_COPY[locale];
  let terms = [], caption = '', composing = false, closed = false, hoverTimer, waiting;
  const el = (tag, name, text) => pickerElement(tag, name, text, doc);
  const icon = (name, size) => pickerIcon(name, size, doc);
  const makeButton = (name, click) => {
    const button = el('button', name);
    button.addEventListener('click', click);
    return button;
  };
  const head = el('div', 'head'), field = el('input', 'input');
  const chip = makeButton('chip', () => scopeTo(undefined));
  const clear = makeButton('clear', clearQuery), esc = makeButton('escape', cancel);
  clear.append(icon('close', 17)); esc.textContent = 'Esc';
  head.append(icon('search', 21), chip, field, clear, esc);
  const body = el('div', 'body'), rail = el('div', 'rail'), right = el('div', 'right');
  const railHead = el('div', 'label'), projectLabel = el('span', 'label-text');
  const sort = makeButton('sort', toggleOrder), projects = el('div', 'projects');
  railHead.append(projectLabel, sort);
  rail.append(railHead, projects);
  const title = el('div', 'label'), total = el('span', 'label-text');
  const scope = makeButton('limit', () => scopeTo(model.scope ? undefined : model.active?.id));
  const results = el('div', 'results');
  title.append(total, scope);
  right.append(title, results);
  body.append(rail, right);
  const foot = el('div', 'foot'), status = el('span', 'count');
  const down = makeButton('action', () => move(1));
  const tab = makeButton('action', changeColumn), open = makeButton('action', choose);
  const downLabel = el('span', 'action-text'), tabLabel = el('span', 'action-text'), openLabel = el('span', 'action-text');
  down.append(el('kbd', 'key', '↑'), el('kbd', 'key', '↓'), downLabel);
  tab.append(el('kbd', 'key', 'Tab'), tabLabel);
  open.append(el('kbd', 'key', '↵'), openLabel);
  foot.append(down, tab, status, open);
  status.setAttribute('role', 'status');
  panel.append(head, body, foot);
  projects.id = 'dsh-picker-projects'; results.id = 'dsh-picker-results';
  for (const list of [projects, results]) list.setAttribute('role', 'listbox');
  field.type = 'text'; field.autocomplete = 'off'; field.spellcheck = false; field.maxLength = 500;
  field.setAttribute('role', 'combobox');
  field.setAttribute('aria-expanded', 'true');
  field.setAttribute('aria-autocomplete', 'list');

  function focus() { field.focus({ preventScroll: true }); }
  function stopHover() { clearTimeout(hoverTimer); waiting = undefined; }
  function label(node, text) { node.title = text; node.setAttribute('aria-label', text); }
  function paintHeader() {
    const filtered = !!model.query && !model.scope;
    panel.dataset.compact = String(!!model.query);
    chip.hidden = !model.scope;
    if (model.scope) {
      chip.replaceChildren(icon('folderOpen'), el('span', 'name', model.active.name), icon('close', 12));
      label(chip, copy.all + ' · ' + model.active.name);
    }
    field.placeholder = model.scope ? copy.within : copy.search;
    field.setAttribute('aria-label', model.scope ? copy.within + ' · ' + model.active.name : copy.search);
    clear.hidden = !field.value;
    label(clear, copy.clear);
    label(esc, model.query ? copy.clear : model.scope ? copy.all : copy.close);
    projects.setAttribute('aria-label', copy.projects);
    results.setAttribute('aria-label', copy.chooseRow);
    projectLabel.textContent = filtered ? copy.matched : copy.projects;
    sort.hidden = filtered;
    sort.replaceChildren(icon('sort', 13), el('span', 'sort-text', model.priority ? copy.priority : copy.recency));
    label(sort, copy.order + ' · ' + (model.priority ? copy.priority : copy.recency));
    scope.hidden = !model.active;
    scope.replaceChildren(icon(model.scope ? 'back' : 'filter', 13), model.scope ? copy.all : copy.scope);
  }

  function paintProjects() {
    const fragment = doc.createDocumentFragment();
    model.projects.forEach((project, index) => {
      const line = el('div', 'project-line'), selected = index === model.projectIndex;
      const option = makeButton('project', () => scopeTo(model.scope === project.id ? undefined : project.id));
      line.dataset.picked = String(selected);
      option.id = 'dsh-picker-project-' + index;
      option.setAttribute('role', 'option');
      option.setAttribute('aria-selected', String(selected));
      option.title = [project.name, project.path].filter(Boolean).join(' · ');
      const name = el('span', 'name');
      highlightMatch(name, project.name, terms);
      option.append(icon(selected ? 'folderOpen' : 'folder', 19), name);
      line.append(option);
      const summary = [project.name];
      for (const signal of project.signals) {
        const count = signal.ids.length;
        const text = copy[signal.kind] + ' × ' + count;
        summary.push(text);
        const hint = model.query ? el('span', 'signal') : makeButton('signal', () => navigate(() => model.jump(project, signal)));
        hint.dataset.kind = signal.kind;
        hint.append(icon(signal.kind));
        if (count > 1) hint.append(String(count));
        label(hint, [project.name, text, model.query ? '' : count > 1 ? copy.cycle : copy.locate].filter(Boolean).join(' · '));
        line.append(hint);
      }
      option.setAttribute('aria-label', summary.join(' · '));
      line.addEventListener('pointermove', event => {
        if (model.scope || event.pointerType !== 'mouse' || (!event.movementX && !event.movementY)) return;
        if (!option.contains(event.target)) { stopHover(); return; }
        if (waiting === index || (model.inProjects && selectedProject === line)) return;
        stopHover();
        waiting = index;
        hoverTimer = setTimeout(() => navigate(() => model.selectProject(index), false), 75);
      });
      line.addEventListener('pointerleave', stopHover);
      fragment.append(line);
    });
    projects.replaceChildren(fragment);
  }

  function sessionRow(row, index) {
    const node = el('button', 'row');
    node.id = 'dsh-picker-row-' + index;
    node.dataset.index = index;
    node.setAttribute('role', 'option');
    node.setAttribute('aria-selected', 'false');
    node.title = row.title;
    const text = el('span', 'text'), name = el('span', 'name');
    highlightMatch(name, row.title, terms);
    text.append(name);
    if (row.snippet) {
      const snippet = el('span', 'snippet');
      highlightMatch(snippet, row.snippet, terms);
      text.append(snippet);
    }
    node.append(icon('chat'), text);
    const kinds = row.kinds.length || !row.draft ? row.kinds : ['draft'];
    const labels = [];
    for (const kind of kinds) {
      const state = el('span', 'state');
      state.dataset.kind = kind;
      const value = kind === 'pending' && row.approval ? copy.approval : copy[kind];
      state.title = value;
      labels.push(value);
      state.append(icon(kind));
      if (kinds.length === 1) state.append(el('span', 'state-text', value));
      node.append(state);
    }
    const time = row.current ? copy.current : relativeTime(row.updatedAt, locale);
    node.setAttribute('aria-label', [row.title, row.snippet, ...labels, time].filter(Boolean).join(' · '));
    node.append(el('span', 'time', time), icon('enter', 15));
    return node;
  }

  // Only materialize the visible portion of a long project, plus a buffer.
  function appendRows(end) {
    const fragment = doc.createDocumentFragment();
    for (let i = results.childElementCount; i < Math.min(model.rows.length, end); i++) {
      fragment.append(sessionRow(model.rows[i], i));
    }
    results.append(fragment);
  }

  function paintRows(end = 32) {
    title.hidden = !model.active;
    total.textContent = (model.query ? copy.results : copy.recent) + ' · ' + model.rows.length;
    results.replaceChildren();
    if (model.rows.length) {
      appendRows(Math.max(end, model.rowIndex + 1));
      return;
    }
    const empty = el('div', 'empty');
    empty.append(icon('search', 26), el('span', 'empty-text', !model.query ? copy.none
      : caption === 'searching' ? copy.searching : copy.empty));
    if (model.query && caption !== 'searching') {
      const broaden = makeButton('broaden', model.scope ? () => scopeTo(undefined) : clearQuery);
      broaden.textContent = model.scope ? copy.broaden : copy.clear;
      empty.append(broaden);
    }
    results.append(empty);
  }

  let selectedProject, selectedRow;
  function markProject(line, picked) {
    if (!line) return;
    line.dataset.picked = String(picked);
    const option = line.firstElementChild;
    option.setAttribute('aria-selected', String(picked));
    option.firstElementChild.replaceWith(icon(picked ? 'folderOpen' : 'folder', 19));
  }

  function syncSelection(reveal) {
    const line = projects.children[model.projectIndex];
    if (line !== selectedProject) {
      markProject(selectedProject, false);
      markProject(line, true);
      selectedProject = line;
    }
    if (model.selected && model.rowIndex >= results.childElementCount) appendRows(model.rowIndex + 32);
    const row = !model.inProjects && model.selected ? results.children[model.rowIndex] : undefined;
    if (selectedRow !== row) {
      selectedRow?.setAttribute('aria-selected', 'false');
      row?.setAttribute('aria-selected', 'true');
      selectedRow = row;
    }
    const active = model.inProjects ? line?.firstElementChild : row;
    field.setAttribute('aria-controls', model.inProjects ? projects.id : results.id);
    if (active) field.setAttribute('aria-activedescendant', active.id);
    else field.removeAttribute('aria-activedescendant');
    if (reveal) revealSelection();
    downLabel.textContent = model.inProjects ? copy.chooseProject : copy.chooseRow;
    tabLabel.textContent = model.scope ? copy.all : model.inProjects ? copy.chooseRow : copy.chooseProject;
    openLabel.textContent = model.inProjects ? copy.enter : copy.open;
    open.disabled = !active;
    down.disabled = !active;
    tab.disabled = !model.active;
    status.textContent = caption ? copy[caption] : model.query ? copy.count(model.count) : '';
    status.title = status.textContent;
    status.dataset.notice = String(!!caption);
  }

  function revealSelection() {
    revealOption(projects, selectedProject);
    revealOption(results, selectedRow);
  }
  // The project column becomes a horizontal strip in a narrow window.
  const Observer = doc.defaultView?.ResizeObserver || ResizeObserver;
  const observer = new Observer(revealSelection);

  function paint(preserve = false) {
    stopHover();
    const projectMoved = selectedProject && selectedProject !== projects.children[model.projectIndex];
    const left = preserve ? projects.scrollLeft : 0, top = preserve ? projects.scrollTop : 0;
    const scroll = preserve ? results.scrollTop : 0;
    const drawn = preserve ? results.childElementCount : 32;
    selectedProject = selectedRow = undefined;
    paintHeader();
    paintProjects();
    paintRows(Math.max(drawn, 32));
    projects.scrollTop = top;
    projects.scrollLeft = left;
    results.scrollTop = scroll;
    syncSelection(!preserve || projectMoved);
  }

  function navigate(change, reveal = true) {
    stopHover();
    const before = model.active, previousScope = model.scope;
    change();
    if (previousScope !== model.scope) paintHeader();
    if (model.active !== before) {
      paintRows();
      results.scrollTop = 0;
    }
    syncSelection(reveal);
    if (reveal) focus();
  }
  function toggleOrder() {
    model.priority = !model.priority;
    try { preferences?.setItem(orderKey, model.priority ? 'status' : 'recent'); } catch { /* Optional. */ }
    model.rebuild();
    paint();
    focus();
  }
  function scopeTo(id) {
    model.scopeTo(id);
    paint();
    focus();
  }
  function changeColumn() {
    if (model.scope) scopeTo(undefined);
    else navigate(() => model.changeColumn());
  }
  function move(delta) { navigate(() => model.move(delta)); }
  function choose() {
    if (model.inProjects && model.active) scopeTo(model.active.id);
    else if (model.selected) close(true);
  }
  function update() {
    const query = field.value.trim();
    clear.hidden = !field.value;
    if (closed || composing || query === model.query) return;
    lookup?.cancel();
    terms = query.toLowerCase().split(/\s+/).filter(Boolean).sort((a, b) => b.length - a.length);
    model.search(query);
    caption = query ? lookup ? 'searching' : 'partial' : '';
    paint();
    if (!query) return;
    lookup?.run(query, (page, streaming) => {
      if (closed) return;
      const hadSelection = !!model.selected;
      if (page) model.messageHits = page.items;
      model.rebuild();
      caption = streaming ? 'searching'
        : !page || page.available === false ? 'partial'
        : page.complete === false ? 'incomplete' : page.hasMore ? 'more' : '';
      paint(hadSelection);
    });
  }
  function clearQuery() { field.value = ''; update(); focus(); }
  function cancel() {
    if (field.value) clearQuery();
    else if (model.scope) scopeTo(undefined);
    else close(false);
  }
  function key(event) {
    if (composing || event.isComposing || event.keyCode === 229 || event.ctrlKey || event.metaKey || event.altKey) return;
    const name = event.key.toLowerCase();
    const delta = { arrowup: -1, arrowdown: 1, pageup: -5, pagedown: 5 }[name];
    let action;
    if (delta) action = () => move(delta);
    else if (name === 'escape') action = cancel;
    else if (name === 'enter') action = choose;
    else if (name === 'tab') action = changeColumn;
    else if (!field.value) {
      if (name === 'arrowright' && model.inProjects) action = changeColumn;
      if (name === 'arrowleft' && !model.inProjects) action = changeColumn;
      if (name === 'backspace' && model.scope) action = changeColumn;
    }
    if (!action) return;
    event.preventDefault();
    event.stopImmediatePropagation();
    if (!event.repeat || delta) action();
  }

  field.addEventListener('input', update);
  field.addEventListener('compositionstart', () => { composing = true; });
  field.addEventListener('compositionend', () => { composing = false; update(); });
  panel.addEventListener('mousedown', event => {
    if (event.target !== field) { event.preventDefault(); focus(); }
  });
  results.addEventListener('scroll', () => {
    const end = results.childElementCount;
    if (end < model.rows.length && results.scrollHeight - results.scrollTop - results.clientHeight < 160) appendRows(end + 32);
  });
  results.addEventListener('pointermove', event => {
    if (event.pointerType !== 'mouse' || (!event.movementX && !event.movementY)) return;
    const row = event.target.closest('[data-index]');
    if (row && row !== selectedRow) navigate(() => model.selectRow(Number(row.dataset.index)), false);
  });
  function activate(event) {
    const row = event.target.closest('[data-index]');
    if (!row || !results.contains(row)) return;
    event.preventDefault();
    model.selectRow(Number(row.dataset.index));
    close(true);
  }
  results.addEventListener('click', activate);
  results.addEventListener('contextmenu', event => { if (event.ctrlKey) activate(event); });

  return {
    get selected() { return model.selected?.id; },
    focus, key,
    refresh(next) {
      if (closed) return false;
      if (locale === next.locale && sameCatalog(model.catalog, next.catalog)) return true;
      locale = next.locale;
      copy = PICKER_COPY[locale];
      model.catalog = next.catalog;
      model.rebuild();
      paint(true);
      return true;
    },
    start() { paint(); focus(); observer.observe(panel); },
    destroy() { closed = true; observer.disconnect(); stopHover(); lookup?.cancel(); },
  };
}
