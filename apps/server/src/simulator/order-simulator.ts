import {
  NEXT_ORDER_STATUS,
  ORDER_STAGE_DURATIONS_MS,
  type EventBusPort,
  type Order,
  type OrderRepository,
  type OrderStatusEvent,
} from '@twiggy/domain';
import type { DatabaseHandle } from '../db/client.js';
import { logger } from '../logger.js';

export const ORDER_STATUS_CHANNEL = 'order_status_changed';

export class PostgresOrderEventBus implements EventBusPort {
  constructor(private readonly handle: DatabaseHandle) {}

  async publishOrderStatus(event: OrderStatusEvent): Promise<void> {
    await this.handle.notify(ORDER_STATUS_CHANNEL, JSON.stringify(event));
  }

  async subscribeOrderStatus(
    listener: (event: OrderStatusEvent) => void,
  ): Promise<() => Promise<void>> {
    return this.handle.subscribe(ORDER_STATUS_CHANNEL, (raw) => {
      try {
        const parsed = JSON.parse(raw) as OrderStatusEvent;
        listener(parsed);
      } catch {
        // Ignore malformed payloads
      }
    });
  }
}

export class DurableOrderSimulator {
  private timer: NodeJS.Timeout | null = null;
  private running = false;

  constructor(
    private readonly orders: OrderRepository,
    private readonly eventBus: EventBusPort,
    private readonly pollIntervalMs = 2_000,
  ) {}

  start(): void {
    if (this.timer) return;
    this.timer = setInterval(() => {
      void this.tick();
    }, this.pollIntervalMs);
    this.timer.unref();
  }

  stop(): void {
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = null;
    }
  }

  async tick(now = new Date()): Promise<number> {
    if (this.running) return 0;
    this.running = true;
    let advancedCount = 0;
    try {
      const due = await this.orders.listOrdersDueForTransition(now, 50);
      for (const order of due) {
        const advanced = await this.advanceSingleOrder(order, now);
        if (advanced) advancedCount += 1;
      }
    } catch (err) {
      logger.error({ err }, 'Order simulator tick error');
    } finally {
      this.running = false;
    }
    return advancedCount;
  }

  async advanceOrderManually(orderId: string, userId: string): Promise<Order | null> {
    const order = await this.orders.getOrderByIdForUser(orderId, userId);
    if (!order) return null;
    return this.advanceSingleOrder(order, new Date());
  }

  private async advanceSingleOrder(order: Order, now: Date): Promise<Order | null> {
    const nextStatus = NEXT_ORDER_STATUS[order.status];
    if (!nextStatus) return null;

    const nextDurationMs = ORDER_STAGE_DURATIONS_MS[nextStatus];
    const nextTransitionAt =
      nextDurationMs !== undefined ? new Date(now.getTime() + nextDurationMs) : null;

    const updated = await this.orders.advanceOrderStatusAtomic({
      orderId: order.id,
      expectedStatus: order.status,
      nextStatus,
      nextTransitionAt,
      now,
    });

    if (!updated) return null;

    await this.eventBus.publishOrderStatus({
      orderId: updated.id,
      userId: updated.userId,
      status: updated.status,
      updatedAt: now.toISOString(),
      etaMinutes:
        updated.status === 'DELIVERED'
          ? 0
          : updated.status === 'OUT_FOR_DELIVERY'
            ? Math.max(5, Math.round(updated.etaMinutes * 0.35))
            : updated.etaMinutes,
    });

    return updated;
  }
}
