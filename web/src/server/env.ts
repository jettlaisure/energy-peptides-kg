/* Cloudflare bindings and env vars. Secrets come from `wrangler secret put` (prod) or .dev.vars (local). */
import { env as cfEnv } from 'cloudflare:workers';

export interface Env {
  DB: D1Database;
  PAYMENT_MODE?: string;          // stub | tagada
  TAGADA_API_KEY?: string;
  TAGADA_STORE_ID?: string;
  TAGADA_WEBHOOK_SECRET?: string;
  TAGADA_BASE_URL?: string;
  TAGADA_ENV?: string;            // test | live
  TAGADA_PAYMENT_FLOW_ID?: string; // optional explicit flow (needed if the store has none attached)
  ORDERING?: string;              // 'open' forces ordering on while the processor is still in test mode
  LOCK_PASSWORD?: string;          // pre-launch lock password (src/worker.ts)
  ALERT_SLACK_WEBHOOK_URL?: string; // owner alerts (src/server/alerts.ts): Slack incoming webhook
  ALERT_NTFY_TOPIC?: string;      // … or ntfy.sh topic for phone push
  RESEND_API_KEY?: string;        // owner alerts by email via Resend …
  ALERT_EMAIL_TO?: string;        // … to this address (comma-separated for several)
  ALERT_EMAIL_FROM?: string;      // optional sender, default alerts@energypeptides.us (domain must be verified in Resend)
  MEMBER_EMAIL_FROM?: string;     // sender for membership codes, default codes@energypeptides.us (verified in Resend)
}
export function getEnv(): Env { return cfEnv as unknown as Env; }
