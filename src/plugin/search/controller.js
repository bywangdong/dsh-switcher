import { createSearchSource } from './host.js';
import { mountSessionPicker } from './picker.js';
import { installPickerShortcuts } from './shortcuts.js';

const SEARCH_MODAL_BLOCK_SELECTOR = '[aria-modal="true"], dialog[open], [data-shortcut-modal]:not([role="dialog"])';

function resolveSearchOverlayDocument(source = document) {
  if (!source || typeof source.dispatchEvent !== 'function' || typeof CustomEvent !== 'function') return source;
  const detail = { target: source };
  source.dispatchEvent(new CustomEvent('dsh:overlay-document', { detail }));
  return detail.target && detail.target.body ? detail.target : source;
}

function hasBlockingSearchModal() {
  if (document.querySelector(SEARCH_MODAL_BLOCK_SELECTOR)) return true;
  const portalDoc = resolveSearchOverlayDocument(document);
  return portalDoc !== document && !!portalDoc.querySelector?.(SEARCH_MODAL_BLOCK_SELECTOR);
}

function returnToEditor() {
  const owner = document.activeElement;
  const selection = typeof window.getSelection === 'function' ? window.getSelection() : null;
  const range = selection?.rangeCount && owner?.contains(selection.anchorNode)
    ? selection.getRangeAt(0).cloneRange() : undefined;
  const start = owner?.selectionStart, end = owner?.selectionEnd, direction = owner?.selectionDirection;
  return (wasPortal = false) => {
    if (!owner?.isConnected) return;
    if (wasPortal) {
      const ownerWin = owner.ownerDocument?.defaultView || window;
      if (typeof ownerWin.focus === 'function') ownerWin.focus();
    }
    owner.focus({ preventScroll: true });
    if (start != null) owner.setSelectionRange(start, end, direction);
    else if (range?.startContainer?.isConnected && selection) {
      selection.removeAllRanges();
      selection.addRange(range);
    }
  };
}

export function installHistorySearch(ctx, css) {
  let storage, preferences;
  try { preferences = window.localStorage; } catch { /* Order remains local to this opening. */ }
  try { storage = window.sessionStorage; } catch { /* Optional in private browsing. */ }
  const source = createSearchSource(ctx, storage);
  const lifetime = new AbortController();
  const capture = { capture: true, signal: lifetime.signal };
  // Keep stylesheet mounted in document.head so overlay portals mirror it ahead of first paint.
  let style = null;
  if (document.head) {
    style = document.createElement('style');
    style.dataset.dshHistory = 'true';
    style.textContent = css;
    document.head.append(style);
  }
  let current, composing = false, blurTimer = 0;

  function close(commit = false, restore = true) {
    if (!current) return;
    const { picker, root, doc, release, releasePortal, returnFocus } = current;
    current = undefined;
    clearTimeout(blurTimer); blurTimer = 0;
    const wasPortal = doc !== document;
    const id = picker?.selected;
    picker?.destroy();
    release?.();
    releasePortal?.();
    root.remove();
    if (restore) returnFocus(wasPortal);
    if (commit && id) source.open(id);
  }

  function openPicker() {
    if (current) {
      if (current.doc !== document && typeof current.doc.defaultView?.focus === 'function') {
        current.doc.defaultView.focus();
      }
      current.picker.focus();
      return true;
    }
    if (composing || hasBlockingSearchModal()) return false;
    const targetDoc = resolveSearchOverlayDocument(document);
    const root = targetDoc.createElement('div'), panel = targetDoc.createElement('div');
    try {
      const data = source.load();
      current = { root, doc: targetDoc, returnFocus: returnToEditor() };
      root.className = 'dsh-history';
      root.lang = data.locale;
      root.dataset.theme = source.theme();
      root.dataset.pointer = 'keyboard';
      root.setAttribute('role', 'dialog');
      root.setAttribute('aria-modal', 'true');
      root.setAttribute('aria-label', data.locale === 'zh' ? '搜索会话' : 'Search sessions');
      panel.className = 'dsh-picker-panel';
      root.append(panel);
      targetDoc.body.append(root);
      root.addEventListener('pointerdown', event => {
        if (event.target === root) { event.preventDefault(); close(); }
      });
      root.addEventListener('pointermove', event => {
        if (event.movementX || event.movementY) root.dataset.pointer = 'mouse';
      });
      if (targetDoc !== document && targetDoc.defaultView && targetDoc.defaultView !== window) {
        const portalWin = targetDoc.defaultView;
        const onPortalKeyDown = event => current?.picker?.key(event);
        const onPortalFocus = () => { clearTimeout(blurTimer); blurTimer = 0; };
        const onPortalBlur = () => { composing = false; close(false, false); };
        portalWin.addEventListener('keydown', onPortalKeyDown, true);
        portalWin.addEventListener('focus', onPortalFocus);
        portalWin.addEventListener('blur', onPortalBlur);
        current.releasePortal = () => {
          portalWin.removeEventListener('keydown', onPortalKeyDown, true);
          portalWin.removeEventListener('focus', onPortalFocus);
          portalWin.removeEventListener('blur', onPortalBlur);
        };
      }
      const picker = mountSessionPicker({ panel, data, host: source, close, preferences });
      current.picker = picker;
      picker.start();
      let frame;
      const stop = source.subscribe(() => {
        if (frame) return;
        frame = requestAnimationFrame(() => {
          frame = undefined;
          if (current?.picker !== picker) return;
          root.dataset.theme = source.theme();
          const next = source.load();
          root.lang = next.locale;
          root.setAttribute('aria-label', next.locale === 'zh' ? '搜索会话' : 'Search sessions');
          if (!picker.refresh(next)) close();
        });
      });
      current.release = () => { if (frame) cancelAnimationFrame(frame); stop(); };
      return true;
    } catch (error) {
      close();
      console.warn('[Session Search] Unable to open', error);
      return false;
    }
  }

  window.addEventListener('keydown', event => current?.picker?.key(event), capture);
  window.addEventListener('blur', () => {
    composing = false;
    if (!current) return;
    if (current.doc !== document) {
      clearTimeout(blurTimer);
      blurTimer = setTimeout(() => {
        blurTimer = 0;
        if (!current || current.doc === document) return;
        const portalFocused = typeof current.doc.hasFocus === 'function' && current.doc.hasFocus();
        const mainFocused = typeof document.hasFocus === 'function' && document.hasFocus();
        if (!portalFocused && !mainFocused) close(false, false);
      }, 80);
      return;
    }
    close(false, false);
  }, { signal: lifetime.signal });
  document.addEventListener('dsh:overlay-dismiss', () => {
    if (current && current.doc !== document) close(false, false);
  }, { signal: lifetime.signal });
  document.addEventListener('visibilitychange', () => { if (document.hidden) close(false, false); }, capture);
  document.addEventListener('compositionstart', event => {
    if (!current?.root.contains(event.target)) composing = true;
  }, capture);
  document.addEventListener('compositionend', () => { composing = false; }, capture);
  const stop = installPickerShortcuts(window, {
    get composing() { return composing; },
    get searching() { return !!current; },
    openPicker,
  }, ctx.get?.('shortcuts'));
  return () => {
    stop();
    lifetime.abort();
    close(false, false);
    style?.remove();
    style = null;
    source.destroy();
  };
}
