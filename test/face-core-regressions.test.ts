import { describe, expect, it } from "vitest";
import type { CardVaultCardPrint } from "../src/cardvault/types";
import { findFaceByLanguage, pickDefaultPrint, resolveCoreForFace } from "../src/transform";

const front = { id: "F", name: "Front", layout_position: 10, cost: "6" };
const back = { id: "B", name: "Back", layout_position: 20, power: "6" };

describe("resolveCoreForFace never crosses faces", () => {
	it("rejects the only core when the face names another id", () => {
		expect(resolveCoreForFace([front], { core: "B", layout_position: 20 })).toBeUndefined();
	});

	it("rejects the only core at another position without same-card evidence", () => {
		expect(resolveCoreForFace([front], { layout_position: 20 })).toBeUndefined();
	});

	it("rejects a positional match whose id differs from the one the face names", () => {
		expect(
			resolveCoreForFace([front, back], { core: "ZZZ", layout_position: 20 }),
		).toBeUndefined();
	});

	it("narrows a duplicated id by position, whatever the order", () => {
		const a = { ...front, id: "X" };
		const b = { ...back, id: "X" };
		expect(resolveCoreForFace([a, b], { core: "X", layout_position: 20 })).toBe(b);
		expect(resolveCoreForFace([b, a], { core: "X", layout_position: 20 })).toBe(b);
		expect(resolveCoreForFace([a, b], { core: "X" })).toBeUndefined();
	});

	it("returns nothing for an ambiguous position", () => {
		const a = { name: "A", layout_position: 10 };
		const b = { name: "B", layout_position: 10 };
		expect(resolveCoreForFace([a, b], { layout_position: 10 })).toBeUndefined();
	});

	it("keeps an explicit link even when positions differ (alternate-art back)", () => {
		expect(resolveCoreForFace([front], { core: "F", layout_position: 20 })).toBe(front);
	});

	it("keeps an unlinked alternate-art back that repeats the name of a linked sibling", () => {
		const linked = { face_id: "P", core: "F", layout_position: 10, printed_name: "Heldin" };
		const unlinked = { face_id: "P_BACK", layout_position: 20, printed_name: "Heldin" };
		expect(resolveCoreForFace([front], unlinked, [linked, unlinked])).toBe(front);
		const other = { ...unlinked, printed_name: "Anderes" };
		expect(resolveCoreForFace([front], other, [linked, other])).toBeUndefined();
	});

	it("keeps legacy records without ids or positions on the core", () => {
		const bare = { pitch: "1" };
		expect(resolveCoreForFace([bare], { layout_position: 0 })).toBe(bare);
	});
});

function twoSided(
	printId: string,
	language: string,
	frontText = "front text",
	backText = "back text",
) {
	return {
		print_id: printId,
		print_language: language,
		faces: [
			{
				face_id: printId,
				face_language: language,
				layout_position: 10,
				core: "F",
				printed_name: `${language} front`,
				printed_rules_text: frontText,
			},
			{
				face_id: `${printId}_BACK`,
				face_language: language,
				layout_position: 20,
				core: "B",
				printed_name: `${language} back`,
				printed_rules_text: backText,
			},
		],
	} satisfies CardVaultCardPrint;
}

describe("findFaceByLanguage stays on the selected side", () => {
	const cores = [back, front];
	const en = twoSided("ABC001", "en");
	const ja = twoSided("JA_ABC001", "ja");

	it("translates a back face to the back face of the other language", () => {
		const selected = { print: ja, face: ja.faces[1], core: back };
		const found = findFaceByLanguage([en, ja], "en", cores, selected);
		expect(found?.face.printed_name).toBe("en back");
		expect(found?.printId).toBe("ABC001");
	});

	it("returns nothing when the other language lacks that side", () => {
		const frontOnly = { ...en, faces: [en.faces[0]] };
		const selected = { print: ja, face: ja.faces[1], core: back };
		expect(findFaceByLanguage([frontOnly, ja], "en", cores, selected)).toBeUndefined();
	});

	it("prefers a face with rules text over a textless selected face", () => {
		const textless = twoSided("WIN001", "en", "", "");
		const selected = { print: textless, face: textless.faces[0], core: front };
		const found = findFaceByLanguage([textless, en], "en", cores, selected);
		expect(found?.printId).toBe("ABC001");
	});
});

describe("pickDefaultPrint is deterministic", () => {
	const NOW = Date.parse("2026-12-30");
	function print(
		printId: string,
		rarity: string,
		date: string | undefined,
		finish = "regular",
		text = "text",
	) {
		return {
			print_id: printId,
			print_language: "en",
			rarity,
			product: { release_date: date },
			faces: [
				{
					face_id: printId,
					face_language: "en",
					layout_position: 10,
					finish_type: finish,
					printed_rules_text: text,
				},
			],
		} satisfies CardVaultCardPrint;
	}

	it("prefers a standard print over a newer promo", () => {
		const prints = [
			print("FAB515-CF", "promo-marvel", "2026-10-03", "cold-foil"),
			print("AMA008", "common", "2026-09-18"),
		];
		expect(pickDefaultPrint(prints, NOW)?.print.print_id).toBe("AMA008");
	});

	it("breaks a same-day tie the same way in any order", () => {
		const a = print("DTD005", "majestic", "2023-07-14");
		const b = print("DTD005-MV", "marvel", "2023-07-14", "cold-foil");
		const c = print("DTD005-RF", "majestic", "2023-07-14", "rainbow-foil");
		for (const order of [
			[a, b, c],
			[c, b, a],
			[b, c, a],
		]) {
			expect(pickDefaultPrint(order, NOW)?.print.print_id).toBe("DTD005");
		}
	});

	it("falls back to a promo when it is the only English print", () => {
		expect(
			pickDefaultPrint([print("LSS011-CF", "promo", "2023-01-01", "cold-foil")], NOW)?.print
				.print_id,
		).toBe("LSS011-CF");
	});

	it("skips a future-dated print and reports first_english when nothing is released", () => {
		const future = print("HER167-MV", "marvel", "2027-08-07", "cold-foil");
		const old = print("HER001", "common", "2024-01-01");
		expect(pickDefaultPrint([future, old], NOW)?.print.print_id).toBe("HER001");
		expect(pickDefaultPrint([future], NOW)).toMatchObject({ selection: "first_english" });
	});
});
