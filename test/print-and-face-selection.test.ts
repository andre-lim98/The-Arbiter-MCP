/**
 * Print and face selection tests for get_card_detail and search_fab_cards.
 *
 * Fixtures mirror the shape of real CardVault records observed on 2026-12-30:
 *
 * - A double-sided card whose `cores` array lists the back face first, with each face
 *   pointing at its core through `faces[].core` (Invoke Dracona Optimai, UPR006).
 * - Cards on which no print carries `is_default: true` and the first listed print is not
 *   English (Golden Tipple, Take the Lead).
 * - A card whose printed text differs from the upstream functional text while the
 *   errata list is empty (Dorinthea Ironsong, WTR113).
 *
 * These tests pin three rules: attributes never cross faces, the print chosen without a
 * printId is reported and prefers English, and text fields say which print they came from.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";
import { mcpModernRequest, parseModernResult } from "./helpers";

// Mock axios
vi.mock("axios", () => {
	const mockGet = vi.fn();
	return {
		default: {
			get: mockGet,
			isAxiosError: (error: unknown): boolean => {
				return typeof error === "object" && error !== null && "_isAxiosError" in error;
			},
		},
		get: mockGet,
		isAxiosError: (error: unknown): boolean => {
			return typeof error === "object" && error !== null && "_isAxiosError" in error;
		},
	};
});

type Detail = Record<string, unknown> & {
	upstreamCores?: Array<Record<string, unknown>>;
};

async function mockRecord(record: unknown): Promise<void> {
	const axios = await import("axios");
	vi.mocked(axios.default.get).mockResolvedValue({
		data: { count: 1, next: null, previous: null, results: [record] },
	});
}

async function detail(args: Record<string, unknown>): Promise<Detail> {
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

beforeEach(async () => {
	const axios = await import("axios");
	vi.mocked(axios.default.get).mockReset();
});

const FRONT_CORE = "ded01127-front";
const BACK_CORE = "b104013a-back";

const frontCore = {
	id: FRONT_CORE,
	name: "Invoke Dracona Optimai",
	layout_position: 10,
	pitch: "1",
	cost: "6",
	power: "",
	defense: "3",
	life: "",
	intellect: "",
	textbox: "**Legendary**{br}**Transform** target ash you control into Dracona Optimai.",
	typebox: "Draconic Illusionist Action - Invocation",
};

const backCore = {
	id: BACK_CORE,
	name: "Dracona Optimai",
	layout_position: 20,
	pitch: "",
	cost: "",
	power: "6",
	defense: "",
	life: "6",
	intellect: "",
	textbox: "Whenever Dracona Optimai attacks a hero, reveal the top 3 cards of your deck.",
	typebox: "Draconic Illusionist - Dragon Ally",
};

function doubleSidedRecord(cores: unknown[], linkFaces = true) {
	return {
		card_id: "invoke-dracona-optimai-1--dracona-optimai",
		cores,
		card_prints: [
			{
				print_id: "UPR006",
				print_language: "en",
				layout: "double-sided",
				is_default: false,
				faces: [
					{
						face_id: "UPR006",
						face_language: "en",
						layout_position: 10,
						core: linkFaces ? FRONT_CORE : undefined,
						printed_name: "Invoke Dracona Optimai",
						printed_pitch: 1,
						printed_cost: "6",
						printed_power: "",
						printed_defense: "3",
						printed_rules_text: "Front printed text",
					},
					{
						face_id: "UPR006_BACK",
						face_language: "en",
						layout_position: 20,
						core: linkFaces ? BACK_CORE : undefined,
						printed_name: "Dracona Optimai",
						printed_pitch: null,
						printed_cost: "",
						printed_power: "6",
						printed_defense: "",
						printed_rules_text: "Back printed text",
					},
				],
			},
		],
	};
}

// ─────────────────────────────────────────────────
// Attributes belong to the selected face
// ─────────────────────────────────────────────────
describe("attributes of double-sided cards", () => {
	it("front face has no power even when the back core is listed first", async () => {
		await mockRecord(doubleSidedRecord([backCore, frontCore]));

		const result = await detail({ cardId: "invoke-dracona-optimai-1--dracona-optimai" });

		expect(result.selectedFaceId).toBe("UPR006");
		expect(result.pitch).toBe("1");
		expect(result.cost).toBe("6");
		expect(result.defense).toBe("3");
		expect(result).not.toHaveProperty("power");
		expect(result.selectedPrintedText).toBe("Front printed text");
		expect(result.selectedFunctionalText).toBe(frontCore.textbox);
	});

	it("back face requested by face id gets the back values only", async () => {
		await mockRecord(doubleSidedRecord([backCore, frontCore]));

		const result = await detail({
			cardId: "invoke-dracona-optimai-1--dracona-optimai",
			printId: "UPR006_BACK",
		});

		expect(result.printId).toBe("UPR006");
		expect(result.selectedFaceId).toBe("UPR006_BACK");
		expect(result.printSelection).toBe("requested_face");
		expect(result.power).toBe("6");
		expect(result).not.toHaveProperty("pitch");
		expect(result).not.toHaveProperty("cost");
		expect(result).not.toHaveProperty("defense");
		expect(result.selectedFunctionalText).toBe(backCore.textbox);
	});

	it("the order of cores does not change the result", async () => {
		await mockRecord(doubleSidedRecord([frontCore, backCore]));
		const frontFirst = await detail({ cardId: "invoke-dracona-optimai-1--dracona-optimai" });

		await mockRecord(doubleSidedRecord([backCore, frontCore]));
		const backFirst = await detail({ cardId: "invoke-dracona-optimai-1--dracona-optimai" });

		for (const key of ["pitch", "cost", "power", "defense", "selectedFunctionalText"]) {
			expect(backFirst[key]).toEqual(frontFirst[key]);
		}
	});

	it("without a core link, the face is matched to its core by layout position", async () => {
		const printedGaps = doubleSidedRecord([backCore, frontCore], false);
		printedGaps.card_prints[0].faces[1].printed_power = "";
		await mockRecord(printedGaps);

		const back = await detail({
			cardId: "invoke-dracona-optimai-1--dracona-optimai",
			printId: "UPR006_BACK",
		});

		expect(back.power).toBe("6");
		expect(back.selectedFunctionalText).toBe(backCore.textbox);
	});

	it("when no core can be tied to the face, values are absent rather than guessed", async () => {
		const unlinked = doubleSidedRecord(
			[
				{ ...backCore, id: "x", layout_position: 99 },
				{ ...frontCore, id: "y", layout_position: 98 },
			],
			false,
		);
		await mockRecord(unlinked);

		const result = await detail({ cardId: "invoke-dracona-optimai-1--dracona-optimai" });

		expect(result).not.toHaveProperty("power");
		expect(result).not.toHaveProperty("selectedFunctionalText");
		// Printed values of the selected face are still reported.
		expect(result.cost).toBe("6");
	});

	it("upstreamCores carries the numeric values of every core for cross-checking", async () => {
		await mockRecord(doubleSidedRecord([backCore, frontCore]));

		const result = await detail({ cardId: "invoke-dracona-optimai-1--dracona-optimai" });

		expect(result.upstreamCores).toEqual([
			expect.objectContaining({ name: "Dracona Optimai", power: "6", life: "6" }),
			expect.objectContaining({ name: "Invoke Dracona Optimai", cost: "6", defense: "3" }),
		]);
	});

	it("a printed zero is kept and not replaced by the core value", async () => {
		await mockRecord({
			card_id: "zero-cost",
			cores: [{ id: "c", layout_position: 10, cost: "3", defense: "3" }],
			card_prints: [
				{
					print_id: "ZER001",
					print_language: "en",
					faces: [
						{
							face_id: "ZER001",
							face_language: "en",
							layout_position: 10,
							core: "c",
							printed_cost: 0,
							printed_defense: null,
						},
					],
				},
			],
		});

		const result = await detail({ cardId: "zero-cost" });

		expect(result.cost).toBe("0");
		expect(result.defense).toBe("3");
	});
});

// ─────────────────────────────────────────────────
// Print chosen when printId is omitted
// ─────────────────────────────────────────────────
describe("print selection without printId", () => {
	function print(printId: string, language: string, releaseDate?: string, isDefault = false) {
		return {
			print_id: printId,
			print_language: language,
			is_default: isDefault,
			product: { product_name: `Product ${printId}`, release_date: releaseDate },
			faces: [
				{
					face_id: printId,
					face_language: language,
					layout_position: 10,
					printed_rules_text: `Text ${printId}`,
				},
			],
		};
	}

	it("prefers the most recently released English print over a foreign print listed first", async () => {
		await mockRecord({
			card_id: "golden-tipple-3",
			cores: [],
			card_prints: [
				print("FR_SEA161", "fr", "2025-06-06"),
				print("JA_SEA161", "ja", "2025-06-06"),
				print("SEA161", "en", "2025-06-06"),
				print("AGB021", "en", "2025-09-12"),
			],
		});

		const result = await detail({ cardId: "golden-tipple-3" });

		expect(result.printId).toBe("AGB021");
		expect(result.selectedPrintedLanguage).toBe("en");
		expect(result.selectedPrintedText).toBe("Text AGB021");
		expect(result.printSelection).toBe("latest_english");
	});

	it("ignores English prints from products that are not released yet", async () => {
		await mockRecord({
			card_id: "future-print",
			cores: [],
			card_prints: [print("OLD001", "en", "2020-01-01"), print("NEW001", "en", "2999-01-01")],
		});

		const result = await detail({ cardId: "future-print" });

		expect(result.printId).toBe("OLD001");
		expect(result.printSelection).toBe("latest_english");
	});

	it("skips a newer textless English print while another English print has rules text", async () => {
		const textless = print("WIN004-CF", "en", "2024-06-01");
		textless.faces[0].printed_rules_text = "";
		await mockRecord({
			card_id: "dorinthea-ironsong",
			cores: [],
			card_prints: [print("WTR113", "en", "2019-10-11"), textless],
		});

		const result = await detail({ cardId: "dorinthea-ironsong" });

		expect(result.printId).toBe("WTR113");
		expect(result.selectedPrintedText).toBe("Text WTR113");
		expect(result.printSelection).toBe("latest_english");
	});

	it("still returns a print when no English print has rules text", async () => {
		const older = print("ABC001", "en", "2020-01-01");
		const newer = print("ABC002", "en", "2021-01-01");
		older.faces[0].printed_rules_text = "";
		newer.faces[0].printed_rules_text = "";
		await mockRecord({ card_id: "vanilla", cores: [], card_prints: [older, newer] });

		const result = await detail({ cardId: "vanilla" });

		expect(result.printId).toBe("ABC002");
		expect(result).not.toHaveProperty("selectedPrintedText");
	});

	it("falls back to the first English print when no release date is usable", async () => {
		await mockRecord({
			card_id: "no-dates",
			cores: [],
			card_prints: [print("FR_ABC001", "fr"), print("ABC001", "en"), print("ABC002", "en")],
		});

		const result = await detail({ cardId: "no-dates" });

		expect(result.printId).toBe("ABC001");
		expect(result.printSelection).toBe("first_english");
	});

	it("keeps the upstream default when one is flagged", async () => {
		await mockRecord({
			card_id: "flagged",
			cores: [],
			card_prints: [
				print("ABC001", "en", "2024-01-01"),
				print("JA_ABC001", "ja", "2023-01-01", true),
			],
		});

		const result = await detail({ cardId: "flagged" });

		expect(result.printId).toBe("JA_ABC001");
		expect(result.printSelection).toBe("upstream_default");
	});

	it("reports first_listed when the card has no English print", async () => {
		await mockRecord({
			card_id: "ja-only",
			cores: [],
			card_prints: [print("JA_ABC001", "ja", "2024-01-01")],
		});

		const result = await detail({ cardId: "ja-only" });

		expect(result.printId).toBe("JA_ABC001");
		expect(result.printSelection).toBe("first_listed");
		expect(result.selectedPrintedLanguage).toBe("ja");
	});

	it("reports requested_print when a printId is given", async () => {
		await mockRecord({
			card_id: "golden-tipple-3",
			cores: [],
			card_prints: [
				print("FR_SEA161", "fr", "2025-06-06"),
				print("AGB021", "en", "2025-09-12"),
			],
		});

		const result = await detail({ cardId: "golden-tipple-3", printId: "FR_SEA161" });

		expect(result.printId).toBe("FR_SEA161");
		expect(result.printSelection).toBe("requested_print");
		expect(result.selectedPrintedLanguage).toBe("fr");
	});

	it("reads the language from the print when the face does not carry one", async () => {
		await mockRecord({
			card_id: "print-language-only",
			cores: [],
			card_prints: [
				{
					print_id: "DE_ABC001",
					print_language: "de",
					faces: [{ face_id: "DE_ABC001", layout_position: 10 }],
				},
			],
		});

		const result = await detail({ cardId: "print-language-only" });

		expect(result.selectedPrintedLanguage).toBe("de");
	});
});

// ─────────────────────────────────────────────────
// Printed text, functional text and their provenance
// ─────────────────────────────────────────────────
describe("printed and functional text", () => {
	const printed =
		"Once per Turn Effect - When your weapon attack hits, you may attack an additional time with that weapon this turn.";
	const functional =
		"The first time your weapon attack hits each turn, you may attack an additional time with that weapon this turn.";

	function heroRecord() {
		return {
			card_id: "dorinthea-ironsong",
			rulings_errata: [],
			cores: [
				{
					id: "hero",
					layout_position: 10,
					textbox: functional,
					life: "40",
					intellect: "4",
				},
			],
			card_prints: [
				{
					print_id: "WTR113",
					print_language: "en",
					product: { release_date: "2019-10-11" },
					faces: [
						{
							face_id: "WTR113",
							face_language: "en",
							layout_position: 10,
							core: "hero",
							printed_rules_text: printed,
						},
					],
				},
				{
					print_id: "JA_HER004",
					print_language: "ja",
					product: { release_date: "2024-01-01" },
					faces: [
						{
							face_id: "JA_HER004",
							face_language: "ja",
							layout_position: 10,
							core: "hero",
							printed_rules_text: "日本語のテキスト",
						},
					],
				},
				{
					print_id: "HER004",
					print_language: "en",
					product: { release_date: "2024-01-01" },
					faces: [
						{
							face_id: "HER004",
							face_language: "en",
							layout_position: 10,
							core: "hero",
							printed_rules_text: "Reprint wording",
						},
					],
				},
			],
		};
	}

	it("keeps printed and functional text apart when they differ", async () => {
		await mockRecord(heroRecord());

		const result = await detail({ cardId: "dorinthea-ironsong", printId: "WTR113" });

		expect(result.selectedPrintedText).toBe(printed);
		expect(result.selectedFunctionalText).toBe(functional);
		expect(result.functionalTextVerified).toBe(false);
		expect(result.upstreamRulingsErrata).toEqual([]);
	});

	it("enText comes from the selected print when that print is English", async () => {
		await mockRecord(heroRecord());

		const result = await detail({ cardId: "dorinthea-ironsong", printId: "HER004" });

		expect(result.enText).toBe("Reprint wording");
		expect(result.enTextPrintId).toBe("HER004");
		expect(result.jaTextPrintId).toBe("JA_HER004");
	});

	it("enText from another print is labelled with the print it was read from", async () => {
		await mockRecord(heroRecord());

		const result = await detail({ cardId: "dorinthea-ironsong", printId: "JA_HER004" });

		expect(result.selectedPrintedLanguage).toBe("ja");
		expect(result.jaText).toBe("日本語のテキスト");
		expect(result.jaTextPrintId).toBe("JA_HER004");
		expect(result.enText).toBe(printed);
		expect(result.enTextPrintId).toBe("WTR113");
	});
});

// ─────────────────────────────────────────────────
// search_fab_cards names the print it describes
// ─────────────────────────────────────────────────
describe("search_fab_cards print identity", () => {
	async function search(results: unknown[]): Promise<Array<Record<string, unknown>>> {
		const axios = await import("axios");
		vi.mocked(axios.default.get).mockResolvedValue({
			data: { count: results.length, next: null, previous: null, results },
		});
		const response = await mcpModernRequest("tools/call", {
			name: "search_fab_cards",
			arguments: { query: "CRU134" },
		});
		const result = (await parseModernResult(response)) as {
			structuredContent?: Array<Record<string, unknown>>;
			isError?: boolean;
		};
		expect(result.isError).toBeUndefined();
		return result.structuredContent ?? [];
	}

	it("returns the printId and the per-language prints of each result", async () => {
		const [card] = await search([
			{
				card_id: "sleep-dart-3",
				print_id: "U-CRU134",
				printed_name: "Sleep Dart",
				languages: { en: "1HP257", de: "DE_1HP257" },
			},
		]);

		expect(card.id).toBe("sleep-dart-3");
		expect(card.printId).toBe("U-CRU134");
		expect(card.cardUrl).toBe("https://cardvault.fabtcg.com/card/sleep-dart-3/U-CRU134");
		expect(card.languages).toEqual({ en: "1HP257", de: "DE_1HP257" });
	});

	it("omits languages when upstream does not send a usable map", async () => {
		const cards = await search([
			{ card_id: "a-1", print_id: "A1", printed_name: "A", languages: ["en"] },
			{ card_id: "b-1", print_id: "B1", printed_name: "B", languages: { en: null, ja: " " } },
			{ card_id: "c-1", print_id: "C1", printed_name: "C" },
		]);

		for (const card of cards) {
			expect(card).not.toHaveProperty("languages");
		}
	});
});
