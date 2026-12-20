function cardStatus(row, state, lang) {
  const zh = lang === 'zh';
  if (state?.pending) return ['pending', zh ? (state.pending === 'approval' ? '待确认' : '待回应') : 'Pending'];
  if (state?.running) return ['running', zh ? '运行中' : 'Running'];
  if (state?.failed) return ['failed', zh ? '上轮失败' : 'Failed'];
  if (state?.unread) return ['unread', zh ? '新结果' : 'New result'];
  if (row.draft) return ['draft', zh ? '草稿' : 'Draft'];
  const stamp = typeof row.updatedAt === 'number' ? row.updatedAt : Date.parse(row.updatedAt);
  if (!stamp) return ['idle', zh ? '已就绪' : 'Ready'];
  const mins = Math.floor((Date.now() - stamp) / 60000);
  if (mins < 1) return ['idle', zh ? '刚刚' : 'Just now'];
  if (mins < 60) return ['idle', mins + (zh ? ' 分钟前' : 'm ago')];
  const today = new Date();
  today.setHours(0, 0, 0, 0);
  if (stamp >= today.getTime()) return ['idle', Math.floor(mins / 60) + (zh ? ' 小时前' : 'h ago')];
  today.setDate(today.getDate() - 1);
  return ['idle', stamp >= today.getTime() ? (zh ? '昨天' : 'Yesterday') : (zh ? '更早' : 'Earlier')];
}

// One fixed set of destinations per opening. Live updates only change labels.
export function mountSearchCards(list, data, choose, commit) {
  const ids = data.cards;
  const nodes = ids.map((id, index) => {
    const card = document.createElement('button');
    card.className = 'dsh-picker-card';
    card.type = 'button'; card.tabIndex = -1;
    card.setAttribute('role', 'option'); card.id = 'dsh-picker-card-' + index;
    const [status, title, project] = ['status', 'title', 'workspace'].map(name => {
      const el = document.createElement('span');
      el.className = 'dsh-picker-' + name;
      card.append(el);
      return el;
    });
    card.addEventListener('pointermove', event => {
      if (event.movementX || event.movementY) choose(index);
    });
    card.addEventListener('click', () => { choose(index); commit(); });
    list.append(card);
    return { id, card, status, title, project };
  });

  function refresh({ catalog, state, locale }) {
    for (const { id, card, title, project, status } of nodes) {
      const row = catalog.byId.get(id);
      if (!row) return false;
      const [kind, label] = cardStatus(row, state.get(id), locale);
      status.dataset.kind = kind;
      status.textContent = label;
      title.textContent = row.title;
      project.textContent = row.project;
      card.title = row.title + ' · ' + row.project;
    }
    return true;
  }
  function select(index) {
    nodes.forEach(({ card }, i) => card.setAttribute('aria-selected', String(i === index)));
    const node = nodes[index]?.card;
    if (!node) { list.removeAttribute('aria-activedescendant'); return; }
    list.setAttribute('aria-activedescendant', node.id);
    const left = node.offsetLeft, right = left + node.offsetWidth;
    if (left < list.scrollLeft) list.scrollLeft = left;
    else if (right > list.scrollLeft + list.clientWidth) list.scrollLeft = right - list.clientWidth;
  }

  refresh(data);
  return { refresh, select };
}
