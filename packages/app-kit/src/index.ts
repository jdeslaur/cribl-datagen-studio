/**
 * Cribl Apps platform glue, shared by every app in this workspace.
 *
 * Separate from `@cribl-datagen/engine` on purpose. The engine is
 * platform-agnostic — it never touches a `window` global, a Capra component,
 * or a Cribl API — and that is what lets it be unit-tested in isolation and
 * reused anywhere. This package is the opposite: it exists precisely to talk
 * to the platform. Keeping the two apart means the boundary is visible rather
 * than a convention someone has to remember.
 *
 * It is a package rather than files copied into each app because these are
 * byte-identical across apps and silently diverging would be the expensive
 * kind of bug: an app that reads a global the platform renamed, or stops
 * following the host theme, looks fine locally and is broken once installed.
 */
export * from './cribl'
export * from './hostTheme'
export * from './corpus'
