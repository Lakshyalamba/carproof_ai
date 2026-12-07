import "dotenv/config";
export const publicDemo = process.env.PUBLIC_DEMO === "true";
if (publicDemo && process.env.DEMO_MODE === "false")
  throw Error(
    "PUBLIC_DEMO requires DEMO_MODE=true; private persistence is forbidden",
  );
export const readOnlyError = () =>
  Object.assign(
    Error("This public sample is read-only. No changes are saved."),
    { status: 403 },
  );
