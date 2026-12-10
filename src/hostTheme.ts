/**
 * Bridges the Cribl shell's light/dark theme into this app.
 *
 * The Cribl shell owns the theme — the user toggles it in the Cribl account
 * menu, and this app follows. Do NOT build a theme switcher here, and do not
 * persist a theme of this app's own. This app runs in a cross-origin
 * sandboxed iframe and cannot read the host's DOM, so the platform pushes the
 * theme via postMessage instead.
 */
export type HostTheme = 'light' | 'dark'

/** Applies the Cribl shell's theme to this document. Returns a teardown fn. */
export function installThemeBridge(onTheme?: (theme: HostTheme) => void): () => void {
  const onMessage = (event: MessageEvent) => {
    if (event.source !== window.parent) return // any frame can post to yours
    const data = event.data as { type?: string; theme?: HostTheme } | null
    if (data?.type !== 'CRIBL_APP_LAYOUT') return
    if (data.theme !== 'light' && data.theme !== 'dark') return
    // Scoped at <body>, not an inner wrapper: Capra portals overlays (drawers,
    // toasts) outside the component tree, so a class on a nested element would
    // leave them light. classList.toggle, never className= (that would wipe
    // any other class already on <body>).
    document.body.classList.toggle('dark', data.theme === 'dark')
    onTheme?.(data.theme)
  }

  window.addEventListener('message', onMessage)
  return () => window.removeEventListener('message', onMessage)
}
