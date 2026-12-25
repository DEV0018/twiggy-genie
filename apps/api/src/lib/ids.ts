import { createHash, randomBytes, randomInt } from "node:crypto";
export const secretId = (prefix: string) => `${prefix}_${randomBytes(24).toString("base64url")}`;
export const sha256 = (value: string) => createHash("sha256").update(value).digest("hex");
const ALPHABET = "23456789ABCDEFGHJKMNPQRSTUVWXYZ";
export const shortCode = (n: number) => Array.from({ length: n }, () => ALPHABET[randomInt(ALPHABET.length)]).join("");
