import "dotenv/config";
import { requireDatabase, closeDatabase } from "../server/database";
const args = process.argv.slice(2);
const value = (key: string) => args[args.indexOf(key) + 1];
const ids = args.flatMap((v, i) => (v === "--case-id" ? [args[i + 1]] : []));
try {
  if (
    !args.includes("--user-id") ||
    !args.includes("--email") ||
    !args.includes("--from-owner") ||
    !ids.length ||
    ids.some((id) => !id || id.startsWith("--"))
  )
    throw Error(
      "Use --user-id ID --email EMAIL --from-owner LEGACY_OWNER --case-id ID [--case-id ID] [--apply]",
    );
  const client = await requireDatabase().connect();
  try {
    await client.query("BEGIN");
    const user = await client.query(
      'SELECT id,email,"emailVerified" FROM neon_auth."user" WHERE id=$1',
      [value("--user-id")],
    );
    if (
      !user.rows[0]?.emailVerified ||
      user.rows[0].email.toLowerCase() !== value("--email").toLowerCase()
    )
      throw Error(
        "Target must be an existing Neon Auth account with verified matching email.",
      );
    if (value("--from-owner").startsWith("user:"))
      throw Error(
        "This command only claims legacy owners, not another user workspace.",
      );
    const found = await client.query(
      "SELECT id FROM app_cases WHERE id=ANY($1::text[]) AND owner_id=$2 AND deleted_at IS NULL ORDER BY id FOR UPDATE",
      [ids, value("--from-owner")],
    );
    if (found.rows.length !== new Set(ids).size)
      throw Error(
        "Every listed case must exist and belong to the explicit legacy owner. No changes applied.",
      );
    if (args.includes("--apply")) {
      await client.query(
        "UPDATE app_cases SET owner_id=$2,payload=jsonb_set(payload,'{ownerId}',to_jsonb($2::text),true) WHERE id=ANY($1::text[]) AND owner_id=$3",
        [ids, `user:${user.rows[0].id}`, value("--from-owner")],
      );
      await client.query(
        "UPDATE extraction_jobs SET owner_id=$2 WHERE case_id=ANY($1::text[])",
        [ids, `user:${user.rows[0].id}`],
      );
      await client.query("COMMIT");
      console.log(
        `Reassigned ${found.rows.length} explicitly selected legacy cases; documents, notes and answers preserved.`,
      );
    } else {
      await client.query("ROLLBACK");
      console.log(
        `Dry run: ${found.rows.length} selected legacy cases eligible. Add --apply to reassign only these cases.`,
      );
    }
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  } finally {
    client.release();
  }
} catch (error) {
  console.error(
    (error as Error).message.startsWith("Use ") ||
      (error as Error).message.startsWith("Target ") ||
      (error as Error).message.startsWith("This command") ||
      (error as Error).message.startsWith("Every listed")
      ? (error as Error).message
      : "Legacy claim failed; no ownership changes were committed.",
  );
  process.exitCode = 1;
} finally {
  await closeDatabase();
}
