/**
 * Persistence errors.
 *
 * Every persistence failure that is caused by bad input (corrupt JSON,
 * wrong version, invalid shape) is reported as a `PersistenceError` with a
 * human-readable message. Callers that must never crash (for example
 * `restoreSnapshot`) catch this class and turn it into a result value.
 */
export class PersistenceError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "PersistenceError";
  }
}
