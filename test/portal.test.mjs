import test from 'node:test';
import assert from 'node:assert/strict';
import { createPrefsStore, sessionPresentation } from '../src/plugin/core.js';
import { mountSwitcher } from '../src/plugin/view.js';
import { installHistorySearch } from '../src/plugin/search/controller.js';

function createFakeDom(t) {
  class FakeNode extends EventTarget {
    children = [];
    attributes = new Map();
    dataset = {};
    style = { setProperty(k, v) { this[k] = v; } };
    className = '';
    id = '';
    tabIndex = 0;
    _text = '';
    get textContent() { return this._text; }
    set textContent(v) { this._text = String(v); if (v === '') this.children = []; }
    title = '';
    value = '';
    hidden = false;
    disabled = false;
    scrollLeft = 0;
    scrollTop = 0;
    clientWidth = 900;
    scrollWidth = 100;
    clientHeight = 40;
    scrollHeight = 20;
    offsetWidth = 176;
    isConnected = true;
    parent = null;
    constructor(ownerDocument, tagName = 'DIV') {
      super();
      this.ownerDocument = ownerDocument;
      this.tagName = tagName;
    }
    get childElementCount() { return this.children.length; }
    get firstElementChild() { return this.children[0] ?? null; }
    append(...nodes) {
      for (const child of nodes) {
        if (child && typeof child === 'object') {
          if (child.tagName === '#FRAGMENT') {
            this.append(...child.children);
            child.children = [];
            continue;
          }
          child.parent = this;
          this.children.push(child);
        }
      }
    }
    replaceChildren(...nodes) {
      for (const child of this.children) child.parent = null;
      this.children = [];
      this.append(...nodes);
    }
    replaceWith(node) {
      if (!this.parent) return;
      const idx = this.parent.children.indexOf(this);
      if (idx >= 0) {
        node.parent = this.parent;
        this.parent.children[idx] = node;
        this.parent = null;
      }
    }
    remove() {
      if (!this.parent) return;
      this.parent.children = this.parent.children.filter(c => c !== this);
      this.parent = null;
    }
    setAttribute(k, v) { this.attributes.set(k, String(v)); }
    getAttribute(k) { return this.attributes.get(k) ?? null; }
    removeAttribute(k) { this.attributes.delete(k); }
    focus() {
      this.ownerDocument.activeElement = this;
      this.focusCount = (this.focusCount || 0) + 1;
    }
    contains(other) {
      if (!other) return false;
      if (other === this) return true;
      return this.children.some(child => child.contains(other));
    }
    closest() { return null; }
    getBoundingClientRect() { return { top: 0, bottom: 40, left: 0, right: 200, width: 200, height: 40 }; }
    querySelector() { return null; }
  }

  function makeDocument(name) {
    let focused = false;
    const win = Object.assign(new EventTarget(), {
      name,
      focusCalls: 0,
      focus() { this.focusCalls++; focused = true; },
      getSelection: () => null,
      ResizeObserver: class { observe() {} disconnect() {} },
    });
    const doc = Object.assign(new EventTarget(), {
      name,
      hidden: false,
      activeElement: null,
      defaultView: win,
      hasFocus: () => focused,
      setFocused(next) { focused = next; },
      createElement: tag => new FakeNode(doc, String(tag).toUpperCase()),
      createElementNS: (_ns, tag) => new FakeNode(doc, String(tag).toUpperCase()),
      createDocumentFragment: () => new FakeNode(doc, '#FRAGMENT'),
      querySelector(sel) {
        const queue = [...this.body.children];
        while (queue.length) {
          const cur = queue.shift();
          if (sel.includes('aria-modal="true"') && cur.getAttribute('aria-modal') === 'true') return cur;
          queue.push(...cur.children);
        }
        return null;
      },
    });
    doc.documentElement = Object.assign(new FakeNode(doc, 'HTML'), { lang: 'zh-CN' });
    doc.head = new FakeNode(doc, 'HEAD');
    doc.body = new FakeNode(doc, 'BODY');
    win.document = doc;
    return { doc, win };
  }

  const main = makeDocument('main');
  const portal = makeDocument('portal');
  main.doc.setFocused(true);

  const media = Object.assign(new EventTarget(), { matches: false });
  let frameId = 0;
  const frames = new Map();
  const globals = {
    window: main.win,
    document: main.doc,
    HTMLInputElement: class {},
    HTMLTextAreaElement: class {},
    ResizeObserver: class { observe() {} disconnect() {} },
    matchMedia: () => media,
    requestAnimationFrame: fn => { frames.set(++frameId, fn); return frameId; },
    cancelAnimationFrame: id => frames.delete(id),
  };
  const prev = new Map(Object.keys(globals).map(k => [k, Object.getOwnPropertyDescriptor(globalThis, k)]));
  for (const [k, v] of Object.entries(globals)) {
    Object.defineProperty(globalThis, k, { configurable: true, writable: true, value: v });
  }
  t.after(() => {
    for (const [k, d] of prev) {
      if (d) Object.defineProperty(globalThis, k, d);
      else delete globalThis[k];
    }
  });

  function keyEvent(type, props = {}) {
    return Object.assign(new Event(type, { cancelable: true }), {
      key: '', code: '', ctrlKey: false, shiftKey: false, altKey: false, metaKey: false,
      repeat: false, isComposing: false, keyCode: 0,
      ...props,
    });
  }

  return { FakeNode, main, portal, keyEvent };
}

