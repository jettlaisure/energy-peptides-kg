/* Pre-launch lock (Jett, 2026-12-07): every page shows the countdown at / until the store opens.
   Opens on its own at LAUNCH_AT (midnight US Eastern, 20 December 2026). Override without a code change with the
   worker vars LAUNCH_AT (ISO time) or SITE_LOCK=off (opens now) / SITE_LOCK=on (holds past LAUNCH_AT).
   The gate itself is src/worker.ts; the page is src/pages/coming-soon.astro; signups go to D1 `launch_signups`. */
export const LAUNCH_AT = '2026-12-20T05:00:00Z';            // 00:00 EST, Sunday 20 December 2026
export const LAUNCH_LABEL = 'Sunday 20 December 2026';
