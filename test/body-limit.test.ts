import { describe, expect, it } from "vitest";
import { rawRequest } from "./helpers";

describe("MCP body limit", () => {
	it("rejects oversized POST bodies", async () => {
		const response = await rawRequest("http://localhost/mcp", {
			method: "POST",
			body: "x".repeat(65537),
		});
		expect(response.status).toBe(413);
	});

	it("passes small bodies to the MCP handler", async () => {
		const response = await rawRequest("http://localhost/mcp", {
			method: "POST",
			body: "{}",
		});
		expect(response.status).not.toBe(413);
	});
});
