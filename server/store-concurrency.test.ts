import { test } from "node:test";
import assert from "node:assert/strict";
import type { Pool, PoolClient } from "pg";
import { caseTransaction, writeSql, type Store } from "./store";
function database() {
  const records = new Map([
    ["case-a", { owner: "a", notes: {} as Record<string, string> }],
    ["case-b", { owner: "b", notes: {} as Record<string, string> }],
  ]);
  const locks = new Map<string, Promise<void>>();
  const statements: string[] = [];
  return {
    records,
    statements,
    db: {
      connect: async () => {
        let unlock: (() => void) | undefined;
        return {
          query: async (sql: string, args: any[] = []) => {
            statements.push(sql);
            if (sql.startsWith("SELECT id FROM app_cases")) {
              const current = locks.get(args[0]) || Promise.resolve();
              locks.set(
                args[0],
                new Promise<void>((resolve) => {
                  unlock = resolve;
                }),
              );
              await current;
              return {
                rows:
                  records.get(args[0])?.owner === args[1]
                    ? [{ id: args[0] }]
                    : [],
              };
            }
            if (sql === "COMMIT" || sql === "ROLLBACK") unlock?.();
            return { rows: [] };
          },
          release() {
            unlock?.();
          },
        };
      },
    } as unknown as Pick<Pool, "connect">,
  };
}
test("concurrent updates serialize per case and preserve independent progress without a workspace/global lock", async () => {
  const { db, records, statements } = database();
  const update = (key: string, value: string) =>
    caseTransaction(
      "case-a",
      "a",
      async () => {
        const notes = { ...records.get("case-a")!.notes };
        await new Promise<void>((r) => setImmediate(r));
        notes[key] = value;
        records.get("case-a")!.notes = notes;
      },
      db,
    );
  await Promise.all([update("first", "one"), update("second", "two")]);
  assert.deepEqual(records.get("case-a")!.notes, {
    first: "one",
    second: "two",
  });
  assert.deepEqual(records.get("case-b")!.notes, {});
  assert.ok(statements.some((sql) => sql.includes("FOR UPDATE")));
  assert.ok(statements.every((sql) => !sql.includes("advisory")));
  await assert.rejects(
    caseTransaction(
      "case-a",
      "b",
      async () => assert.fail("foreign mutation"),
      db,
    ),
    /Case not found/,
  );
});
test("a case payload edit does not rewrite unrelated documents or extracted facts", async () => {
  const original: Store = {
    cases: [
      {
        id: "case-a",
        ownerId: "a",
        make: "Synthetic",
        model: "Synthetic",
        year: 2019,
        variant: "Petrol",
        name: "Synthetic",
      },
    ],
    documents: [
      {
        id: "doc-a",
        caseId: "case-a",
        file: "synthetic.pdf",
        name: "synthetic.pdf",
        kind: "service",
        status: "ready",
        facts: [],
      },
    ],
  };
  const updated = structuredClone(original);
  updated.cases[0].variant = "Diesel";
  const commands: string[] = [];
  await writeSql(
    {
      query: async (sql: string) => {
        commands.push(sql);
        return { rows: [{ id: "case-a" }] };
      },
    } as unknown as PoolClient,
    updated,
    original,
  );
  assert.equal(commands.length, 1);
  assert.match(commands[0], /INSERT INTO app_cases/);
  assert.doesNotMatch(
    commands.join(" "),
    /app_documents|extracted_facts|document_pages/,
  );
});
