/**
 * Checksums for persistence integrity.
 *
 * FNV-1a (32-bit) over the UTF-16 code units of a string. It is small,
 * deterministic, dependency-free, and fast enough to run over a whole
 * snapshot or event ledger on every save/load. It is NOT a cryptographic
 * hash: it detects accidental corruption and tampering, not a determined
 * attacker.
 *
 * Returns an 8-character lowercase hex string.
 */
export function fnv1a32(input: string): string {
  let hash = 0x811c9dc5;
  for (let i = 0; i < input.length; i++) {
    hash ^= input.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return (hash >>> 0).toString(16).padStart(8, "0");
}
