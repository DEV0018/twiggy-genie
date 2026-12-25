import type { NextConfig } from "next";

const api = process.env.API_ORIGIN ?? "http://localhost:4000";
const config: NextConfig =
  process.env.NODE_ENV === "production"
    ? // Plain static files, served by the API server so the site, API and MCP share one domain.
      { output: "export", images: { unoptimized: true } }
    : {
        agentRules: false, // do not write an AGENTS.md into the project
        compress: false, // compression would hold back streamed replies
        rewrites: async () => [{ source: "/api/:path*", destination: `${api}/api/:path*` }, { source: "/mcp", destination: `${api}/mcp` }],
      };
export default config;
