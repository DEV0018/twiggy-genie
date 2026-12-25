"use client";
import { useEffect, useRef } from "react";
export type OrderEvent = { order_id: string; status: string; at: string; restaurant: string };
/** Live order updates pushed by the server. The browser reconnects by itself, and each reconnect sends a fresh snapshot. */
export function useOrderEvents(onEvent: (e: OrderEvent) => void, onSnapshot?: () => void) {
  const a = useRef(onEvent); a.current = onEvent; const b = useRef(onSnapshot); b.current = onSnapshot;
  useEffect(() => { const es = new EventSource("/api/orders/stream"); es.addEventListener("order", (m) => a.current(JSON.parse((m as MessageEvent).data))); es.addEventListener("snapshot", () => b.current?.()); return () => es.close(); }, []);
}
export const STAGES: [string, string][] = [["PLACED", "Order placed"], ["ACCEPTED", "Restaurant accepted"], ["PREPARING", "Being cooked"], ["OUT_FOR_DELIVERY", "Out for delivery"], ["DELIVERED", "Delivered"]];
export const stageLabel = (s: string) => STAGES.find(([k]) => k === s)?.[1] ?? "Cancelled";
