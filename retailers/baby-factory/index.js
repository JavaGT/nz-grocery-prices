/**
 * Baby Factory — NZ retailer.
 *
 * Platform: eStar storefront with window.category JSON (?p=N paging).
 * Verified live 2026-09-06 (see README.md).
 */

import { EstarCategoryClient } from "../_lib/estar-category.js";
import { ESTAR_USER_AGENT } from "../_lib/estar-ua.js";

export const RETAILER = {
  slug: "baby-factory",
  name: "Baby Factory",
  origin: "https://www.babyfactory.co.nz",
  platform: "estar-json",
};

/** Category paths (nav-verified 2026-09-06). */
export const CATEGORIES = [
  "toys-gifts",
  "bath-changing",
  "nursery",
  "prams-travel",
  "car-seats",
  "feeding",
];

export function createClient(options = {}) {
  return new EstarCategoryClient({
    slug: RETAILER.slug,
    origin: RETAILER.origin,
    scopeName: "Baby Factory Online",
    categories: options.categories ?? CATEGORIES,
    // Server-side ?p=N paging verified live (?p=2 disjoint from p=1).
    pageParam: options.pageParam ?? "p",
    userAgent: ESTAR_USER_AGENT,
    ...options,
  });
}
