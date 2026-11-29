import { readFile, writeFile } from "node:fs/promises";

const cloudRunRegion = process.env.CLOUD_RUN_REGION?.trim() || process.env.GCP_REGION?.trim();
const required = ["CLOUD_RUN_SERVICE"];
const missing = required.filter((name) => !process.env[name]?.trim());
if (missing.length > 0) {
  console.error(`Missing required Firebase Hosting variables: ${missing.join(", ")}`);
  process.exit(2);
}
if (!cloudRunRegion) {
  console.error("Missing required Firebase Hosting variable: CLOUD_RUN_REGION or GCP_REGION");
  process.exit(2);
}

const template = await readFile("firebase.json.template", "utf8");
const rendered = template
  .replaceAll("${CLOUD_RUN_SERVICE}", process.env.CLOUD_RUN_SERVICE.trim())
  .replaceAll("${CLOUD_RUN_REGION}", cloudRunRegion);

JSON.parse(rendered);
await writeFile("firebase.json", rendered);
