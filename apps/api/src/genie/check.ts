/** `npm run ai:check`: one real call to the configured provider, to prove the key, model name and tool calling work. */
import { config, liveAiEnabled } from "../config.js";
import { createProvider } from "./providers.js";

if (!liveAiEnabled()) {
  console.log("NOT VERIFIED: set AI_API_KEY (and AI_MODEL for OpenAI) in .env first.");
  process.exit(1);
}
console.log(`Calling ${config.ai.provider} model ${config.ai.model} ...`);
try {
  const r = await createProvider().step({
    system: "You order food. Always use the tool.", messages: [{ role: "user", text: "Find me a masala dosa." }], onText: () => {},
    tools: [{ name: "search_restaurants", description: "Find dishes", parameters: { type: "object", properties: { query: { type: "string" } }, required: ["query"] } }],
  });
  const call = r.calls[0];
  if (!call) throw new Error(`The model answered without calling the tool: "${r.text.slice(0, 120)}"`);
  console.log(`PASS: the model called ${call.name}(${JSON.stringify(call.args)}). Tokens: ${r.usage.input} in, ${r.usage.output} out.`);
} catch (e) {
  console.error(`FAIL: ${(e as Error).message}`);
  process.exit(1);
}
