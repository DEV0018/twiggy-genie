import { EventEmitter } from "node:events";
import type { OrderStatus } from "../db/schema.js";

export type OrderEvent = { order_id: string; status: OrderStatus; at: string; restaurant: string };
/** In-process bus, enough for a single server instance. Clients also re-read state on reconnect, so a missed event is not lost. */
const bus = new EventEmitter();
bus.setMaxListeners(0);
export const emitOrder = (userId: string, e: OrderEvent) => bus.emit(`order:${userId}`, e);
export function onOrder(userId: string, fn: (e: OrderEvent) => void) {
  bus.on(`order:${userId}`, fn);
  return () => void bus.off(`order:${userId}`, fn);
}
