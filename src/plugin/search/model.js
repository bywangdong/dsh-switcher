import { localMatches, mergeMessageHits, visibleProjects, projectPhrase, messageLookup } from './discovery.js';

// Positions are transient. Keep selections by ID across a new status snapshot,
// streamed hits, renames, archival and changes to the project order.
export class PickerModel {
  constructor(catalog, priority) {
    this.catalog = catalog;
    this.priority = priority;
    this.query = '';
    this.projects = [];
    this.projectIndex = 0;
    this.rowIndex = 0;
    this.inProjects = true;
    this.messageHits = [];
    this.rebuild();
  }

  get active() { return this.projects[this.projectIndex]; }
  get rows() { return this.scope && this.hits ? this.scopedHits : this.active?.rows ?? []; }
  get selected() { return this.rows[this.rowIndex]; }
  get count() { return this.scope ? this.rows.length : this.hits?.length; }

  rebuild(project = this.active?.id, session = this.selected?.id) {
    if (this.scope && !this.catalog.byGroup.has(this.scope)) {
      this.scope = undefined;
      this.inProjects = !this.query;
    }
    this.hits = this.query
      ? mergeMessageHits(this.catalog, localMatches(this.catalog, this.query), this.messageHits)
      : undefined;
    this.projects = visibleProjects(this.catalog, this.hits, this.scope, this.priority);
    this.scopedHits = this.scope && this.hits ? this.hits.filter(row => row.group === this.scope) : [];
    this.projectIndex = Math.max(0, this.projects.findIndex(item => item.id === (this.scope || project)));
    this.rowIndex = Math.max(0, this.rows.findIndex(row => row.id === session));
  }

  search(text) {
    if (!this.query) this.beforeSearch = this.active?.id;
    this.query = text;
    this.messageHits = [];
    this.inProjects = !text && !this.scope;
    this.rebuild(text ? null : this.beforeSearch, null);
  }

  scopeTo(id) {
    const previous = this.active?.id, session = this.selected?.id;
    this.scope = id;
    this.inProjects = !id && !this.query;
    this.rebuild(id || previous, session);
  }

  selectProject(index) {
    if (this.scope || !this.projects[index]) return;
    if (this.projectIndex !== index) this.rowIndex = 0;
    this.projectIndex = index;
    this.inProjects = true;
  }

  selectRow(index) {
    if (!this.rows[index]) return;
    this.inProjects = false;
    this.rowIndex = index;
  }

  jump(project, signal) {
    const current = this.inProjects ? -1 : signal.ids.indexOf(this.selected?.id);
    if (this.scope) this.scopeTo(project.id);
    else this.selectProject(this.projects.indexOf(project));
    const target = signal.ids[(current + 1) % signal.ids.length];
    this.selectRow(this.rows.findIndex(row => row.id === target));
  }

  move(delta) {
    const clamp = (index, length) => Math.max(0, Math.min(length - 1, index + delta));
    if (this.inProjects) this.selectProject(clamp(this.projectIndex, this.projects.length));
    else this.selectRow(clamp(this.rowIndex, this.rows.length));
  }

  changeColumn() {
    if (this.scope) this.scopeTo(undefined);
    else if (this.active) this.inProjects = !this.inProjects;
  }
}

// Keep the exact phrase search. When a word identifies a project, also
// search the remaining phrase within it. Preserve already delivered rows.
export function pickerLookup(provider, model, delay) {
  return messageLookup(async (query, signal, batch) => {
    const extra = projectPhrase(model.catalog, query);
    const first = await provider(query, signal, batch);
    if (!extra || first?.available === false || signal.aborted) return first;
    const combine = page => ({
      items: [...first.items, ...page.items.filter(hit =>
        extra.groups.has(model.catalog.byId.get(hit.sessionId)?.group))],
      available: page.available, complete: page.complete !== false && first.complete !== false,
      hasMore: first.hasMore || page.hasMore,
    });
    try {
      return combine(await provider(extra.text, signal, page => batch(combine(page))));
    } catch {
      return { ...first, complete: false };
    }
  }, delay);
}
