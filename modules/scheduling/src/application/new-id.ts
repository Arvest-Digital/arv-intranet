import { AllocationId } from '../domain/allocation';

/**
 * A new allocation id, drawn in the application (schedule-effort-allocations T05, T08): a command
 * creates allocations (the new one, split parts) before anything is stored, so their ids can't come
 * from Postgres's `uuidv7()` default. Same format (RFC 9562 UUIDv7): 48 bits of Unix milliseconds,
 * then random bits, so new rows still append to the end of the primary-key index.
 */
export const newAllocationId = (): AllocationId => {
  const bytes = new Uint8Array(16);
  crypto.getRandomValues(bytes);
  let ms = Date.now();
  for (let i = 5; i >= 0; i--) {
    bytes[i] = ms % 256;
    ms = Math.floor(ms / 256);
  }
  bytes[6] = 0x70 | ((bytes[6] as number) & 0x0f); // version 7
  bytes[8] = 0x80 | ((bytes[8] as number) & 0x3f); // RFC 9562 variant
  const hex = Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
  return AllocationId.make(
    `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`,
  );
};
