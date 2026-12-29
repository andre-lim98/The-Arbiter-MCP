import { createMcpHandler } from "agents/mcp/server";
import { createServer } from "./server";

// ステートレス MCP ハンドラー
const mcpHandler = createMcpHandler(() => createServer(), {
	route: "/mcp",
	allowedOriginHostnames: "*",
	corsOptions: {
		methods: "POST, OPTIONS",
		headers: "Content-Type, Accept, MCP-Protocol-Version, MCP-Method, MCP-Name",
	},
});

export default {
	async fetch(request: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
		const url = new URL(request.url);

		// Well-known MCP manifest
		if (url.pathname === "/.well-known/mcp.json") {
			if (request.method !== "GET" && request.method !== "HEAD") {
				return new Response(null, {
					status: 405,
					headers: { Allow: "GET, HEAD" },
				});
			}

			const origin = url.origin;
			const manifest = {
				name: "Flesh and Blood Card Search API",
				version: "2.0.0",
				description:
					"A Model Context Protocol server that provides card search, print variation listings, product catalogs, and detailed information for the Flesh and Blood Trading Card Game database.",
				endpoints: {
					rpc: { url: `${origin}/mcp` },
				},
			};

			return new Response(
				request.method === "HEAD" ? null : JSON.stringify(manifest, null, 2),
				{
					status: 200,
					headers: {
						"content-type": "application/json; charset=utf-8",
						"cache-control": "public, max-age=300",
					},
				},
			);
		}

		// MCP Streamable HTTP endpoint
		if (url.pathname === "/mcp") {
			const limiter = (
				env as Env & {
					MCP_RATE_LIMIT?: {
						limit(options: { key: string }): Promise<{ success: boolean }>;
					};
				}
			).MCP_RATE_LIMIT;
			if (request.method === "POST" && limiter) {
				const { success } = await limiter.limit({ key: "mcp" });
				if (!success) {
					return new Response("Too many requests", {
						status: 429,
						headers: { "Retry-After": "60", "Cache-Control": "no-store" },
					});
				}
			}
			if (request.method === "POST" && request.body) {
				const maxBytes = 65536;
				const reader = request.body.getReader();
				const chunks: Uint8Array[] = [];
				let total = 0;
				try {
					while (true) {
						const { done, value } = await reader.read();
						if (done) {
							break;
						}
						total += value.byteLength;
						if (total > maxBytes) {
							void reader.cancel().catch(() => {});
							return new Response("Payload too large", { status: 413 });
						}
						chunks.push(value);
					}
				} finally {
					reader.releaseLock();
				}
				const body = new Uint8Array(total);
				let offset = 0;
				for (const chunk of chunks) {
					body.set(chunk, offset);
					offset += chunk.byteLength;
				}
				return mcpHandler(new Request(request, { body }), env, ctx);
			}
			return mcpHandler(request, env, ctx);
		}

		return new Response("Not found", { status: 404 });
	},
};
