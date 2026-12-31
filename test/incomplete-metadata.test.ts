/**
 * Regression tests for records with incomplete metadata, future-dated prints and the
 * provenance fields of get_card_detail. All fixtures are synthetic: on 2026-12-30 a survey of
 * 63 public records (796 faces) showed no face without a position and no face naming a core
 * missing from its record, so these shapes are possible rather than observed.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { CardVaultCardPrint, CardVaultCore, CardVaultFace } from "../src/cardvault/types";
import {
	findFaceByLanguage,
	isUnreleasedPrint,
	pickDefaultPrint,
	resolveCoreForFace,
	resolveCoreLink,
} from "../src/transform";
import { mcpModernRequest, parseModernResult } from "./helpers";

vi.mock("axios", () => {
	const mockGet = vi.fn();
	const isAxiosError = (error: unknown): boolean =>
		typeof error === "object" && error !== null && "_isAxiosError" in error;
	return { default: { get: mockGet, isAxiosError }, get: mockGet, isAxiosError };
});

beforeEach(async () => {
	const axios = await import("axios");
	vi.mocked(axios.default.get).mockReset();
});

const coreB: CardVaultCore = { id: "B", name: "Back", layout_position: 20, power: "6" };
const coreF: CardVaultCore = { id: "F", name: "Front", layout_position: 10 };
const jaBack: CardVaultFace = {
	face_id: "JA_BACK",
	core: "B",
	layout_position: 20,
	face_language: "ja",
	printed_name: "Back",
};
const enFront: CardVaultFace = {
	face_id: "EN",
	core: "F",
	face_language: "en",
	printed_name: "Front",
	printed_rules_text: "Front text",
};

function englishNameFor(
	cores: CardVaultCore[],
	candidate: CardVaultFace,
	selected: CardVaultFace = jaBack,
): string | null {
	const selectedPrint: CardVaultCardPrint = { print_id: "JA", faces: [selected] };
	const otherPrint: CardVaultCardPrint = { print_id: "EN", faces: [candidate] };
	const core = resolveCoreForFace(cores, selected, selectedPrint.faces);
	const located = findFaceByLanguage([selectedPrint, otherPrint], "en", cores, {
		print: selectedPrint,
		face: selected,
		core,
	});
	return located?.face.printed_name ?? null;
}

describe("translations need evidence of the same side", () => {
	it("rejects a face that names another core when both cores are listed", () => {
		expect(englishNameFor([coreB, coreF], enFront)).toBeNull();
	});

	it("rejects a face that names another core when its own core is missing and it has no position", () => {
		expect(englishNameFor([coreB], enFront)).toBeNull();
	});

	it("rejects a face that names another core when the selected core is missing", () => {
		expect(englishNameFor([coreF], enFront)).toBeNull();
	});

	it("does not let equal positions override two different core links", () => {
		expect(englishNameFor([coreB], { ...enFront, layout_position: 20 })).toBeNull();
		expect(englishNameFor([coreF], { ...enFront, layout_position: 20 })).toBeNull();
	});

	it("rejects a face with no link and no position on a record with two cores", () => {
		const bare: CardVaultFace = { face_language: "en", printed_name: "Unknown side" };
		expect(englishNameFor([coreB, coreF], bare)).toBeNull();
	});

	it("keeps a face that shares the link of the selected face", () => {
		const enBack: CardVaultFace = { ...enFront, core: "B", printed_name: "Back EN" };
		expect(englishNameFor([coreB, coreF], enBack)).toBe("Back EN");
		expect(englishNameFor([coreB], enBack)).toBe("Back EN");
	});

	it("keeps an alternate-art back linked to the same core at another position", () => {
		const hero: CardVaultCore = { id: "H", name: "Hero", layout_position: 10 };
		const artBack: CardVaultFace = {
			core: "H",
			layout_position: 20,
			face_language: "ja",
			printed_name: "Hero",
		};
		const enHero: CardVaultFace = {
			core: "H",
			layout_position: 10,
			face_language: "en",
			printed_name: "Hero EN",
		};
		expect(englishNameFor([hero], enHero, artBack)).toBe("Hero EN");
	});

	it("falls back to equal positions when no core can settle it", () => {
		const selected: CardVaultFace = { layout_position: 20, face_language: "ja" };
		const same: CardVaultFace = {
			layout_position: 20,
			face_language: "en",
			printed_name: "Same",
		};
		const other: CardVaultFace = {
			layout_position: 10,
			face_language: "en",
			printed_name: "Other",
		};
		expect(englishNameFor([], same, selected)).toBe("Same");
		expect(englishNameFor([], other, selected)).toBeNull();
	});

	it("keeps legacy single-sided records that carry no links and no positions", () => {
		const selected: CardVaultFace = { face_language: "ja", printed_name: "Karte" };
		const bare: CardVaultFace = { face_language: "en", printed_name: "Card" };
		expect(englishNameFor([], bare, selected)).toBe("Card");
		expect(englishNameFor([{ pitch: "1" }], bare, selected)).toBe("Card");
	});
});

const NOW = Date.parse("2026-12-30");

function print(
	printId: string,
	releaseDate: string | undefined,
	extra: Partial<CardVaultCardPrint> = {},
	text = "content",
): CardVaultCardPrint {
	return {
		print_id: printId,
		print_language: "en",
		rarity: "common",
		product: releaseDate === undefined ? {} : { release_date: releaseDate },
		faces: [{ printed_rules_text: text }],
		...extra,
	};
}

describe("unreleased prints are a last resort", () => {
	it("tells a future date from a missing date", () => {
		expect(isUnreleasedPrint(print("FUT", "2999-01-01"), NOW)).toBe(true);
		expect(isUnreleasedPrint(print("OLD", "2024-01-01"), NOW)).toBe(false);
		expect(isUnreleasedPrint(print("NODATE", undefined), NOW)).toBe(false);
		expect(isUnreleasedPrint(print("BAD", "soon"), NOW)).toBe(false);
	});

	it("does not follow an upstream default that is dated in the future", () => {
		const released = print("REG", "2024-01-01");
		const future = print("FUT", "2999-01-01", { is_default: true });
		expect(pickDefaultPrint([released, future], NOW)).toEqual({
			print: released,
			selection: "latest_english",
		});
	});

	it("still follows an upstream default that is released or undated", () => {
		const released = print("REG", "2024-01-01");
		const flagged = print("PROMO", "2025-02-01", { is_default: true, rarity: "promo" });
		expect(pickDefaultPrint([released, flagged], NOW)?.selection).toBe("upstream_default");
		const undated = print("NODATE", undefined, { is_default: true });
		expect(pickDefaultPrint([released, undated], NOW)?.print).toBe(undated);
	});

	it("prefers an undated English print to a future one, whatever the order", () => {
		const future = print("FUT", "2999-01-01");
		const undated = print("NODATE", undefined);
		expect(pickDefaultPrint([future, undated], NOW)?.print).toBe(undated);
		expect(pickDefaultPrint([undated, future], NOW)?.print).toBe(undated);
	});

	it("prefers a released print to a future one when the card has no English print", () => {
		const future = print("FR_FUT", "2999-01-01", { print_language: "fr" });
		const released = print("FR_NOW", "2024-01-01", { print_language: "fr" });
		expect(pickDefaultPrint([future, released], NOW)).toEqual({
			print: released,
			selection: "first_listed",
		});
	});

	it("returns a future print only when the card has nothing else in English", () => {
		const future = print("FUT", "2999-01-01");
		expect(pickDefaultPrint([future], NOW)).toEqual({
			print: future,
			selection: "first_english",
		});
	});

	it("picks a promo with rules text over a released standard print without it", () => {
		const blank = print("BLANK", "2024-01-01", {}, "");
		const promo = print("PROMO", "2025-02-01", { rarity: "promo" });
		expect(pickDefaultPrint([blank, promo], NOW)?.print).toBe(promo);
		const textful = print("REG", "2023-01-01");
		expect(pickDefaultPrint([blank, promo, textful], NOW)?.print).toBe(textful);
	});
});

describe("resolveCoreLink reports the evidence used", () => {
	it("names id, position, single_core and same_name_sibling", () => {
		expect(resolveCoreLink([coreB, coreF], { core: "B" })?.match).toBe("id");
		expect(resolveCoreLink([coreB, coreF], { layout_position: 10 })?.match).toBe("position");
		expect(resolveCoreLink([{ pitch: "1" }], {})?.match).toBe("single_core");
		const linked: CardVaultFace = { core: "F", layout_position: 10, printed_name: "Hero" };
		const artBack: CardVaultFace = { layout_position: 20, printed_name: "Hero" };
		expect(resolveCoreLink([coreF], artBack, [linked, artBack])?.match).toBe(
			"same_name_sibling",
		);
		expect(resolveCoreLink([coreF], { core: "B", layout_position: 20 })).toBeUndefined();
	});
});

type Detail = Record<string, unknown>;

async function detail(record: unknown, args: Record<string, unknown>): Promise<Detail> {
	const axios = await import("axios");
	vi.mocked(axios.default.get).mockResolvedValue({
		data: { count: 1, next: null, previous: null, results: [record] },
	});
	const response = await mcpModernRequest("tools/call", {
		name: "get_card_detail",
		arguments: args,
	});
	const result = (await parseModernResult(response)) as {
		structuredContent?: Detail;
		isError?: boolean;
	};
	expect(result.isError).toBeUndefined();
	return result.structuredContent as Detail;
}

describe("get_card_detail with incomplete metadata", () => {
	const record = {
		card_id: "two-sided",
		cores: [coreB],
		card_prints: [
			{ print_id: "JA", print_language: "ja", faces: [jaBack] },
			{ print_id: "EN", print_language: "en", faces: [enFront] },
		],
	};

	it("leaves the English fields out instead of reading them from the other side", async () => {
		const result = await detail(record, { cardId: "two-sided", printId: "JA" });
		expect(result.selectedFaceId).toBe("JA_BACK");
		expect(result.power).toBe("6");
		expect(result.enName).toBeUndefined();
		expect(result.enText).toBeUndefined();
		expect(result.enTextPrintId).toBeUndefined();
	});

	it("says when the selected face could not be tied to a core", async () => {
		const result = await detail(record, { cardId: "two-sided", printId: "EN" });
		expect(result.selectedCoreMatch).toBe("none");
		expect(result.power).toBeUndefined();
		expect(result.selectedFunctionalText).toBeUndefined();
		const linked = await detail(record, { cardId: "two-sided", printId: "JA" });
		expect(linked.selectedCoreMatch).toBe("id");
	});

	it("carries the contract version", async () => {
		const result = await detail(record, { cardId: "two-sided", printId: "JA" });
		expect(result.contractVersion).toMatch(/^\d{4}-\d{2}-\d{2}(\.\d+)?$/);
	});

	it("flags a requested print that is not released yet", async () => {
		const announced = {
			card_id: "announced",
			cores: [{ id: "C", layout_position: 10 }],
			card_prints: [
				{
					print_id: "OLD",
					print_language: "en",
					product: { release_date: "2020-01-01" },
					faces: [
						{ face_id: "OLD", core: "C", layout_position: 10, printed_rules_text: "t" },
					],
				},
				{
					print_id: "NEW",
					print_language: "en",
					product: { release_date: "2999-01-01" },
					faces: [
						{ face_id: "NEW", core: "C", layout_position: 10, printed_rules_text: "t" },
					],
				},
			],
		};
		const requested = await detail(announced, { cardId: "announced", printId: "NEW" });
		expect(requested.printSelection).toBe("requested_print");
		expect(requested.selectedPrintUnreleased).toBe(true);
		expect(requested.selectedReleaseDate).toBe("2999-01-01");
		const automatic = await detail(announced, { cardId: "announced" });
		expect(automatic.printId).toBe("OLD");
		expect(automatic.selectedPrintUnreleased).toBeUndefined();
		expect(automatic.selectedReleaseDate).toBe("2020-01-01");
	});
});
