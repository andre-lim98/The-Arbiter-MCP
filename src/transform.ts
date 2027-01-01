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

// "UND" (undetermined) stands for a language upstream did not record: it is never presumed.
export const UNDETERMINED_LANGUAGE = "UND";

export function normalizeLanguageCode(code: string | null | undefined): string {
	return (asOptionalString(code) ?? UNDETERMINED_LANGUAGE).toUpperCase();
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

function hasRulesText(face: CardVaultFace | undefined): boolean {
	return asOptionalString(face?.printed_rules_text) !== undefined;
}

// Resolves the functional record (core) of a face. An explicit link wins, then a position
// match. The only core of a record is accepted without either (single_core) just for a face
// that is alone on its print: with another face on the print, the core may be that face's.
// siblingFaces are the faces of the same print: an alternate-art back that repeats the
// name of a linked face is the same card and shares its core (same_name_sibling).
// single_core and same_name_sibling are inferences, not links stated upstream.
export type CoreMatch = "id" | "position" | "single_core" | "same_name_sibling";

export interface CoreLink {
	core: CardVaultCore;
	match: CoreMatch;
}

export function resolveCoreForFace(
	cores: CardVaultCore[] | undefined,
	face: CardVaultFace | undefined,
	siblingFaces: CardVaultFace[] = [],
): CardVaultCore | undefined {
	return resolveCoreLink(cores, face, siblingFaces)?.core;
}

// Same resolution as resolveCoreForFace, reporting which evidence tied the face to the core.
export function resolveCoreLink(
	cores: CardVaultCore[] | undefined,
	face: CardVaultFace | undefined,
	siblingFaces: CardVaultFace[] = [],
): CoreLink | undefined {
	const resolvedCores = cores ?? [];
	if (resolvedCores.length === 0 || !face) {
		return undefined;
	}

	const atFacePosition = (core: CardVaultCore): boolean =>
		typeof face.layout_position === "number" && core.layout_position === face.layout_position;

	const coreId = asOptionalString(face.core);
	if (coreId) {
		const linked = resolvedCores.filter((core) => asOptionalString(core.id) === coreId);
		if (linked.length === 1) {
			return { core: linked[0], match: "id" };
		}
		if (linked.length > 1) {
			const narrowed = linked.filter(atFacePosition);
			return narrowed.length === 1 ? { core: narrowed[0], match: "id" } : undefined;
		}
	}

	// The face names a core that is not in the record: a core with another id is not a match.
	const candidates = coreId
		? resolvedCores.filter((core) => asOptionalString(core.id) === undefined)
		: resolvedCores;

	const positioned = candidates.filter(atFacePosition);
	if (positioned.length === 1) {
		return { core: positioned[0], match: "position" };
	}
	if (resolvedCores.length !== 1 || candidates.length !== 1) {
		return undefined;
	}

	const onlyCore = candidates[0];
	const positionsDisagree =
		typeof face.layout_position === "number" &&
		typeof onlyCore.layout_position === "number" &&
		face.layout_position !== onlyCore.layout_position;
	const sharesPrint = siblingFaces.some((sibling) => sibling !== face);
	if (!positionsDisagree && !sharesPrint) {
		return { core: onlyCore, match: "single_core" };
	}

	// The position contradicts the core, or another face on the print may own it. Only a
	// sibling with the same name that is itself tied to the core settles it: by naming the
	// core, or by sitting at the core's position. A sibling that names another record is not
	// tied to this one, unless this one has no id for it to name.
	const faceName = asOptionalString(face.printed_name);
	const onlyCoreId = asOptionalString(onlyCore.id);
	const tiedToOnlyCore = (sibling: CardVaultFace): boolean => {
		const siblingCoreId = asOptionalString(sibling.core);
		if (onlyCoreId !== undefined && siblingCoreId !== undefined) {
			return siblingCoreId === onlyCoreId;
		}
		return (
			typeof sibling.layout_position === "number" &&
			sibling.layout_position === onlyCore.layout_position
		);
	};
	const sameCardSibling = siblingFaces.some(
		(sibling) =>
			sibling !== face &&
			faceName !== undefined &&
			asOptionalString(sibling.printed_name) === faceName &&
			tiedToOnlyCore(sibling),
	);
	return sameCardSibling ? { core: onlyCore, match: "same_name_sibling" } : undefined;
}

export interface FaceSelection {
	print?: CardVaultCardPrint;
	face?: CardVaultFace;
	core?: CardVaultCore;
}

// Finds the face that shows, in the given language, the same side of the card as the selected
// face, which may be the selected face itself. A face is accepted only on evidence that it is
// the same side: the same declared core id, the same resolved core, or the same position when
// the cores cannot settle it. Two different core links are never the same side, whatever the
// positions say, and neither are two faces that resolve to two different cores. Without a
// selected face there is no side to match, so a face is accepted only on a single-sided card.
// Among the accepted faces one with rules text is preferred; then a face of the selected
// print, a face of a print that is not dated in the future, and upstream order.
export function findFaceByLanguage(
	cardPrints: CardVaultCardPrint[],
	languageCode: string,
	cores: CardVaultCore[] | undefined = undefined,
	selected: FaceSelection = {},
	now: number = Date.now(),
): LocatedFace | undefined {
	const normalizedLanguageCode = languageCode.toLowerCase();

	// With at most one core and no print showing two faces, nothing suggests a second side.
	const singleSided =
		(cores ?? []).length <= 1 &&
		cardPrints.every((cardPrint) => (cardPrint.faces ?? []).length <= 1);

	const sameSide = (face: CardVaultFace, cardPrint: CardVaultCardPrint): boolean => {
		if (!selected.face) {
			return singleSided;
		}
		if (face === selected.face) {
			return true;
		}
		const selectedCoreId = asOptionalString(selected.face.core);
		const faceCoreId = asOptionalString(face.core);
		if (selectedCoreId && faceCoreId) {
			if (selectedCoreId !== faceCoreId) {
				return false;
			}
			// Both faces name the same record. That settles it when the record lists the id
			// once. Listed twice, the position has to tell the cores apart, below. Not listed
			// at all, the shared id still counts unless each face resolves, by its position,
			// to a different core: then the data contradicts itself and nothing is matched.
			const declared = (cores ?? []).filter(
				(core) => asOptionalString(core.id) === selectedCoreId,
			).length;
			if (declared === 1) {
				return true;
			}
			if (declared === 0) {
				const core = resolveCoreForFace(cores, face, cardPrint.faces);
				return !(selected.core && core && core !== selected.core);
			}
		}
		if (selected.core) {
			const core = resolveCoreForFace(cores, face, cardPrint.faces);
			if (core) {
				return core === selected.core;
			}
		}
		if (
			typeof face.layout_position === "number" &&
			typeof selected.face.layout_position === "number"
		) {
			return face.layout_position === selected.face.layout_position;
		}
		return singleSided;
	};

	const orderedPrints = selected.print
		? [selected.print, ...cardPrints.filter((cardPrint) => cardPrint !== selected.print)]
		: cardPrints;

	interface Match extends LocatedFace {
		fromSelectedPrint: boolean;
		unreleased: boolean;
	}
	const matches: Match[] = [];
	for (const cardPrint of orderedPrints) {
		const faces = cardPrint.faces ?? [];
		const orderedFaces =
			selected.face && faces.includes(selected.face)
				? [selected.face, ...faces.filter((face) => face !== selected.face)]
				: faces;
		for (const face of orderedFaces) {
			if (
				faceLanguage(face, cardPrint) === normalizedLanguageCode &&
				sameSide(face, cardPrint)
			) {
				matches.push({
					face,
					printId: asOptionalString(cardPrint.print_id),
					fromSelectedPrint: cardPrint === selected.print,
					unreleased: isUnreleasedPrint(cardPrint, now),
				});
			}
		}
	}

	const preferred = (candidates: Match[]): Match | undefined =>
		candidates.find((match) => match.fromSelectedPrint) ??
		candidates.find((match) => !match.unreleased) ??
		candidates[0];
	const located =
		preferred(matches.filter((match) => hasRulesText(match.face))) ?? preferred(matches);
	return located ? { face: located.face, printId: located.printId } : undefined;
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

// A print is unreleased only when it carries a release date that is still in the future.
// A print without a usable date is not treated as unreleased.
export function isUnreleasedPrint(
	cardPrint: CardVaultCardPrint,
	now: number = Date.now(),
): boolean {
	const time = releaseTime(cardPrint);
	return time !== undefined && time > now;
}

// Promo, marvel and gold printings often drop reminder text and are not what most players hold.
const SPECIAL_RARITY = /promo|marvel|gold/i;

function isStandardPrint(cardPrint: CardVaultCardPrint): boolean {
	const rarity = asOptionalString(cardPrint.rarity);
	return rarity === undefined || !SPECIAL_RARITY.test(rarity);
}

function isRegularFinish(cardPrint: CardVaultCardPrint): boolean {
	const finish = asOptionalString(pickPrimaryFace(cardPrint.faces)?.finish_type);
	return finish === undefined || finish === "regular";
}

// Picks the print to use when the caller did not ask for one. The upstream flag wins unless
// that print is dated in the future. Otherwise English prints already released are ranked by:
// rules text present, standard rarity, latest release, regular finish, then print id, so the
// result does not depend on the order in which upstream lists the prints. English is kept
// ahead of release status on purpose: when every English print is dated in the future, one of
// them is returned (first_english) even if a print in another language is already released,
// because a default in another language is what this function exists to avoid. The caller
// flags it as unreleased. A print without a usable date is not known to be released.
export function pickDefaultPrint(
	cardPrints: CardVaultCardPrint[],
	now: number = Date.now(),
): { print: CardVaultCardPrint; selection: DefaultPrintSelection } | undefined {
	if (cardPrints.length === 0) {
		return undefined;
	}

	const upstreamDefault = cardPrints.find(
		(cardPrint) => cardPrint.is_default === true && !isUnreleasedPrint(cardPrint, now),
	);
	if (upstreamDefault) {
		return { print: upstreamDefault, selection: "upstream_default" };
	}

	const englishPrints = cardPrints.filter(isEnglishPrint);
	const rank = (cardPrint: CardVaultCardPrint) => ({
		text: hasRulesText(pickPrimaryFace(cardPrint.faces)) ? 1 : 0,
		standard: isStandardPrint(cardPrint) ? 1 : 0,
		time: releaseTime(cardPrint) ?? Number.NEGATIVE_INFINITY,
		regular: isRegularFinish(cardPrint) ? 1 : 0,
		id: asOptionalString(cardPrint.print_id) ?? "",
	});
	const released = englishPrints
		.map((cardPrint) => ({ cardPrint, key: rank(cardPrint) }))
		.filter((entry) => Number.isFinite(entry.key.time) && entry.key.time <= now)
		.sort(
			(left, right) =>
				right.key.text - left.key.text ||
				right.key.standard - left.key.standard ||
				right.key.time - left.key.time ||
				right.key.regular - left.key.regular ||
				(left.key.id < right.key.id ? -1 : left.key.id > right.key.id ? 1 : 0),
		);
	if (released.length > 0) {
		return { print: released[0].cardPrint, selection: "latest_english" };
	}
	// No English print has a usable past date. Prints not dated in the future come first,
	// then prints with rules text, in upstream order.
	const firstUsable = (prints: CardVaultCardPrint[]): CardVaultCardPrint => {
		const available = (cardPrint: CardVaultCardPrint) => !isUnreleasedPrint(cardPrint, now);
		const withText = (cardPrint: CardVaultCardPrint) =>
			hasRulesText(pickPrimaryFace(cardPrint.faces));
		return (
			prints.find((cardPrint) => available(cardPrint) && withText(cardPrint)) ??
			prints.find(available) ??
			prints.find(withText) ??
			prints[0]
		);
	};
	if (englishPrints.length > 0) {
		return { print: firstUsable(englishPrints), selection: "first_english" };
	}

	return { print: firstUsable(cardPrints), selection: "first_listed" };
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

			const language = normalizeLanguageCode(faceLanguage(face, cardPrint));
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
