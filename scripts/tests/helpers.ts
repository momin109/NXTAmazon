/**
 * Shared helpers for the Phase 1 test scripts.
 *
 * The tests NEVER use your application's MONGODB_URI. They use TEST_MONGODB_URI (a MongoDB *server*,
 * default mongodb://127.0.0.1:27017) and each suite works in its own database whose name ends in "_test".
 * Those databases are dropped at the start and end of a run, and every drop is refused unless the name
 * ends in "_test", so a test can never wipe a real database by mistake.
 */
export const DEFAULT_TEST_SERVER = "mongodb://127.0.0.1:27017";

/** Builds the connection string for one test database on the TEST_MONGODB_URI server. */
export function testMongoUri(dbName: string): string {
  if (!dbName.endsWith("_test")) throw new Error(`test database names must end in "_test" (got "${dbName}")`);
  const raw = process.env.TEST_MONGODB_URI || DEFAULT_TEST_SERVER;
  try {
    const u = new URL(raw); // keeps credentials and ?options, replaces only the database name
    u.pathname = `/${dbName}`;
    return u.toString();
  } catch {
    return `${raw.replace(/\/[^/?]*(\?.*)?$/, "")}/${dbName}${raw.includes("?") ? raw.slice(raw.indexOf("?")) : ""}`;
  }
}

/** Throws unless the connection's database name ends in "_test". Call before any dropDatabase(). */
export function assertTestDatabase(dbName: string | undefined): asserts dbName is string {
  if (!dbName || !dbName.endsWith("_test")) {
    throw new Error(`Refusing to drop database "${dbName}": test databases must end in "_test"`);
  }
}

/** Friendly pointer when MongoDB is simply not running / not reachable. */
export function printHint(error: unknown) {
  const name = (error as { name?: string })?.name ?? "";
  const msg = String((error as { message?: string })?.message ?? "");
  if (/ServerSelection/.test(name) || /ECONNREFUSED|ENOTFOUND|timed out/i.test(msg)) {
    console.error(
      `\nCould not reach MongoDB at ${process.env.TEST_MONGODB_URI || DEFAULT_TEST_SERVER}.\n` +
        "Start a MongoDB server first (README section 3: local install, Docker or Atlas),\n" +
        "or point TEST_MONGODB_URI at one, e.g.  TEST_MONGODB_URI=mongodb://127.0.0.1:27017\n"
    );
  }
}
