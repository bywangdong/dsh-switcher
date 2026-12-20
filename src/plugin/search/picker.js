import { mountSearchCards } from './cards.js';
import { localMatches, mergeMessageHits, messageLookup } from './discovery.js';

const PICKER_COPY = {
  zh: {
    search: '搜索全部会话', clear: '清空搜索', cancel: '取消', next: '横向切换', down: '推荐', up: '快切',
    resume: '可能想继续', earlier: '更早的会话', open: '打开',
    searching: '正在搜索正文…', partial: '仅搜索标题和项目',
    more: '还有更多正文结果，请缩小范围', empty: '没有找到匹配的会话', none: '没有其他会话',
    related: '同一项目的相关会话', current: '当前', results: '个会话',
  },
  en: {
    search: 'Search all sessions', clear: 'Clear search', cancel: 'Cancel', next: 'Cycle cards', down: 'Suggestions', up: 'Cards',
    resume: 'Continue', earlier: 'Earlier sessions', open: 'Open',
    searching: 'Searching messages…', partial: 'Titles and projects only',
    more: 'More messages found. Refine the search.', empty: 'No matching sessions', none: 'No other sessions',
    related: 'Related session in this project', current: 'Current', results: 'sessions',
  },
};

function pickerElement(tag, name, text) {
  const el = document.createElement(tag);
  el.className = 'dsh-picker-' + name;
  if (tag === 'button') { el.type = 'button'; el.tabIndex = -1; }
  if (text) el.textContent = text;
  return el;
}

function pickerIcon(path) {
  const ns = 'http://www.w3.org/2000/svg', svg = document.createElementNS(ns, 'svg');
  svg.setAttribute('viewBox', '0 0 24 24'); svg.setAttribute('aria-hidden', 'true');
  const p = document.createElementNS(ns, 'path');
  p.setAttribute('d', path); svg.append(p); return svg;
}

function highlightMatch(target, text, query) {
  const terms = query.split(/\s+/).filter(Boolean).map(word => word.toLowerCase());
  const folded = text.toLowerCase();
  let pos = 0;
  while (pos < text.length) {
    let index = -1, length = 0;
    for (const term of terms) {
      const hit = folded.indexOf(term, pos);
      if (hit >= 0 && (index < 0 || hit < index)) { index = hit; length = term.length; }
    }
    if (index < 0) { target.append(text.slice(pos)); break; }
    target.append(text.slice(pos, index), pickerElement('mark', 'match', text.slice(index, index + length)));
    pos = index + length;
  }
}

