import { publicDemo } from "./portfolio";
import "dotenv/config";
import pg from "pg";
const connection =
  !publicDemo && process.env.DEMO_MODE === "false" && process.env.DATABASE_URL
    ? new URL(process.env.DATABASE_URL)
    : null;
if (connection?.searchParams.get("sslmode") === "require")
  connection.searchParams.set("sslmode", "verify-full");
export const pool = connection
  ? new pg.Pool({
      connectionString: connection.toString(),
      max: 4,
      connectionTimeoutMillis: 8000,
      statement_timeout: 20000,
    })
  : null;
export async function closeDatabase() {
  await pool?.end();
}
export function requireDatabase() {
  if (!pool) throw Error("DATABASE_URL is required");
  return pool;
}
