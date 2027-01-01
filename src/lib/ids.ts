/**
 * App-generated 24-char, URL-safe, lexicographically sortable ids
 * (contracts/data.md). Layout: 8 chars base36 epoch-ms prefix + 16 chars
 * crypto-random suffix — sortable by creation time, collision-safe.
 */
import { randomBytes } from 'node:crypto';

const TOTAL_LEN = 24;
const TIME_LEN = 8;

function base36(n: number): string {
  return n.toString(36);
}

/** Generate a new 24-char id. */
export function newId(nowMs: number = Date.now()): string {
  const timePart = base36(nowMs).padStart(TIME_LEN, '0').slice(-TIME_LEN);
  const randLen = TOTAL_LEN - TIME_LEN;
  const randPart = randomBytes(12).toString('hex').slice(0, randLen);
  return `${timePart}${randPart}`;
}
