import { createSearchSource } from './host.js';
import { mountSessionPicker } from './picker.js';
import { installPickerShortcuts } from './shortcuts.js';

function returnToEditor() {
  const owner = document.activeElement;
  const selection = window.getSelection();
  const range = selection?.rangeCount && owner?.contains(selection.anchorNode)
    ? selection.getRangeAt(0).cloneRange() : undefined;
  const start = owner?.selectionStart, end = owner?.selectionEnd, direction = owner?.selectionDirection;
  return () => {
    if (!owner?.isConnected) return;
    owner.focus({ preventScroll: true });
    if (start != null) owner.setSelectionRange(start, end, direction);
    else if (range?.startContainer?.isConnected) {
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
  let current, composing = false;

  function close(commit = false, restore = true) {
    if (!current) return;
    const { picker, root, style, release, returnFocus } = current;
    current = undefined;
    const id = picker?.selected;
    picker?.destroy();
    release?.();
    root.remove();
    style.remove();
    if (restore) returnFocus();
    if (commit && id) source.open(id);
  }

  function openPicker() {
    if (current) { current.picker.focus(); return true; }
    if (composing || document.querySelector('[aria-modal="true"], dialog[open], [data-shortcut-modal]:not([role="dialog"])')) return false;
    const root = document.createElement('div'), panel = document.createElement('div');
    const style = document.createElement('style');
    try {
      const data = source.load();
      current = { root, style, returnFocus: returnToEditor() };
      root.className = 'dsh-history';
      root.lang = data.locale;
      root.dataset.theme = source.theme();
      root.dataset.pointer = 'keyboard';
      root.setAttribute('role', 'dialog');
      root.setAttribute('aria-modal', 'true');
      root.setAttribute('aria-label', data.locale === 'zh' ? '搜索会话' : 'Search sessions');
      panel.className = 'dsh-picker-panel';
      style.dataset.dshHistory = 'true';
      style.textContent = css;
      document.head.append(style);
      root.append(panel);
      document.body.append(root);
      root.addEventListener('pointerdown', event => {
        if (event.target === root) { event.preventDefault(); close(); }
      });
      root.addEventListener('pointermove', event => {
        if (event.movementX || event.movementY) root.dataset.pointer = 'mouse';
      });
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
  window.addEventListener('blur', () => { composing = false; close(false, false); }, { signal: lifetime.signal });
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
    source.destroy();
  };
}
