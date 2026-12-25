import { Router } from "express";
import cors from "cors";
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";
import { bearer } from "../auth/middleware.js";
import { verifyToken } from "../auth/tokens.js";
import { config } from "../config.js";
import { limiter } from "../lib/limits.js";
import { createMcpServer } from "./server.js";

export const mcpRouter = Router();
// Browser-based clients such as MCP Inspector need CORS. Safe to open: only the Authorization header is trusted here, never cookies.
mcpRouter.use(cors({ origin: "*", allowedHeaders: ["Content-Type", "Accept", "Authorization", "Mcp-Session-Id", "Mcp-Protocol-Version", "Last-Event-ID"], exposedHeaders: ["Mcp-Session-Id", "WWW-Authenticate"], methods: ["GET", "POST", "DELETE", "OPTIONS"] }));

/** Streamable HTTP in stateless mode: each request is authenticated and served on its own, so restarts and scaling never break a client. */
mcpRouter.post("/", limiter(600), async (req, res) => {
  const token = bearer(req);
  const ctx = token ? await verifyToken(token, ["mcp", "eval", "oauth"]) : null;
  if (!ctx) {
    res.status(401).set("WWW-Authenticate", `Bearer realm="twiggy-genie"${token ? ', error="invalid_token"' : ""}, resource_metadata="${config.publicUrl}/.well-known/oauth-protected-resource/mcp"`)
      .json({ jsonrpc: "2.0", id: null, error: { code: -32001, message: "Send a valid Twiggy Genie token as 'Authorization: Bearer <token>'." } });
    return;
  }
  const server = createMcpServer(ctx.user);
  const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined, enableJsonResponse: true });
  res.on("close", () => { void transport.close(); void server.close(); });
  await server.connect(transport);
  await transport.handleRequest(req, res, req.body);
});
mcpRouter.all("/", (_req, res) => {
  res.status(405).set("Allow", "POST").json({ jsonrpc: "2.0", id: null, error: { code: -32000, message: "This is a stateless Streamable HTTP MCP endpoint. Use POST." } });
});
