import "dotenv/config";
import { AsyncLocalStorage } from "node:async_hooks";
export const demo = process.env.DEMO_MODE !== "false";
const context = new AsyncLocalStorage<string>();
export function inWorkspace<T>(owner: string, fn: () => T): T {
  if (!owner) throw Error("Workspace identity is required");
  return context.run(owner, fn);
}
export function workspaceOwner() {
  const owner = context.getStore();
  if (owner) return owner;
  if (demo) return "local";
  throw Object.assign(Error("Sign in to access this workspace"), {
    status: 401,
  });
}
