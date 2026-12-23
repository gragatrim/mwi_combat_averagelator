import type { GameData, TalismanItemConfig, TalismanLineConfig, TalismanTypeHrid } from "../engine/types";

interface ExportedTalisman {
  id?: number | string;
  slotIndex?: number;
  talismanTypeHrid?: string;
  typeHrid?: string;
  modifiers?: unknown;
  lines?: unknown;
}

/** Loadout slots are one-based and reference the character's talismans by ID.
 * An empty loadout must not inherit whatever happens to be worn at export time. */
export function parseLoadoutTalismans(
  inventory: unknown,
  slotIds: unknown,
  type: TalismanTypeHrid,
  gameData: GameData
): TalismanItemConfig[] {
  if (!Array.isArray(inventory) || !slotIds || typeof slotIds !== "object") return [];
  const ids = slotIds as Record<string, unknown>;
  const byId = new Map(inventory.filter(t => t?.id).map(t => [String(t.id), t]));
  const slots = Array.from({ length: gameData.talismanInfo?.maxSlotCount ?? 3 }, (_, i) => {
    const id = String(ids[i + 1] ?? 0);
    const talisman = byId.get(id);
    byId.delete(id);
    return talisman && { ...talisman, slotIndex: i + 1 };
  });
  return parseSlottedTalismans(slots, type, gameData);
}

/** Read native modifiers or the simulator's simplified lines. Slot zero is
 * inventory. Preserve empty slots so a smaller belt cannot activate a later slot. */
export function parseSlottedTalismans(
  raw: unknown,
  type: TalismanTypeHrid,
  gameData?: GameData,
  requireSlot = false
): TalismanItemConfig[] {
  if (!Array.isArray(raw)) return [];
  const result: TalismanItemConfig[] = [];
  const maxSlots = gameData?.talismanInfo?.maxSlotCount ?? 3;
  const maxGrade = gameData?.talismanInfo?.maxGrade ?? 6;
  const maxLines = gameData?.talismanInfo?.maxModifierCount ?? 4;
  for (const [i, t] of (raw as ExportedTalisman[]).entries()) {
    if (!t || (t.talismanTypeHrid ?? t.typeHrid ?? type) !== type) continue;
    const slot = Number(t.slotIndex ?? (requireSlot ? 0 : i + 1));
    if (!Number.isInteger(slot) || slot < 1 || slot > maxSlots) continue;
    const mods = t.modifiers ?? t.lines;
    if (!Array.isArray(mods)) continue;
    const lines: TalismanLineConfig[] = [];
    for (const m of mods.slice(0, maxLines)) {
      const modifierHrid = m?.hrid ?? m?.modifierHrid;
      const grade = Number(m?.grade);
      if (typeof modifierHrid !== "string" || !Number.isInteger(grade) || grade < 1 || grade > maxGrade) continue;
      if (gameData && gameData.talismanModifierDetailMap?.[modifierHrid]?.talismanTypeHrid !== type) continue;
      lines.push({ modifierHrid, grade });
    }
    if (!lines.length) continue;
    while (result.length < slot) result.push({ typeHrid: type, lines: [] });
    result[slot - 1].lines = lines;
  }
  return result;
}
