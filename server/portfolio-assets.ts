import { lstat, readdir } from "node:fs/promises";
import path from "node:path";

// Keep the static origin limited to Vite's entry page and exact output families
// used by this build. Vite can also copy arbitrary files from client/public.
const expectedAssets = [
  /^index-[\w-]+\.css$/,
  /^index-[\w-]+\.js$/,
  /^PdfPagePreview-[\w-]+\.js$/,
  /^pdf\.worker\.min-[\w-]+\.mjs$/,
];
export async function portfolioAssets(root = "dist") {
  if (!(await lstat(root)).isDirectory()) throw Error("Static build directory");
  const entries = await readdir(root, { withFileTypes: true });
  if (
    entries.length !== 2 ||
    !entries.some((entry) => entry.name === "index.html" && entry.isFile()) ||
    !entries.some((entry) => entry.name === "assets" && entry.isDirectory())
  )
    throw Error("Unexpected static build entry");
  const assets = await readdir(path.join(root, "assets"), {
    withFileTypes: true,
  });
  if (
    assets.length !== expectedAssets.length ||
    assets.some((asset) => !asset.isFile()) ||
    expectedAssets.some(
      (pattern) =>
        assets.filter((asset) => pattern.test(asset.name)).length !== 1,
    )
  )
    throw Error("Unexpected static build asset");
  return [
    "index.html",
    ...assets.map((asset) => "assets/" + asset.name).sort(),
  ];
}
