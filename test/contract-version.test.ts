/**
 * Guards the contract version. CONTRACT_VERSION identifies the shape of the tool outputs, so
 * every change to an output schema needs a new version. The fingerprint is the SHA-256 of the
 * output schemas that tools/list publishes. When this test fails because a schema changed:
 * bump CONTRACT_VERSION in src/schemas.ts (the date of the change, plus ".2", ".3" and so on
 * for a later change on the same day) and append the new version and fingerprint to
 * CONTRACT_HISTORY. Never edit an entry that has already been released.
 */
import { createHash } from "node:crypto";
import { describe, expect, it } from "vitest";
import { CONTRACT_VERSION } from "../src/schemas";
import { mcpModernRequest, parseModernResult } from "./helpers";

const CONTRACT_HISTORY: Array<{ version: string; fingerprint: string }> = [
	{
		version: "2026-12-31",
		fingerprint: "e83aac0b9d127adfd8f20c8e02b5e759de6f1ab3171fe9ffaf5bb0de7490c9ad",
	},
];

const latest = CONTRACT_HISTORY[CONTRACT_HISTORY.length - 1];

function canonical(value: unknown): unknown {
	if (Array.isArray(value)) {
		return value.map(canonical);
	}
	if (typeof value === "object" && value !== null) {
		return Object.fromEntries(
			Object.entries(value)
				.sort(([left], [right]) => (left < right ? -1 : left > right ? 1 : 0))
				.map(([key, entry]) => [key, canonical(entry)]),
		);
	}
	return value;
}

async function outputSchemaFingerprint(): Promise<string> {
	const response = await mcpModernRequest("tools/list");
	const result = (await parseModernResult(response)) as {
		tools: Array<{ name: string; outputSchema?: unknown }>;
	};
	const schemas = Object.fromEntries(
		result.tools.map((tool) => [tool.name, tool.outputSchema ?? null]),
	);
	return createHash("sha256")
		.update(JSON.stringify(canonical(schemas)))
		.digest("hex");
}

describe("contract version", () => {
	it("uses a date, with an optional counter for a second change on the same day", () => {
		expect(CONTRACT_VERSION).toMatch(/^\d{4}-\d{2}-\d{2}(\.[2-9]|\.[1-9]\d+)?$/);
	});

	it("is the latest entry of the history", () => {
		expect(latest.version).toBe(CONTRACT_VERSION);
	});

	it("never reuses a version or a fingerprint", () => {
		const versions = CONTRACT_HISTORY.map((entry) => entry.version);
		const fingerprints = CONTRACT_HISTORY.map((entry) => entry.fingerprint);
		expect(new Set(versions).size).toBe(versions.length);
		expect(new Set(fingerprints).size).toBe(fingerprints.length);
	});

	it("changes whenever a published output schema changes", async () => {
		expect(await outputSchemaFingerprint()).toBe(latest.fingerprint);
	});
});
