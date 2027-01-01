import type { McpServer } from "@modelcontextprotocol/server";
import { z } from "zod";
import { CARDVAULT_WEB_BASE, fetchCardById, logAxiosError } from "../cardvault/client";
import type { CardVaultCardPrint } from "../cardvault/types";
import { logger } from "../logger";
import {
	CONTRACT_VERSION,
	type CardDetail,
	CardDetailOutputSchema,
	UNTRUSTED_OUTPUT_NOTE,
} from "../schemas";
import {
	asOptionalString,
	asStringOrEmpty,
	buildVariants,
	faceLanguage,
	findFaceByLanguage,
	isUnreleasedPrint,
	pickDefaultPrint,
	pickPrimaryFace,
	resolveCoreLink,
} from "../transform";

export function registerGetCardDetailTool(server: McpServer): void {
	server.registerTool(
		"get_card_detail",
		{
			title: "Get Card Detail",
			description: `Get detailed information about a specific card including non-English text.

Inputs:
- cardId (required): The Flesh and Blood card identifier (for example, sleep-dart-3; not CRU134).
- printId (optional): Specify when you need a particular variant or language (for example, JA_WTR001).

This tool provides:
- Printed card data in English and other languages (when available)
- Selected face printed text (selectedPrintedText), language and source URL
- Functional text of the selected face as recorded upstream (selectedFunctionalText); it can differ from the printed text when a card has errata, and it is not independently verified
- Card attributes (pitch, power, defense, cost) of the selected face only
- Publication details (set, rarity, artist)
- All available card variations

Recommended flow:
1. Use search_fab_cards to discover the correct cardId.
2. Call get_fab_card_prints with that cardId to confirm available printId values and languages.
3. Provide both identifiers here when you need a specific print variant (especially for non-English cards).

Notes:
- When printId is omitted, the tool uses the upstream default print if one is flagged and not dated in the future, otherwise an English print that is already released, preferring one with rules text, then a standard (non-promo) print, then the latest release. A promo can therefore be chosen when it is the only released English print with rules text; rarity tells. printSelection reports how the print was chosen; pass printId whenever a specific print matters.
- selectedReleaseDate is the upstream release date of the selected print. selectedPrintUnreleased is true when that date is in the future, whether the print was requested or chosen. Without an eligible upstream default, an unreleased print is chosen only when the card has no English print that is released or undated; English comes ahead of release status there, so it is chosen even if a print in another language is already released. An absent selectedPrintUnreleased or selectedReleaseDate does not prove the print is released, and neither says anything about tournament legality.
- If the requested card or print combination does not exist, the tool returns an error message.
- The en* and ja* fields are the printed data of an English or Japanese face showing the same side of the card as the selected face, which can be the selected face itself. A face with rules text is preferred when one exists; the selected print comes first, then a print that is not dated in the future. They are omitted when no print in that language shows that side or when the metadata cannot tie the faces together, so their absence does not prove the card has no print in that language. enTextPrintId and jaTextPrintId name the print enText and jaText were read from, which can differ from printId and can be unreleased even when the selected print is not; they are omitted when the text or the print id is.
- pitch, cost, power and defense are the printed value of the selected face, or else the value of its core. selectedCoreMatch says how the face was tied to its core: id, position, single_core, same_name_sibling, or none. id is a link stated upstream; position is the server matching the positions upstream gives for the face and the core; single_core (the record has one core and the face is alone on its print) and same_name_sibling (an alternate-art face repeating the name of a face tied to the only core) are inferences. With none, the functional text and any attribute the face does not print are absent because the data was not enough to tell, not because the face lacks the value; printed values are still reported.
- contractVersion identifies the shape of the tool outputs (date of the last field change, with a .N suffix for a later change on the same day). It is not a rules version, a card data date, a legality date or a commit id.
- In variants, language is the face language, or else the print language; "UND" means upstream recorded neither, and English is not presumed.
- upstreamLegality is the current upstream state per format, with no effective date. "banned" can also mean a benched hero, the reason field does not explain the cause, and upstreamUpdatedAt is not a legality date. Confirm against the official Card Legality Policy.
- An empty upstreamRulingsErrata does not prove that the card has no errata.

${UNTRUSTED_OUTPUT_NOTE}`,
			inputSchema: z.object({
				cardId: z.string().min(1).max(200),
				printId: z.string().min(1).max(200).optional(),
			}),
			outputSchema: CardDetailOutputSchema,
		},
		async ({ cardId, printId }: { cardId: string; printId?: string }) => {
			try {
				logger.info(
					{
						tool: "get_card_detail",
						action: "detail_start",
						cardId,
						printId: printId ?? null,
					},
					"Card detail retrieval started",
				);

				const card = await fetchCardById(cardId);
				if (!card) {
					return {
						content: [
							{
								type: "text" as const,
								text: `Error: No card found matching cardId='${cardId}'`,
							},
						],
						isError: true,
					};
				}

				const resolvedCardId = asOptionalString(card.card_id) ?? cardId;
				const cardPrints = card.card_prints ?? [];
				if (cardPrints.length === 0) {
					return {
						content: [
							{
								type: "text" as const,
								text: `Error: No prints available for cardId='${resolvedCardId}'`,
							},
						],
						isError: true,
					};
				}

				let selectedPrint: CardVaultCardPrint | undefined;
				let preferredFaceId: string | undefined;
				let printSelection: CardDetail["printSelection"] = "requested_print";

				if (printId) {
					selectedPrint = cardPrints.find(
						(cardPrint) => asOptionalString(cardPrint.print_id) === printId,
					);
					if (!selectedPrint) {
						selectedPrint = cardPrints.find((cardPrint) =>
							(cardPrint.faces ?? []).some(
								(face) => asOptionalString(face.face_id) === printId,
							),
						);
						preferredFaceId = printId;
						printSelection = "requested_face";
					}

					if (!selectedPrint) {
						return {
							content: [
								{
									type: "text" as const,
									text: `Error: printId='${printId}' does not exist for cardId='${resolvedCardId}'`,
								},
							],
							isError: true,
						};
					}
				} else {
					const defaultPrint = pickDefaultPrint(cardPrints);
					selectedPrint = defaultPrint?.print ?? cardPrints[0];
					printSelection = defaultPrint?.selection ?? "first_listed";
				}

				const selectedFace = pickPrimaryFace(
					selectedPrint.faces,
					preferredFaceId ?? printId,
				);
				const selectedCoreLink = resolveCoreLink(
					card.cores,
					selectedFace,
					selectedPrint.faces,
				);
				const selectedCore = selectedCoreLink?.core;
				const selection = { print: selectedPrint, face: selectedFace, core: selectedCore };
				const english = findFaceByLanguage(cardPrints, "en", card.cores, selection);
				const japanese = findFaceByLanguage(cardPrints, "ja", card.cores, selection);
				const englishFace = english?.face;
				const japaneseFace = japanese?.face;

				const resolvedPrintId = asOptionalString(selectedPrint.print_id) ?? printId ?? "";

				const cardDetail: CardDetail = {
					upstreamCores: card.cores?.map((core) => ({
						name: core.name,
						layoutPosition: core.layout_position,
						textbox: core.textbox,
						typebox: core.typebox,
						pitch: core.pitch,
						cost: core.cost,
						power: core.power,
						defense: core.defense,
						life: core.life,
						intellect: core.intellect,
					})),
					upstreamLegality: card.card_legality,
					upstreamRulingsErrata: card.rulings_errata,
					upstreamUpdatedAt: card.updated_at,
					apiRecordKeys: Object.keys(card).sort(),
					apiCoreKeys: Object.keys(card.cores?.[0] ?? {}).sort(),
					apiPrintKeys: Object.keys(selectedPrint).sort(),
					apiFaceKeys: Object.keys(selectedFace ?? {}).sort(),
					selectedPrintedText: asOptionalString(selectedFace?.printed_rules_text),
					selectedPrintedLanguage: faceLanguage(selectedFace, selectedPrint),
					selectedFaceId: asOptionalString(selectedFace?.face_id),
					selectedFunctionalText: asOptionalString(selectedCore?.textbox),
					printSelection,
					contractVersion: CONTRACT_VERSION,
					selectedCoreMatch: selectedCoreLink?.match ?? "none",
					selectedReleaseDate: asOptionalString(selectedPrint.product?.release_date),
					selectedPrintUnreleased: isUnreleasedPrint(selectedPrint) ? true : undefined,
					enTextPrintId: asOptionalString(englishFace?.printed_rules_text)
						? english?.printId
						: undefined,
					jaTextPrintId: asOptionalString(japaneseFace?.printed_rules_text)
						? japanese?.printId
						: undefined,
					sourceUrl: `${CARDVAULT_WEB_BASE}/card/${encodeURIComponent(
						resolvedCardId,
					)}/${encodeURIComponent(resolvedPrintId)}`,
					retrievedAt: new Date().toISOString(),
					functionalTextVerified: false,
					cardId: resolvedCardId,
					printId: resolvedPrintId,
					imageUrl: asStringOrEmpty(selectedFace?.image?.normal),
					enName: asOptionalString(englishFace?.printed_name),
					enText: asOptionalString(englishFace?.printed_rules_text),
					enTypebox: asOptionalString(englishFace?.printed_typebox),
					jaName: asOptionalString(japaneseFace?.printed_name),
					jaText: asOptionalString(japaneseFace?.printed_rules_text),
					jaTypebox: asOptionalString(japaneseFace?.printed_typebox),
					pitch:
						asOptionalString(selectedFace?.printed_pitch) ??
						asOptionalString(selectedCore?.pitch),
					cost:
						asOptionalString(selectedFace?.printed_cost) ??
						asOptionalString(selectedCore?.cost),
					power:
						asOptionalString(selectedFace?.printed_power) ??
						asOptionalString(selectedCore?.power),
					defense:
						asOptionalString(selectedFace?.printed_defense) ??
						asOptionalString(selectedCore?.defense),
					set:
						asOptionalString(selectedPrint.print_set?.set_name) ??
						asOptionalString(selectedPrint.product?.product_name),
					rarity: asOptionalString(selectedPrint.rarity),
					artist: asOptionalString(selectedFace?.printed_artist),
					variants: buildVariants(resolvedCardId, cardPrints),
				};

				return {
					content: [
						{
							type: "text" as const,
							text: JSON.stringify(cardDetail, null, 2),
						},
					],
					structuredContent: cardDetail,
				};
			} catch (error) {
				const errorMessage =
					error instanceof Error ? error.message : "Unknown error occurred";
				logger.error(
					{
						tool: "get_card_detail",
						action: "error",
						error: errorMessage,
						cardId,
						printId: printId ?? null,
					},
					"Error while retrieving card detail",
				);
				logAxiosError("get_card_detail", error);
				if (error instanceof Error) {
					logger.error(
						{
							tool: "get_card_detail",
							action: "error_stack",
							stack: error.stack,
						},
						"Error stack trace",
					);
				}
				return {
					content: [
						{
							type: "text" as const,
							text: `Error: A problem occurred while retrieving card detail - ${errorMessage}`,
						},
					],
					isError: true,
				};
			}
		},
	);
}