test('mountSwitcher renders in dsh:overlay-document portal, handles portal keyboard/blur, and restores opener focus', async t => {
  const env = createFakeDom(t);
  let portalEnabled = true;
  env.main.doc.addEventListener('dsh:overlay-document', event => {
    if (portalEnabled) event.detail.target = env.portal.doc;
  });

  const opened = [];
  const prefs = createPrefsStore();
  const container = env.main.doc.createElement('div');
  const composer = env.main.doc.createElement('div');
  env.main.doc.body.append(container, composer);
  composer.focus();

  const ids = ['s1', 's2', 's3'];
  const host = {
    current: () => 's1',
    candidates: () => ids,
    exists: id => ids.includes(id),
    theme: () => 'dark',
    prefs: () => prefs.getSnapshot(),
    row: id => ({
      id,
      title: `Session ${id}`,
      workspaceName: 'Work',
      text: '',
      placeholder: '',
      ...sessionPresentation({}, { updatedAt: Date.now() }, false),
    }),
    preview: () => () => {},
    subscribe: () => () => {},
    open: id => { opened.push(id); },
  };

  const sw = mountSwitcher(container, host);
  const inlineBox = env.main.doc.createElement('div');
  const inlineSw = mountSwitcher(inlineBox, host, { inline: true });
  try {
    // Inline preview must NEVER move into the portal document.
    inlineSw.begin(1, true);
    assert.equal(inlineBox.children.length, 1);
    assert.equal(env.portal.doc.body.children.length, 0);

    // Trigger Ctrl+Tab on opener window -> overlay mounts into portal document body.
    env.main.win.dispatchEvent(env.keyEvent('keydown', { key: 'Tab', ctrlKey: true }));
    assert.equal(sw.active, true);
    assert.equal(container.children.length, 0);
    assert.equal(env.portal.doc.body.children.length, 1);
    assert.equal(env.portal.doc.body.children[0].ownerDocument, env.portal.doc);
    assert.equal(env.portal.doc.body.children[0].getAttribute('aria-modal'), 'true');

    // Focus transfers from main window to portal window: main blur must NOT cancel the switcher.
    env.main.doc.setFocused(false);
    env.portal.doc.setFocused(true);
    env.main.win.dispatchEvent(new Event('blur'));
    env.portal.win.dispatchEvent(new Event('focus'));
    await new Promise(resolve => setTimeout(resolve, 110));
    assert.equal(sw.active, true);

    // Stepping via Tab and committing via Control keyup on the portal window works.
    env.portal.win.dispatchEvent(env.keyEvent('keydown', { key: 'Tab', ctrlKey: true }));
    env.portal.win.dispatchEvent(env.keyEvent('keyup', { key: 'Control', ctrlKey: false }));
    assert.equal(sw.active, false);
    assert.equal(env.portal.doc.body.children.length, 0);
    assert.deepEqual(opened, ['s3']);

    // Cancelling via Escape on portal window restores focus to opener window + composer.
    env.main.doc.setFocused(true);
    env.portal.doc.setFocused(false);
    composer.focus();
    const prevWinFocus = env.main.win.focusCalls;
    env.main.win.dispatchEvent(env.keyEvent('keydown', { key: 'Tab', ctrlKey: true }));
    assert.equal(sw.active, true);
    env.portal.win.dispatchEvent(env.keyEvent('keydown', { key: 'Escape', ctrlKey: true }));
    assert.equal(sw.active, false);
    assert.equal(env.main.win.focusCalls, prevWinFocus + 1);
    assert.equal(env.main.doc.activeElement, composer);

    // Portal modal blocks opening a second switcher cycle.
    const otherModal = env.portal.doc.createElement('div');
    otherModal.setAttribute('aria-modal', 'true');
    env.portal.doc.body.append(otherModal);
    env.main.win.dispatchEvent(env.keyEvent('keydown', { key: 'Tab', ctrlKey: true }));
    assert.equal(sw.active, false);
    otherModal.remove();

    // Blurring the portal window cancels the switcher cleanly.
    env.main.win.dispatchEvent(env.keyEvent('keydown', { key: 'Tab', ctrlKey: true }));
    assert.equal(sw.active, true);
    env.portal.doc.setFocused(false);
    env.portal.win.dispatchEvent(new Event('blur'));
    assert.equal(sw.active, false);
  } finally {
    inlineSw.destroy();
    sw.destroy();
  }
});

