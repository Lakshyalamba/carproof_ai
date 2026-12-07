import { publicDemo } from "./portfolio";
import { demo, read } from "./store";
if (!publicDemo && demo && !(await read()).cases.length)
  await import("../scripts/seed");
import { app } from "./app";
const port = Number(process.env.PORT || 3001);
app.listen(port, process.env.HOST || "127.0.0.1", () =>
  console.log(`CarProof API http://127.0.0.1:${port}`),
);
