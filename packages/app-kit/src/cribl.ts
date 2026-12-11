/**
 * Globals the Cribl Apps platform sets on `window` when this app runs inside
 * Cribl, per the Cribl App Platform Developer Guide. Both are read-only and
 * always present inside the platform — never defined, assigned, or
 * polyfilled here.
 *
 * There is no `CRIBL_AUTH_TOKEN` global on this platform. The app never sees
 * or handles an auth token: the platform intercepts every `fetch()` call
 * (to `CRIBL_API_URL`, or to any external domain declared in
 * `config/proxies.yml`) and injects authentication transparently. Call
 * `fetch()` as normal; do not attach an Authorization header yourself.
 */
declare global {
  interface Window {
    CRIBL_API_URL?: string
    CRIBL_BASE_PATH?: string
    getCriblUser?: () => Promise<CriblUser>
  }
}

export interface CriblUser {
  id: string
  username: string
  email?: string
  firstName?: string
  lastName?: string
  initials?: string
}

export function getCriblApiUrl(): string {
  return window.CRIBL_API_URL ?? import.meta.env.VITE_CRIBL_API_URL ?? ''
}

/** Base path this app is mounted at — pass as a router's `basename`. */
export function getCriblBasePath(): string {
  return window.CRIBL_BASE_PATH ?? '/'
}

/** True when running inside the platform rather than `npm run dev`. */
export function inPlatform(): boolean {
  return Boolean(window.CRIBL_API_URL)
}

/** Identity of the signed-in user, when running inside the platform. */
export function getCriblUser(): Promise<CriblUser | null> {
  return window.getCriblUser ? window.getCriblUser() : Promise.resolve(null)
}

/**
 * This app's key-value store, scoped automatically by the platform's fetch
 * proxy — no app id needed here. Not currently used by any view, but kept as
 * the canonical helper per the Developer Guide: browser storage
 * (localStorage/sessionStorage/IndexedDB/cookies) must not be used for app
 * data, since this app runs in a sandboxed iframe where it can be partitioned
 * or cleared.
 */
export function kvUrl(keyPath: string): string {
  return `${getCriblApiUrl()}/kvstore/${keyPath}`
}
