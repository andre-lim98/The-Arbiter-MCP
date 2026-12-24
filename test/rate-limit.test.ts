import { describe, expect, it, vi } from "vitest";
import worker from "../src/index";

const ctx = {
	waitUntil: () => {},
	passThroughOnException: () => {},
} as unknown as ExecutionContext;

describe("MCP rate limiting", () => {
	it("rejects exhausted POST requests before MCP processing", async () => {
		const limit = vi.fn().mockResolvedValue({ success: false });
		const env = { MCP_RATE_LIMIT: { limit } } as unknown as Env;
		const response = await worker.fetch(
			new Request("http://localhost/mcp", { method: "POST" }),
			env,
			ctx,
		);
		expect(limit).toHaveBeenCalledWith({ key: "mcp" });
		expect(response.status).toBe(429);
		expect(response.headers.get("Retry-After")).toBe("60");
	});

	it("does not consume quota for manifest or preflight requests", async () => {
		const limit = vi.fn().mockResolvedValue({ success: false });
		const env = { MCP_RATE_LIMIT: { limit } } as unknown as Env;
		const manifest = await worker.fetch(
			new Request("http://localhost/.well-known/mcp.json"),
			env,
			ctx,
		);
		expect(manifest.status).toBe(200);
		const preflight = await worker.fetch(
			new Request("http://localhost/mcp", {
				method: "OPTIONS",
				headers: { Origin: "https://chatgpt.com" },
			}),
			env,
			ctx,
		);
		expect(preflight.status).not.toBe(429);
		expect(limit).not.toHaveBeenCalled();
	});

	it("passes allowed POST requests to the MCP handler", async () => {
		const limit = vi.fn().mockResolvedValue({ success: true });
		const env = { MCP_RATE_LIMIT: { limit } } as unknown as Env;
		const response = await worker.fetch(
			new Request("http://localhost/mcp", { method: "POST" }),
			env,
			ctx,
		);
		expect(limit).toHaveBeenCalledOnce();
		expect(response.status).not.toBe(429);
	});
});
