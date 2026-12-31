/**
 * Regression tests for the evidence that ties a face to a core and to its translations, for
 * the source of a translation and for the language reported in variants. All fixtures are
 * synthetic: in the 63 public records surveyed on 2026-12-30 every face carries a position
 * and a language, every print has a face, and no face names a core missing from its record.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { CardVaultCardPrint, CardVaultCore, CardVaultFace } from "../src/cardvault/types";
import {
	buildVariants,
	findFaceByLanguage,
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

const NOW = Date.parse("2026-12-31T00:00:00Z");
const onlyCore: CardVaultCore = {
	id: "F",
	name: "Front",
	layout_position: 10,
	textbox: "Front functional text",
	power: "6",
};
const front: CardVaultFace = {
	face_id: "P_FRONT",
	core: "F",
	layout_position: 10,
	face_language: "en",
	printed_name: "Front",
	printed_rules_text: "Front text",
};

describe("the only core is not handed to a second face of the print", () => {
	it("leaves a back with no link and no position unresolved", () => {
		const back: CardVaultFace = { face_id: "P_BACK", printed_name: "Back" };
		expect(resolveCoreLink([onlyCore], back, [front, back])).toBeUndefined();
		expect(resolveCoreLink([onlyCore], front, [front, back])?.match).toBe("id");
	});

	it("leaves a back unresolved when the core carries no position to contradict it", () => {
		const core: CardVaultCore = { id: "F", name: "Front", textbox: "Front functional text" };
		const back: CardVaultFace = {
			face_id: "P_BACK",
			printed_name: "Back",
			layout_position: 20,
		};
		expect(resolveCoreLink([core], back, [front, back])).toBeUndefined();
	});

	it("leaves both faces unresolved when neither carries a link or a position", () => {
		const one: CardVaultFace = { face_id: "ONE", printed_name: "One" };
		const two: CardVaultFace = { face_id: "TWO", printed_name: "Two" };
		expect(resolveCoreLink([onlyCore], one, [one, two])).toBeUndefined();
		expect(resolveCoreLink([onlyCore], two, [one, two])).toBeUndefined();
	});

	it("does not take two missing positions as a sibling tied to the core", () => {
		const core: CardVaultCore = { name: "Same", textbox: "text" };
		const sibling: CardVaultFace = { face_id: "S", printed_name: "Same" };
		const target: CardVaultFace = { face_id: "T", printed_name: "Same", layout_position: 20 };
		expect(resolveCoreLink([core], target, [sibling, target])).toBeUndefined();
	});

	it("still accepts the only core for a face that is alone on its print", () => {
		const lone: CardVaultFace = { face_id: "LONE", printed_name: "Lone" };
		expect(resolveCoreLink([onlyCore], lone, [lone])?.match).toBe("single_core");
		expect(resolveCoreLink([onlyCore], lone)?.match).toBe("single_core");
	});

	it("still shares the core with an alternate-art back, with or without a position", () => {
		const altBack: CardVaultFace = {
			face_id: "ALT",
			printed_name: "Front",
			layout_position: 20,
		};
		const altNoPosition: CardVaultFace = { face_id: "ALT2", printed_name: "Front" };
		expect(resolveCoreLink([onlyCore], altBack, [front, altBack])?.match).toBe(
			"same_name_sibling",
		);
		expect(resolveCoreLink([onlyCore], altNoPosition, [front, altNoPosition])?.match).toBe(
			"same_name_sibling",
		);
	});
});

const coreFront: CardVaultCore = { id: "F", name: "Front", layout_position: 10 };
const coreBack: CardVaultCore = { id: "B", name: "Back", layout_position: 20 };

function locate(
	cardPrints: CardVaultCardPrint[],
	cores: CardVaultCore[],
	selectedPrint: CardVaultCardPrint,
	selectedFace: CardVaultFace | undefined,
) {
	return findFaceByLanguage(
		cardPrints,
		"en",
		cores,
		{
			print: selectedPrint,
			face: selectedFace,
			core: resolveCoreForFace(cores, selectedFace, selectedPrint.faces),
		},
		NOW,
	);
}

describe("two faces naming the same core are the same side", () => {
	const jaBack: CardVaultFace = { face_id: "JA_B", face_language: "ja", core: "X" };
	const enFront: CardVaultFace = {
		face_id: "EN_F",
		face_language: "en",
		core: "F",
		printed_name: "Front",
		printed_rules_text: "Front text",
	};
	const enBack: CardVaultFace = {
		face_id: "EN_B",
		face_language: "en",
		core: "X",
		printed_name: "Back",
		printed_rules_text: "Back text",
	};
	const ja: CardVaultCardPrint = { print_id: "JA", faces: [jaBack] };
	const en: CardVaultCardPrint = { print_id: "EN", faces: [enFront, enBack] };

	it("keeps the translation when the shared core is missing from the record", () => {
		expect(locate([ja, en], [coreFront, coreBack], ja, jaBack)?.face.printed_name).toBe("Back");
	});

	it("falls back to the position when the record lists the id twice", () => {
		const twice: CardVaultCore[] = [
			{ id: "X", name: "Front", layout_position: 10 },
			{ id: "X", name: "Back", layout_position: 20 },
		];
		const selected: CardVaultFace = { ...jaBack, layout_position: 20 };
		const sameIdFront: CardVaultFace = { ...enFront, core: "X", layout_position: 10 };
		const sameIdBack: CardVaultFace = { ...enBack, layout_position: 20 };
		const jaPrint: CardVaultCardPrint = { print_id: "JA", faces: [selected] };
		const enPrint: CardVaultCardPrint = { print_id: "EN", faces: [sameIdFront, sameIdBack] };
		expect(locate([jaPrint, enPrint], twice, jaPrint, selected)?.face.printed_name).toBe(
			"Back",
		);
	});
});

describe("a selected print without faces has no side to translate", () => {
	const enFront: CardVaultFace = {
		face_id: "EN_F",
		face_language: "en",
		core: "F",
		layout_position: 10,
		printed_name: "Front",
		printed_rules_text: "Front text",
	};
	const enBack: CardVaultFace = {
		face_id: "EN_B",
		face_language: "en",
		core: "B",
		layout_position: 20,
		printed_name: "Back",
		printed_rules_text: "Back text",
	};
	const empty: CardVaultCardPrint = { print_id: "EMPTY", print_language: "ja", faces: [] };

	it("returns nothing on a card with two sides", () => {
		const en: CardVaultCardPrint = { print_id: "EN", faces: [enBack, enFront] };
		expect(locate([empty, en], [coreFront, coreBack], empty, undefined)).toBeUndefined();
	});

	it("still returns the only side of a single-sided card", () => {
		const en: CardVaultCardPrint = { print_id: "EN", faces: [enFront] };
		expect(locate([empty, en], [coreFront], empty, undefined)?.face.printed_name).toBe("Front");
	});
});

function datedPrint(
	printId: string,
	language: string,
	releaseDate: string | undefined,
	text: string,
): CardVaultCardPrint {
	return {
		print_id: printId,
		print_language: language,
		rarity: "common",
		product: releaseDate ? { release_date: releaseDate } : undefined,
		faces: [
			{
				face_id: printId,
				core: "F",
				layout_position: 10,
				face_language: language,
				printed_name: "Front",
				printed_rules_text: text,
			},
		],
	} as CardVaultCardPrint;
}

describe("a translation prefers a print that is not dated in the future", () => {
	const ja = datedPrint("JA_NOW", "ja", "2025-01-01", "ja text");
	const enFuture = datedPrint("EN_FUT", "en", "2999-01-01", "future text");
	const enReleased = datedPrint("EN_NOW", "en", "2025-01-01", "released text");

	it("reads the released English print even when the future one is listed first", () => {
		const located = locate([ja, enFuture, enReleased], [coreFront], ja, ja.faces?.[0]);
		expect(located?.printId).toBe("EN_NOW");
	});

	it("reads the future print when it is the only English print", () => {
		const located = locate([ja, enFuture], [coreFront], ja, ja.faces?.[0]);
		expect(located?.printId).toBe("EN_FUT");
	});

	it("reads the selected print itself when it was requested, released or not", () => {
		const located = locate(
			[ja, enFuture, enReleased],
			[coreFront],
			enFuture,
			enFuture.faces?.[0],
		);
		expect(located?.printId).toBe("EN_FUT");
	});
});

describe("English stays ahead of release status in the default print", () => {
	it("returns a future English print even if another language is already released", () => {
		const picked = pickDefaultPrint(
			[
				datedPrint("FR_NOW", "fr", "2025-01-01", "fr"),
				datedPrint("EN_FUT", "en", "2999-01-01", "en"),
			],
			NOW,
		);
		expect(picked?.print.print_id).toBe("EN_FUT");
		expect(picked?.selection).toBe("first_english");
	});
});

describe("a language upstream did not record is not presumed", () => {
	it("reports UND in variants instead of EN", () => {
		const variants = buildVariants("card", [{ print_id: "P1", faces: [{ face_id: "P1" }] }]);
		expect(variants?.[0].language).toBe("UND");
	});

	it("keeps the recorded language, from the face or from the print", () => {
		const variants = buildVariants("card", [
			{ print_id: "P1", print_language: "fr", faces: [{ face_id: "P1" }] },
			{ print_id: "P2", faces: [{ face_id: "P2", face_language: "ja" }] },
		]);
		expect(variants?.map((variant) => variant.language)).toEqual(["FR", "JA"]);
	});
});

interface Detail {
	selectedCoreMatch?: string;
	selectedFunctionalText?: string;
	selectedPrintedText?: string;
	power?: string;
	enName?: string;
	enText?: string;
	enTextPrintId?: string;
	selectedPrintUnreleased?: boolean;
}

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

describe("get_card_detail does not lend the front's record to an unlinked back", () => {
	const record = {
		card_id: "one-core-two-faces",
		cores: [onlyCore],
		card_prints: [
			{
				print_id: "P",
				print_language: "en",
				product: { release_date: "2020-01-01" },
				faces: [
					front,
					{
						face_id: "P_BACK",
						face_language: "en",
						printed_name: "Back",
						printed_rules_text: "Back text",
						printed_power: "2",
					},
				],
			},
		],
	};

	it("reports none, keeps the printed values and drops the functional text", async () => {
		const back = await detail(record, { cardId: "one-core-two-faces", printId: "P_BACK" });
		expect(back.selectedCoreMatch).toBe("none");
		expect(back.selectedFunctionalText).toBeUndefined();
		expect(back.selectedPrintedText).toBe("Back text");
		expect(back.power).toBe("2");
		expect(back.enName).toBe("Back");
	});

	it("keeps the front tied to its record", async () => {
		const result = await detail(record, { cardId: "one-core-two-faces", printId: "P" });
		expect(result.selectedCoreMatch).toBe("id");
		expect(result.selectedFunctionalText).toBe("Front functional text");
		expect(result.power).toBe("6");
	});
});
