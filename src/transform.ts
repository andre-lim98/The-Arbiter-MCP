import { CARDVAULT_WEB_BASE } from "./cardvault/client";
import type { CardVaultCardPrint, CardVaultCore, CardVaultFace } from "./cardvault/types";
import type { CardDetail } from "./schemas";

export function asOptionalString(value: unknown): string | undefined {
	if (value === null || value === undefined) {
		return undefined;
	}

	const stringValue = String(value).trim();
	return stringValue.length > 0 ? stringValue : undefined;
}

export function asStringOrEmpty(value: unknown): string {
	return asOptionalString(value) ?? "";
}

export function formatLabel(value: string): string {
	return value
		.split(/[-_\s]+/)
		.filter((word) => word.length > 0)
		.map((word) => word.charAt(0).toUpperCase() + word.slice(1))
		.join(" ");
}

export function normalizeLanguageCode(code: string | null | undefined): string {
	return (asOptionalString(code) ?? "en").toUpperCase();
}

export function pickPrimaryFace(
	faces: CardVaultFace[] | undefined,
	preferredFaceId?: string,
): CardVaultFace | undefined {
	const resolvedFaces = faces ?? [];

	if (preferredFaceId) {
		const matchedFace = resolvedFaces.find(
			(face) => asOptionalString(face.face_id) === preferredFaceId,
		);
		if (matchedFace) {
			return matchedFace;
		}
	}

	if (resolvedFaces.length === 0) {
		return undefined;
	}

	const sortedFaces = [...resolvedFaces].sort((left, right) => {
		const leftPosition =
			typeof left.layout_position === "number"
				? left.layout_position
				: Number.MAX_SAFE_INTEGER;
		const rightPosition =
			typeof right.layout_position === "number"
				? right.layout_position
				: Number.MAX_SAFE_INTEGER;
		return leftPosition - rightPosition;
	});

	return sortedFaces[0];
}

export function faceLanguage(
	face: CardVaultFace | undefined,
	cardPrint: CardVaultCardPrint | undefined,
): string | undefined {
	return (
		asOptionalString(face?.face_language) ?? asOptionalString(cardPrint?.print_language)
	)?.toLowerCase();
}

export interface LocatedFace {
	face: CardVaultFace;
	printId: string | undefined;
}

// Prefers the selected face, then the selected print, before falling back to other prints,
// so language-specific text is not silently taken from a different printing.
export function findFaceByLanguage(
	cardPrints: CardVaultCardPrint[],
	languageCode: string,
	selectedPrint?: CardVaultCardPrint,
	selectedFace?: CardVaultFace,
): LocatedFace | undefined {
	const normalizedLanguageCode = languageCode.toLowerCase();

	if (selectedFace && faceLanguage(selectedFace, selectedPrint) === normalizedLanguageCode) {
		return { face: selectedFace, printId: asOptionalString(selectedPrint?.print_id) };
	}

	const orderedPrints = selectedPrint
		? [selectedPrint, ...cardPrints.filter((cardPrint) => cardPrint !== selectedPrint)]
		: cardPrints;

	for (const cardPrint of orderedPrints) {
		for (const face of cardPrint.faces ?? []) {
			if (faceLanguage(face, cardPrint) === normalizedLanguageCode) {
				return { face, printId: asOptionalString(cardPrint.print_id) };
			}
		}
	}

	return undefined;
}

// Resolves the functional record (core) of a face. Never guesses across faces: when a card
// has several cores and none can be tied to the face, no core is returned.
export function resolveCoreForFace(
	cores: CardVaultCore[] | undefined,
	face: CardVaultFace | undefined,
): CardVaultCore | undefined {
	const resolvedCores = cores ?? [];
	if (resolvedCores.length === 0 || !face) {
		return undefined;
	}

	const coreId = asOptionalString(face.core);
	if (coreId) {
		const linkedCore = resolvedCores.find((core) => asOptionalString(core.id) === coreId);
		if (linkedCore) {
			return linkedCore;
		}
	}

	if (typeof face.layout_position === "number") {
		const samePosition = resolvedCores.filter(
			(core) => core.layout_position === face.layout_position,
		);
		if (samePosition.length === 1) {
			return samePosition[0];
		}
	}

	return resolvedCores.length === 1 ? resolvedCores[0] : undefined;
}

export type DefaultPrintSelection =
	| "upstream_default"
	| "latest_english"
	| "first_english"
	| "first_listed";

