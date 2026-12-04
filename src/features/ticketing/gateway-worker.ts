import type { DbPool } from '../../db/pool.js';
import type { DbQueryable } from '../events/service.js';

export const GATEWAY_WORKER_INTERVAL_MS = 250;

export async function processDueGatewayTickets(db: DbQueryable): Promise<number> {
  const result = await db.query(`
    UPDATE tickets t
    SET status = t.gateway_target_status, updated_at = NOW()
    FROM events e
    WHERE t.event_id = e.id
      AND t.status = 'pending'
      AND e.status != 'cancelled'
      AND t.gateway_due_at <= NOW()
  `);

  return result.rowCount ?? 0;
}

export interface GatewayWorkerHandle {
  stop: () => Promise<void>;
}

export function startGatewayWorker(
  pool: DbPool,
  intervalMs = GATEWAY_WORKER_INTERVAL_MS,
): GatewayWorkerHandle {
  let stopped = false;
  let inFlight: Promise<void> | null = null;

  const tick = () => {
    if (stopped || inFlight) {
      return;
    }

    inFlight = processDueGatewayTickets(pool)
      .then(() => undefined)
      .catch(() => undefined)
      .finally(() => {
        inFlight = null;
      });
  };

  const timer = setInterval(tick, intervalMs);
  timer.unref();

  return {
    stop: async () => {
      stopped = true;
      clearInterval(timer);
      if (inFlight) {
        await inFlight;
      }
    },
  };
}
