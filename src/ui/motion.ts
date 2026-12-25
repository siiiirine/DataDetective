/** Safari and every browser on iOS. The names of others also contain "AppleWebKit", but add their own. */
const webkit = /AppleWebKit/.test(navigator.userAgent) && !/Chrom(e|ium)/.test(navigator.userAgent);

/**
 * Whether one page may fade into the next. Not in WebKit: it crashed the tab whenever a page grew
 * while the change was still running, which happens as soon as results arrive. Content still moves in there.
 */
export const pagesFade = () => 'startViewTransition' in document && !webkit && !matchMedia('(prefers-reduced-motion: reduce)').matches;