function isEnglishPrint(cardPrint: CardVaultCardPrint): boolean {
	const printLanguage = asOptionalString(cardPrint.print_language)?.toLowerCase();
	if (printLanguage) {
		return printLanguage === "en";
	}
	return (cardPrint.faces ?? []).some(
		(face) => asOptionalString(face.face_language)?.toLowerCase() === "en",
	);
}

function releaseTime(cardPrint: CardVaultCardPrint): number | undefined {
	const releaseDate = asOptionalString(cardPrint.product?.release_date);
	if (!releaseDate) {
		return undefined;
	}
	const time = Date.parse(releaseDate);
	return Number.isNaN(time) ? undefined : time;
}

function hasPrintedRulesText(cardPrint: CardVaultCardPrint): boolean {
	return asOptionalString(pickPrimaryFace(cardPrint.faces)?.printed_rules_text) !== undefined;
}

// Picks the print to use when the caller did not ask for one. The upstream flag wins when
// present; otherwise the most recently released English print, so a foreign-language or
// first-edition print is not returned just because it is listed first. Textless prints
// (prize cards) are skipped while another English print carries rules text.
export function pickDefaultPrint(
	cardPrints: CardVaultCardPrint[],
	now: number = Date.now(),
): { print: CardVaultCardPrint; selection: DefaultPrintSelection } | undefined {
	if (cardPrints.length === 0) {
		return undefined;
	}

	const upstreamDefault = cardPrints.find((cardPrint) => cardPrint.is_default === true);
	if (upstreamDefault) {
		return { print: upstreamDefault, selection: "upstream_default" };
	}

	const allEnglishPrints = cardPrints.filter(isEnglishPrint);
	const englishPrintsWithText = allEnglishPrints.filter(hasPrintedRulesText);
	const englishPrints =
		englishPrintsWithText.length > 0 ? englishPrintsWithText : allEnglishPrints;
	let latest: CardVaultCardPrint | undefined;
	let latestTime = Number.NEGATIVE_INFINITY;
	for (const cardPrint of englishPrints) {
		const time = releaseTime(cardPrint);
		if (time !== undefined && time <= now && time > latestTime) {
			latest = cardPrint;
			latestTime = time;
		}
	}
	if (latest) {
		return { print: latest, selection: "latest_english" };
	}
	if (englishPrints.length > 0) {
		return { print: englishPrints[0], selection: "first_english" };
	}

	return { print: cardPrints[0], selection: "first_listed" };
}

export function asStringRecord(value: unknown): Record<string, string> | undefined {
	if (typeof value !== "object" || value === null || Array.isArray(value)) {
		return undefined;
	}

	const entries: Array<[string, string]> = [];
	for (const [key, entryValue] of Object.entries(value)) {
		const stringValue = asOptionalString(entryValue);
		if (stringValue) {
			entries.push([key, stringValue]);
		}
	}

	return entries.length > 0 ? Object.fromEntries(entries) : undefined;
}

export function buildVariants(
	cardId: string,
	cardPrints: CardVaultCardPrint[],
): CardDetail["variants"] {
	type CardVariant = NonNullable<CardDetail["variants"]>[number];
	const variants = new Map<string, CardVariant>();

	for (const cardPrint of cardPrints) {
		const printId = asOptionalString(cardPrint.print_id);
		const faces = cardPrint.faces ?? [];
		for (const face of faces) {
			const variantPrintId = asOptionalString(face.face_id) ?? printId;
			if (!variantPrintId || variants.has(variantPrintId)) {
				continue;
			}

			const language = normalizeLanguageCode(face.face_language ?? cardPrint.print_language);
			const setName =
				asOptionalString(cardPrint.product?.product_name) ??
				asOptionalString(cardPrint.print_set?.set_name) ??
				"";
			const finishType = asOptionalString(face.finish_type) ?? "regular";

			variants.set(variantPrintId, {
				printId: variantPrintId,
				language,
				setName,
				finishType,
				url: `${CARDVAULT_WEB_BASE}/card/${encodeURIComponent(cardId)}/${encodeURIComponent(
					printId ?? variantPrintId,
				)}`,
			});
		}
	}

	return Array.from(variants.values());
}

export function parsePageNumberFromUrl(urlText: string | null): number | undefined {
	const resolvedUrlText = asOptionalString(urlText);
	if (!resolvedUrlText) {
		return undefined;
	}

	try {
		const url = new URL(resolvedUrlText);
		const pageParam = asOptionalString(url.searchParams.get("page"));
		if (!pageParam) {
			return undefined;
		}

		const parsedPage = Number.parseInt(pageParam, 10);
		return Number.isFinite(parsedPage) && parsedPage > 0 ? parsedPage : undefined;
	} catch {
		return undefined;
	}
}
