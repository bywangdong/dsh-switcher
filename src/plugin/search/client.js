window.__ModuleLoader__.load({
  id: 'dsh-session-search',
  factory() {
    /* BUILD_DISCOVERY */
    /* BUILD_HOST */
    /* BUILD_MODEL */
    /* BUILD_ICONS */
    /* BUILD_PICKER */
    /* BUILD_SHORTCUTS */
    /* BUILD_CONTROLLER */
    /* BUILD_CSS */

    function start(scope) {
      scope.effect(() => installHistorySearch(scope, SEARCH_CSS), 'dsh-session-search: history');
    }
    return {
      inject: ['sidebarRight', 'sessions', 'uiWorkspace', 'uiSession', 'workspaces', 'theme'],
      apply(ctx) {
        // Earlier hosts exposed status inline. DSH 0.3 requires a scope
        // explicitly injected with the nested session status service.
        let inline;
        try { inline = ctx.uiSession?.sessionStatus; } catch { /* Separate Cordis service. */ }
        if (!inline && typeof ctx.inject === 'function') ctx.inject(['uiSession.sessionStatus'], start);
        else start(ctx);
      },
    };
  },
});
