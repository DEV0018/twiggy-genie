import { AppError } from "./errors.js";

export type Point = { lat: number; lng: number };

/** City-centre coordinates, used as the delivery point until the user pins a precise one. */
export const CITIES: Record<string, Point> = {
  Bengaluru: { lat: 12.9716, lng: 77.5946 },
  Mumbai: { lat: 19.076, lng: 72.8777 },
  Delhi: { lat: 28.6139, lng: 77.209 },
  Hyderabad: { lat: 17.385, lng: 78.4867 },
  Chennai: { lat: 13.0827, lng: 80.2707 },
  Pune: { lat: 18.5204, lng: 73.8567 },
};
const ALIASES: Record<string, string> = {
  bangalore: "Bengaluru", bengaluru: "Bengaluru", blr: "Bengaluru", bombay: "Mumbai", mumbai: "Mumbai", delhi: "Delhi", "new delhi": "Delhi",
  hyderabad: "Hyderabad", hyd: "Hyderabad", chennai: "Chennai", madras: "Chennai", pune: "Pune", poona: "Pune",
};
export function normalizeCity(input: string): string {
  const city = ALIASES[input.trim().toLowerCase()];
  if (!city) throw new AppError("UNKNOWN_CITY", `Twiggy does not deliver in "${input.slice(0, 40)}". Supported cities: ${Object.keys(CITIES).join(", ")}.`, 400);
  return city;
}

const rad = (d: number) => (d * Math.PI) / 180;
export function haversineKm(a: Point, b: Point): number {
  const h = Math.sin(rad(b.lat - a.lat) / 2) ** 2 + Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(rad(b.lng - a.lng) / 2) ** 2;
  return 2 * 6371 * Math.asin(Math.sqrt(h));
}

/** Documented assumptions: roads are 1.3x the straight line and a rider averages 25 km/h in city traffic. */
export const ROAD_FACTOR = 1.3;
export const RIDER_KMPH = 25;
/** The dataset spreads each city over roughly 15 km, so 40 km covers a city and never reaches the next one. */
export const MAX_DELIVERY_KM = 40;
export const travelMinutes = (km: number) => Math.ceil(((km * ROAD_FACTOR) / RIDER_KMPH) * 60);
