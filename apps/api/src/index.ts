import { createApp } from "./app.js";
import { startSimulator } from "./commerce/orders.js";
import { config, liveAiEnabled } from "./config.js";
import { closeDb, dbEngine, migrateDb } from "./db/client.js";
import { catalogueIsEmpty, importDataset } from "./db/import.js";

await migrateDb();
if (await catalogueIsEmpty()) {
  const r = await importDataset();
  console.log(`[db] dataset imported: ${r.restaurants} restaurants, ${r.dishes} dishes, ${r.rejected.length} rejected`);
}
const stop = startSimulator();
const server = createApp().listen(config.port, () => {
  console.log(`[api] listening on port ${config.port} (${dbEngine}). MCP endpoint: ${config.publicUrl}/mcp`);
  console.log(liveAiEnabled() ? `[genie] live AI: ${config.ai.provider} ${config.ai.model}` : "[genie] no AI_API_KEY set: running the built-in rules mode, which is not a live AI");
});
for (const sig of ["SIGINT", "SIGTERM"] as const) process.on(sig, () => { stop(); server.close(() => void closeDb().finally(() => process.exit(0))); setTimeout(() => process.exit(0), 5000).unref(); });
