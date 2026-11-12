/**
 * Runtime values the Cribl platform injects onto `window` when the pack loads,
 * with an env-var fallback for local development.
 *
 * Nothing in this app currently calls the Cribl API — generation runs entirely
 * client-side — but these are the canonical getters for when it does (e.g. to
 * persist a generated sample set into the pack's KV store).
 */
declare global {
  interface Window {
    CRIBL_API_URL?: string
    CRIBL_AUTH_TOKEN?: string
  }
}

export const PACK_ID = 'datagen-studio'

export function getCriblApiUrl(): string {
  return window.CRIBL_API_URL ?? import.meta.env.VITE_CRIBL_API_URL ?? ''
}

export function getCriblAuthToken(): string {
  return window.CRIBL_AUTH_TOKEN ?? import.meta.env.VITE_CRIBL_AUTH_TOKEN ?? ''
}

/** True when running inside the platform rather than `npm run dev`. */
export function inPlatform(): boolean {
  return Boolean(window.CRIBL_API_URL)
}

/** Base URL for this pack's key-value store. */
export function kvUrl(keyPath: string): string {
  return `${getCriblApiUrl()}/p/${PACK_ID}/kvstore/${keyPath}`
}

export function criblHeaders(): HeadersInit {
  return {
    'Content-Type': 'application/json',
    Authorization: `Bearer ${getCriblAuthToken()}`,
  }
}