export function mountSessionPicker({ panel, data, host, close }) {
  const { catalog, cards: ids, locale } = data;
  const list = pickerElement('div', 'cards');
  list.setAttribute('role', 'listbox');
  list.setAttribute('aria-label', locale === 'zh' ? '最近会话' : 'Recent sessions');
  let column = 0;
  const copy = PICKER_COPY[locale] || PICKER_COPY.zh;
  const head = pickerElement('div', 'head'), field = pickerElement('input', 'input');
  const clear = pickerElement('button', 'clear', '×'), esc = pickerElement('button', 'escape', 'Esc');
  const results = pickerElement('div', 'results'), foot = pickerElement('div', 'foot');
  const status = pickerElement('span', 'count');
  const lookup = host.searchMessages && messageLookup(host.searchMessages);
  let items = catalog.rest, index = ids.length ? -1 : 0, composing = false;
  let query = '', caption = '', savedIndex = index, savedScroll = 0, savedDrawn = 0, drawn = 0, closed = false;
  let nodes = [];
  field.type = 'text'; field.autocomplete = 'off'; field.spellcheck = false; field.maxLength = 500;
  field.placeholder = copy.search; field.setAttribute('aria-label', copy.search);
  field.setAttribute('role', 'combobox'); field.setAttribute('aria-expanded', 'true');
  field.setAttribute('aria-autocomplete', 'list');
  list.id = 'dsh-picker-cards'; results.id = 'dsh-picker-results';
  results.setAttribute('role', 'listbox'); results.setAttribute('aria-label', copy.search);
  field.setAttribute('aria-controls', list.id + ' ' + results.id);
  status.setAttribute('role', 'status');
  clear.setAttribute('aria-label', copy.clear); esc.setAttribute('aria-label', copy.cancel);
  head.append(pickerIcon('M18 10.5a7.5 7.5 0 1 1-15 0 7.5 7.5 0 0 1 15 0ZM16 16l5 5'), field, clear, esc);
  panel.append(head, list, results, foot);
  const strip = mountSearchCards(list, data, i => {
    if (query || (column === i && index < 0)) return;
    column = i;
    if (index >= 0) setIndex(-1);
    else controls();
  }, () => close(true));

  function control(key, text, run) {
    const button = pickerElement('button', 'action');
    if (key) button.append(pickerElement('kbd', 'key', key));
    button.append(pickerElement('span', 'action-text', text));
    button.addEventListener('click', run);
    foot.append(button);
    return button;
  }
  const next = control('Tab', copy.next, event => moveCard(event.shiftKey ? -1 : 1));
  const toggle = control('↓', copy.down, () => setIndex(index < 0 ? 0 : -1));
  const more = control('', copy.earlier + ' ↓', () => setIndex(index >= 5 ? 0 : 5, true));
  foot.append(status);
  const open = control('', '↵  ' + copy.open, () => close(true));

  function controls() {
    const cards = !query && ids.length > 0;
    list.hidden = !cards;
    next.hidden = !cards;
    toggle.hidden = !cards || !items.length;
    toggle.firstChild.textContent = index === -1 ? '↓' : '↑';
    toggle.lastChild.textContent = index === -1 ? copy.down : copy.up;
    more.hidden = !!query || items.length <= 5;
    more.lastChild.textContent = index >= 5 ? copy.resume + ' ↑' : copy.earlier + ' ↓';
    status.textContent = caption || (query ? items.length + ' ' + copy.results : '');
    clear.hidden = !field.value;
    open.disabled = index >= 0 && !items[index];
    panel.dataset.query = String(!!query);
    panel.dataset.cursor = index === -1 ? 'cards' : 'results';
    strip.select(index < 0 ? column : -1);
    const activeId = index < 0 ? list.getAttribute('aria-activedescendant') : nodes[index]?.id;
    if (activeId) field.setAttribute('aria-activedescendant', activeId);
    else field.removeAttribute('aria-activedescendant');
  }

  function focus() {
    if (closed) return;
    if (document.activeElement !== field) field.focus({ preventScroll: true });
  }

  function appendBatch(until) {
    const fragment = document.createDocumentFragment();
    for (; drawn < Math.min(until, items.length); drawn++) {
      const i = drawn, row = items[i];
      if (!query && (i === 0 || i === 5)) {
        fragment.append(pickerElement('div', 'group', i === 0 ? copy.resume : copy.earlier));
      }
      const button = pickerElement('button', 'row');
      button.id = 'dsh-picker-result-' + i;
      button.dataset.index = String(i);
      button.setAttribute('role', 'option');
      button.setAttribute('aria-selected', String(i === index));
      const title = pickerElement('span', 'name'), project = pickerElement('span', 'project');
      highlightMatch(title, row.title, query);
      highlightMatch(project, row.project, query);
      let label = title;
      if (row.snippet) {
        label = pickerElement('span', 'body');
        const snippet = pickerElement('span', 'snippet');
        const hit = row.snippet.toLowerCase().indexOf(query.toLowerCase());
        const prefix = hit < 0 ? [] : Array.from(row.snippet.slice(0, hit));
        // Keep a long lead-in from pushing the actual match past the ellipsis.
        const text = prefix.length > 8 ? '…' + prefix.slice(-8).join('') + row.snippet.slice(hit) : row.snippet;
        highlightMatch(snippet, text, query);
        label.append(title, snippet);
        button.dataset.message = 'true';
      }
      button.title = [row.title, row.project, row.snippet].filter(Boolean).join(' · ');
      const link = row.related && !query;
      if (link) { button.dataset.related = 'true'; button.title = copy.related + ' · ' + button.title; }
      button.append(pickerIcon(link
        ? 'M9.5 14.5l5-5M8 9l-3 3a5 5 0 0 0 7 7l3-3M9 8l3-3a5 5 0 0 1 7 7l-3 3'
        : 'M6 4h12a3 3 0 0 1 3 3v8a3 3 0 0 1-3 3H9l-5.5 3V7A3 3 0 0 1 6 4Z'), label);
      if (row.current) button.append(pickerElement('span', 'current', copy.current));
      button.append(project, pickerElement('span', 'return', '↵'));
      nodes.push(button); fragment.append(button);
    }
    results.append(fragment);
  }

  function paint(count = 30) {
    results.replaceChildren(); drawn = 0; nodes = [];
    appendBatch(Math.max(count, index + 1));
    if (!items.length) {
      results.append(pickerElement('div', 'empty', query
        ? (caption === copy.searching ? copy.searching : copy.empty) : copy.none));
    }
    results.scrollTop = 0;
    controls();
  }

  function setIndex(value, alignTop = false) {
    if (closed || (!items.length && (query || !ids.length))) return;
    const min = !query && ids.length ? -1 : 0;
    const target = Math.max(min, Math.min(items.length - 1, value));
    if (target >= drawn) appendBatch(target + 30);
    nodes[index]?.setAttribute('aria-selected', 'false');
    index = target;
    const row = nodes[index];
    row?.setAttribute('aria-selected', 'true');
    controls();
    if (row) {
      const top = row.offsetTop;
      const start = !query && (index === 0 || index === 5) ? row.previousElementSibling.offsetTop : top;
      if (alignTop || start < results.scrollTop) results.scrollTop = start;
      else if (top + row.offsetHeight > results.scrollTop + results.clientHeight) {
        results.scrollTop = top + row.offsetHeight - results.clientHeight;
      }
    }
  }

  function moveCard(direction) {
    if (!ids.length || query) return;
    if (index >= 0) setIndex(-1);
    else column = (column + direction + ids.length) % ids.length;
    controls();
  }

  function update() {
    const text = field.value.trim();
    if (closed || composing || text === query) { clear.hidden = !field.value; return; }
    if (!query) { savedIndex = index; savedScroll = results.scrollTop; savedDrawn = drawn; }
    lookup?.cancel();
    query = text;
    if (!query) {
      caption = ''; items = catalog.rest; index = savedIndex;
      paint(savedDrawn); results.scrollTop = savedScroll; return;
    }
    const local = localMatches(catalog, query);
    items = local; index = 0;
    caption = lookup ? copy.searching : copy.partial;
    paint();
    lookup?.run(query, page => {
      if (closed) return;
      // Metadata matches stay in place while the host searches messages.
      items = mergeMessageHits(catalog, local, page?.items);
      caption = !page ? copy.partial : page.hasMore ? copy.more : '';
      // Don't replace rows already under the pointer, or reset deep scroll.
      if (!local.length) paint();
      else {
        appendBatch(Math.max(drawn, 30));
        controls();
      }
    });
  }

  function clearQuery() {
    field.value = ''; update(); focus();
  }
  function cancel() {
    if (field.value) clearQuery();
    else close(false);
  }
  function consume(event) { event.preventDefault(); event.stopImmediatePropagation(); }
  function key(event) {
    if (composing || event.isComposing || event.keyCode === 229) return;
    const name = event.key.toLowerCase();
    if (event.ctrlKey || event.metaKey || event.altKey) return;
    if (name === 'escape') { consume(event); cancel(); return; }
    if (name === 'enter') { consume(event); if (!open.disabled) close(true); return; }
    if (name === 'tab' || (!query && ['arrowright', 'arrowleft'].includes(name))) {
      consume(event);
      if (!event.repeat) {
        if (!query) moveCard(event.shiftKey || name === 'arrowleft' ? -1 : 1);
        else setIndex(index + (event.shiftKey ? -1 : 1));
      }
      return;
    }
    const delta = { arrowup: -1, arrowdown: 1, pageup: -5, pagedown: 5 }[name];
    if (delta) { consume(event); setIndex(index + delta); }
  }

  field.addEventListener('input', update);
  field.addEventListener('compositionstart', () => { composing = true; });
  field.addEventListener('compositionend', () => { composing = false; update(); });
  clear.addEventListener('click', clearQuery);
  esc.addEventListener('click', cancel);
  results.addEventListener('scroll', () => {
    if (results.scrollHeight - results.scrollTop - results.clientHeight < 160 && drawn < items.length) appendBatch(drawn + 30);
  });
  const activate = event => {
    const row = event.target.closest('[data-index]');
    if (!row || !results.contains(row)) return;
    event.preventDefault();
    index = Number(row.dataset.index);
    close(true);
  };
  results.addEventListener('click', activate);
  results.addEventListener('contextmenu', event => { if (event.ctrlKey) activate(event); });
  // Keep the insertion point (and Chinese input context) when clicking a hint.
  panel.addEventListener('mousedown', event => {
    if (event.target.closest('button')) event.preventDefault();
  });

  return {
    get selected() { return index < 0 ? ids[column] : items[index]?.id; },
    focus, key, refresh: strip.refresh,
    start() { paint(); focus(); },
    destroy() { closed = true; lookup?.cancel(); },
  };
}