test('installHistorySearch mounts Cmd+K dialog in dsh:overlay-document portal and handles portal keys', async t => {
  const env = createFakeDom(t);
  env.main.doc.addEventListener('dsh:overlay-document', event => {
    event.detail.target = env.portal.doc;
  });

  const opened = [];
  const composer = env.main.doc.createElement('div');
  env.main.doc.body.append(composer);
  composer.focus();

  const ctx = {
    theme: { getTheme: () => ({ active: { colorScheme: 'dark' } }) },
    sidebarRight: { mounted: { getSnapshot: () => 's1', subscribe: () => () => {} } },
    sessions: {
      list: {
        getSnapshot: () => ({
          phase: 'ready',
          ids: ['s1', 's2'],
          byId: {
            s1: { id: 's1', title: 'Alpha', updatedAt: Date.now() },
            s2: { id: 's2', title: 'Beta', updatedAt: Date.now() - 1000 },
          },
        }),
        subscribe: () => () => {},
      },
    },
    workspaces: {
      list: {
        getSnapshot: () => ({ phase: 'ready', items: [{ id: 'w1', title: 'Main', sessionIds: ['s1', 's2'] }], archivedSessionIds: [] }),
        subscribe: () => () => {},
      },
    },
    uiWorkspace: { openSession: id => opened.push(id) },
    uiSession: { sessionStatus: { getSnapshot: () => new Map(), subscribe: () => () => {} } },
    get: () => undefined,
  };

  const dispose = installHistorySearch(ctx, '.dsh-history { color: red; }');
  try {
    // Stylesheet is mounted up-front in document.head so portals mirror it before first paint.
    assert.equal(env.main.doc.head.children.length, 1);
    assert.equal(env.main.doc.head.children[0].dataset.dshHistory, 'true');

    // Open via Cmd+K on opener window -> mounts in portal doc.
    env.main.win.dispatchEvent(env.keyEvent('keydown', { key: 'k', code: 'KeyK', metaKey: true }));
    assert.equal(env.main.doc.body.children.length, 1); // only composer
    assert.equal(env.portal.doc.body.children.length, 1);
    const dialog = env.portal.doc.body.children[0];
    assert.equal(dialog.ownerDocument, env.portal.doc);
    assert.equal(dialog.getAttribute('aria-modal'), 'true');

    // Opener blur during portal focus transfer must not close the picker.
    env.main.doc.setFocused(false);
    env.portal.doc.setFocused(true);
    env.main.win.dispatchEvent(new Event('blur'));
    env.portal.win.dispatchEvent(new Event('focus'));
    await new Promise(resolve => setTimeout(resolve, 110));
    assert.equal(env.portal.doc.body.children.length, 1);

    // Escape on portal window closes the dialog and restores opener focus.
    const prevFocus = env.main.win.focusCalls;
    env.portal.win.dispatchEvent(env.keyEvent('keydown', { key: 'Escape' }));
    assert.equal(env.portal.doc.body.children.length, 0);
    assert.equal(env.main.win.focusCalls, prevFocus + 1);
    assert.equal(env.main.doc.activeElement, composer);

    // Disposing removes stylesheet from document.head.
    dispose();
    assert.equal(env.main.doc.head.children.length, 0);
  } finally {
    dispose();
  }
});
