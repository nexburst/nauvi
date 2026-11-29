/**
 * How many "out of reach" empty states are on screen (OutOfReach.svelte).
 * While one shows, it says what failed and offers Retry now, so the banner
 * steps aside (#526, #618).
 */
export const outOfReach = $state({ shown: 0 });
