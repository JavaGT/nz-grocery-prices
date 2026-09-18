/**
 * User agent for the eStar/Black Pepper platform family (liquorland,
 * baby-factory, whitcoulls, glassons, postie, number-one-shoes).
 *
 * The platform edge has returned 406 to every browser-claiming UA string
 * (Chrome 139/145/150, Firefox 143, Safari 18.4 — with or without full
 * client-hint headers) since the 2026-09-18 nightly; an empty UA is served
 * the real page including the window.category payload (verified by probe
 * 2026-09-19 on postie + liquorland). Keep this family off the shared
 * BROWSER_UA (#126); the other ~244 slugs are healthy on it, so it stays
 * untouched. Callers can still override via `userAgent`.
 */
export const ESTAR_USER_AGENT = "";
