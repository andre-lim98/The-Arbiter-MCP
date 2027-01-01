/**
 * Regression tests for three cases found by inspection after the fourth commit of this
 * branch: a face language that is present but blank, an alternate-art face whose sibling is
 * tied to the only core by position alone, and two faces that name the same core id, missing
 * from the record, while their positions resolve to two different cores. All fixtures are
 * synthetic: none of these shapes occurs in the 63 public records surveyed on 2026-12-30.
 */
import { describe, expect, it } from "vitest";
import type { CardVaultCardPrint, CardVaultCore, CardVaultFace } from "../src/cardvault/types";
import {
	buildVariants,
	faceLanguage,
	findFaceByLanguage,
	resolveCoreForFace,
	resolveCoreLink,
} from "../src/transform";

const NOW = Date.parse("2026-12-31T00:00:00Z");

describe("variants read the language the way the selected face does", () => {
	const variantLanguage = (face: CardVaultFace, print: CardVaultCardPrint) =>
		buildVariants("card", [{ ...print, faces: [face] }])?.[0].language;

	it("falls back to the print when the face language is blank", () => {
		const print: CardVaultCardPrint = { print_id: "P1", print_language: "fr" };
		for (const blank of ["", "   "]) {
			const face: CardVaultFace = { face_id: "P1", face_language: blank };
			expect(variantLanguage(face, print)).toBe("FR");
			expect(faceLanguage(face, print)).toBe("fr");
		}
	});

	it("keeps the face language ahead of the print language", () => {
		const print: CardVaultCardPrint = { print_id: "P1", print_language: "fr" };
		expect(variantLanguage({ face_id: "P1", face_language: " ja " }, print)).toBe("JA");
	});

	it("reports UND, not English, when both are blank", () => {
		const print: CardVaultCardPrint = { print_id: "P1", print_language: " " };
		const face: CardVaultFace = { face_id: "P1", face_language: "" };
		expect(variantLanguage(face, print)).toBe("UND");
		expect(faceLanguage(face, print)).toBeUndefined();
	});
});

describe("a sibling at the only core's position ties an alternate-art face to it", () => {
	const core: CardVaultCore = {
		id: "C",
		name: "Hero",
		layout_position: 10,
		textbox: "Hero text",
	};
	const front: CardVaultFace = { face_id: "F", printed_name: "Hero", layout_position: 10 };
	const back: CardVaultFace = { face_id: "B", printed_name: "Hero", layout_position: 20 };

	it("shares the core when the same-name sibling sits at the core's position", () => {
		expect(resolveCoreLink([core], front, [front, back])?.match).toBe("position");
		expect(resolveCoreLink([core], back, [front, back])?.match).toBe("same_name_sibling");
	});

	it("refuses a sibling that names another record", () => {
		const other: CardVaultFace = { ...front, core: "OTHER" };
		expect(resolveCoreLink([core], back, [other, back])).toBeUndefined();
	});

	it("refuses a sibling with no link and no position, or at another position", () => {
		const bare: CardVaultFace = { face_id: "F", printed_name: "Hero" };
		const elsewhere: CardVaultFace = { ...front, layout_position: 30 };
		expect(resolveCoreLink([core], back, [bare, back])).toBeUndefined();
		expect(resolveCoreLink([core], back, [elsewhere, back])).toBeUndefined();
	});

	it("refuses when the core has no position for the sibling to sit at", () => {
		const unplaced: CardVaultCore = { id: "C", name: "Hero", textbox: "Hero text" };
		expect(resolveCoreLink([unplaced], back, [front, back])).toBeUndefined();
	});

	it("still refuses a back with another name", () => {
		const otherName: CardVaultFace = {
			face_id: "B",
			printed_name: "Other",
			layout_position: 20,
		};
		expect(resolveCoreLink([core], otherName, [front, otherName])).toBeUndefined();
	});
});

describe("a shared core id does not override two different resolved cores", () => {
	const cores: CardVaultCore[] = [
		{ name: "Front", layout_position: 10 },
		{ name: "Back", layout_position: 20 },
	];
	const jaFront: CardVaultFace = {
		face_id: "JA_F",
		face_language: "ja",
		core: "X",
		layout_position: 10,
	};
	const enFront: CardVaultFace = {
		face_id: "EN_F",
		face_language: "en",
		core: "X",
		layout_position: 10,
		printed_name: "Front",
		printed_rules_text: "Front text",
	};
	const enBack: CardVaultFace = {
		face_id: "EN_B",
		face_language: "en",
		core: "X",
		layout_position: 20,
		printed_name: "Back",
		printed_rules_text: "Back text",
	};
	const ja: CardVaultCardPrint = { print_id: "JA", faces: [jaFront] };
	const locate = (prints: CardVaultCardPrint[], records: CardVaultCore[], face: CardVaultFace) =>
		findFaceByLanguage(
			prints,
			"en",
			records,
			{ print: ja, face, core: resolveCoreForFace(records, face, ja.faces) },
			NOW,
		);

	it("does not translate the front with a back that resolves to another core", () => {
		const en: CardVaultCardPrint = { print_id: "EN", faces: [enBack] };
		expect(locate([ja, en], cores, jaFront)).toBeUndefined();
	});

	it("picks the face that resolves to the selected core, whatever the order", () => {
		const en: CardVaultCardPrint = { print_id: "EN", faces: [enBack, enFront] };
		expect(locate([ja, en], cores, jaFront)?.face.printed_name).toBe("Front");
	});

	it("keeps the shared id as evidence when only one face resolves to a core", () => {
		const moved: CardVaultFace = { ...enFront, layout_position: 30 };
		const en: CardVaultCardPrint = { print_id: "EN", faces: [moved] };
		expect(locate([ja, en], [cores[0]], jaFront)?.face.printed_name).toBe("Front");
	});

	it("keeps the shared id as evidence when neither face resolves to a core", () => {
		const identified: CardVaultCore[] = [
			{ id: "F", name: "Front", layout_position: 10 },
			{ id: "B", name: "Back", layout_position: 20 },
		];
		const selected: CardVaultFace = { face_id: "JA_B", face_language: "ja", core: "X" };
		const back: CardVaultFace = { ...enBack, layout_position: undefined };
		const other: CardVaultFace = { ...enFront, core: "F", layout_position: undefined };
		const en: CardVaultCardPrint = { print_id: "EN", faces: [other, back] };
		expect(locate([ja, en], identified, selected)?.face.printed_name).toBe("Back");
	});
});
