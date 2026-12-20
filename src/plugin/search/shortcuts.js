// Navigation plugins can ask to open the picker without depending on each
// other's load order. Consumption is synchronous so an absent plugin falls back.
export const PICKER_REQUEST = 'dsh-switcher:search';

export function isSearchKey(input, shortcuts) {
  if (input.repeat || input.secondCode) return false;
  if (input.revision !== undefined) {
    const revision = shortcuts?.config?.getSnapshot()?.revision;
    if (revision !== undefined && input.revision !== revision) return false;
  }
  if (input.kind === 'menu') return input.commandId === 'session.search';
  const command = shortcuts?.catalog?.getSnapshot()?.find(item => item.id === 'session.search');
  if (command) {
    if (!command.binding || command.issue || command.conflicts?.length) return false;
    const { code, modifiers, secondCode } = command.binding;
    return !secondCode && code === input.code && Array.isArray(modifiers) && ['control', 'alt', 'shift', 'meta']
      .every(name => !!input[name] === modifiers.includes(name));
  }
  return input.code === 'KeyK' && input.meta && !input.control && !input.alt && !input.shift;
}

export function installPickerShortcuts(win, controller, shortcuts) {
  const open = () => !controller.composing && controller.openPicker();
  const requested = event => { if (!event.defaultPrevented && open()) event.preventDefault(); };
  const down = event => {
    if (event.defaultPrevented || event.isComposing || event.keyCode === 229 || event.repeat ||
        !(event.metaKey || event.ctrlKey || event.altKey)) return;
    if (isSearchKey({ code: event.code, meta: event.metaKey, control: event.ctrlKey,
      shift: event.shiftKey, alt: event.altKey }, shortcuts) && open()) {
      event.preventDefault(); event.stopImmediatePropagation();
    }
  };
  // Desktop shortcuts can bypass keydown entirely. Observe the accepted host
  // command and share the same overlay, without rewriting the user's bindings.
  let nativeUntil = 0, stopNative;
  const native = input => {
    if (!isSearchKey(input, shortcuts) || !open()) return;
    nativeUntil = Date.now() + 800;
  };
  const focus = event => {
    // The host sidebar can focus its own input on the next render, or later
    // after expanding the narrow rail. Only follow a matching native command.
    if (nativeUntil <= Date.now() || !controller.searching) return;
    if (event.target?.matches?.('input[class*="_searchInput"][maxlength="500"]')) {
      controller.openPicker();
    }
  };
  try { stopNative = win.dshDesktop?.keyboard?.subscribe?.(native); }
  catch { /* DOM forwarding remains available on older hosts. */ }
  win.addEventListener(PICKER_REQUEST, requested);
  win.addEventListener('keydown', down, true);
  win.addEventListener('focusin', focus, true);
  return () => {
    stopNative?.();
    win.removeEventListener(PICKER_REQUEST, requested);
    win.removeEventListener('keydown', down, true);
    win.removeEventListener('focusin', focus, true);
  };
}
