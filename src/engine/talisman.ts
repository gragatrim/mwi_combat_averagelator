// =============================================================================
// Talisman & Belt System - Belt power scaling and combat/skilling talisman math
// =============================================================================

import type {
  GameData,
  TalismanModifierDetail,
  TalismanItemConfig,
  BeltAndTalismansConfig,
} from "./types";

const SPECIAL_GROUP = "/talisman_modifier_groups/special";
export const COMBAT_TALISMAN_SPECIALS = [
  "smite", "overkill", "echo", "shatter", "fortify", "consistency",
] as const;
const modeledSpecials = new Set(COMBAT_TALISMAN_SPECIALS.map(key => `/talisman_modifiers/${key}`));

/** Virtual template modifier hrids that dynamically resolve to the active weapon style or skill. */
export const VIRTUAL_COMBAT_STYLE_ACCURACY = "/talisman_modifiers/_active_style_accuracy";
export const VIRTUAL_COMBAT_STYLE_DAMAGE = "/talisman_modifiers/_active_style_damage";
export const VIRTUAL_SKILL_CHALLENGE_SUCCESS = "/talisman_modifiers/_active_skill_challenge_success";
export const VIRTUAL_SKILL_SPEED = "/talisman_modifiers/_active_skill_speed";
export const VIRTUAL_SKILL_EFFICIENCY = "/talisman_modifiers/_active_skill_efficiency";

function resolveModifierDetail(
  modifierHrid: string,
  talismanTypeHrid: "/talisman_types/combat" | "/talisman_types/skilling",
  gameData: GameData,
  context?: { combatStyleHrid?: string; skillName?: string }
): TalismanModifierDetail | undefined {
  const modMap = gameData.talismanModifierDetailMap;
  if (!modMap) return undefined;

  if (talismanTypeHrid === "/talisman_types/combat") {
    if (
      modifierHrid === VIRTUAL_COMBAT_STYLE_ACCURACY ||
      modifierHrid === VIRTUAL_COMBAT_STYLE_DAMAGE
    ) {
      const suffix =
        modifierHrid === VIRTUAL_COMBAT_STYLE_ACCURACY ? "accuracy" : "damage";
      const style = context?.combatStyleHrid ?? "";
      let prefix = "melee";
      if (style === "/combat_styles/ranged") prefix = "ranged";
      else if (style === "/combat_styles/magic") prefix = "magic";
      return modMap[`/talisman_modifiers/${prefix}_${suffix}`];
    }
  } else if (talismanTypeHrid === "/talisman_types/skilling") {
    const skill = context?.skillName?.toLowerCase();
    if (skill) {
      if (modifierHrid === VIRTUAL_SKILL_CHALLENGE_SUCCESS) {
        return modMap[`/talisman_modifiers/${skill}_challenge_success`];
      }
      if (modifierHrid === VIRTUAL_SKILL_SPEED) {
        return modMap[`/talisman_modifiers/${skill}_speed`];
      }
      if (modifierHrid === VIRTUAL_SKILL_EFFICIENCY) {
        // Enhancing has no efficiency modifier in game data — returns undefined cleanly.
        return modMap[`/talisman_modifiers/${skill}_efficiency`];
      }
    }
  }

  return modMap[modifierHrid];
}

export interface BeltInfo {
  hrid: string;
  name: string;
  enhancementLevel: number;
  slots: number;
  talismanPower: number;
}

export interface BeltItemSummary {
  hrid: string;
  name: string;
  slots: number;
  baseTalismanPower: number;
  enhTalismanPower: number;
  sortIndex: number;
}

/** Convert PascalCase talisman modifier key (e.g. "HpRegenPer10") to camelCase ("hpRegenPer10"). */
export function talismanKeyToCamel(key: string): string {
  if (!key) return key;
  return key.charAt(0).toLowerCase() + key.slice(1);
}

/** Look up the enhancement multiplier for an enhancement level from gameData. */
export function getEnhancementMultiplier(
  gameData: GameData,
  enhancementLevel: number
): number {
  const lv = Math.max(0, Math.floor(enhancementLevel) || 0);
  const table = gameData.enhancementLevelTotalBonusMultiplierTable;
  if (!table?.length) return lv;
  return table[Math.min(lv, table.length - 1)];
}

/** List all belt items available in gameData, sorted by sortIndex. */
export function getBeltItems(gameData: GameData): BeltItemSummary[] {
  const belts: BeltItemSummary[] = [];
  for (const item of Object.values(gameData.itemDetailMap)) {
    const ed = item.equipmentDetail;
    if (!ed || ed.type !== "/equipment_types/belt") continue;
    const cs = ed.combatStats ?? {};
    const ce = ed.combatEnhancementBonuses ?? {};
    belts.push({
      hrid: item.hrid,
      name: item.name,
      slots: Number(cs.talismanSlots ?? 0),
      baseTalismanPower: Number(cs.talismanPower ?? 0),
      enhTalismanPower: Number(ce.talismanPower ?? 0),
      sortIndex: item.sortIndex ?? 9999,
    });
  }
  return belts.sort((a, b) => a.sortIndex - b.sortIndex);
}

/** Compute active talisman slot count and total talismanPower for a belt at +enhancementLevel. */
export function getBeltInfo(
  beltHrid: string | null | undefined,
  enhancementLevel: number,
  gameData: GameData
): BeltInfo | null {
  if (!beltHrid) return null;
  const item = gameData.itemDetailMap[beltHrid];
  const ed = item?.equipmentDetail;
  if (!item || !ed || ed.type !== "/equipment_types/belt") return null;

  const cs = ed.combatStats ?? {};
  const ce = ed.combatEnhancementBonuses ?? {};
  const mult = getEnhancementMultiplier(gameData, enhancementLevel);
  const slots = Math.max(0, Math.floor(Number(cs.talismanSlots ?? 0)));
  const talismanPower =
    Number(cs.talismanPower ?? 0) + Number(ce.talismanPower ?? 0) * mult;

  return {
    hrid: item.hrid,
    name: item.name,
    enhancementLevel: Math.max(0, Math.floor(enhancementLevel)),
    slots,
    talismanPower,
  };
}

/** Return all talisman modifiers for a given talisman type, sorted by sortIndex. */
export function getTalismanModifiers(
  gameData: GameData,
  talismanTypeHrid: "/talisman_types/combat" | "/talisman_types/skilling"
): TalismanModifierDetail[] {
  const map = gameData.talismanModifierDetailMap;
  if (!map) return [];
  return Object.values(map)
    .filter((m) => m.talismanTypeHrid === talismanTypeHrid)
    .sort((a, b) => (a.sortIndex ?? 9999) - (b.sortIndex ?? 9999));
}

/** Keep skilling specials and unknown future effects out of the simulation. */
export function isUnmodeledTalismanModifier(
  modifier: TalismanModifierDetail | undefined
): boolean {
  if (!modifier) return false;
  return modifier.groupHrid === SPECIAL_GROUP &&
    (modifier.talismanTypeHrid !== "/talisman_types/combat" || !modeledSpecials.has(modifier.hrid));
}

/** Get the raw (unboosted) value of a modifier at a 1-indexed grade (1..6). */
export function getTalismanLineRawValue(
  modifier: Pick<TalismanModifierDetail, "gradeValues">,
  grade: number
): number {
  const values = modifier.gradeValues ?? [];
  if (values.length === 0) return 0;
  const idx = Math.max(0, Math.min(values.length - 1, Math.floor(grade) - 1));
  return values[idx] ?? 0;
}

/**
 * Aggregate camelCase stat totals across active talismans of the requested type.
 * Caps active talismans to `maxSlots` and scales every modifier value by
 * `(1 + talismanPower)`.
 */
export function aggregateTalismanStats(
  talismans: TalismanItemConfig[] | undefined | null,
  talismanTypeHrid: "/talisman_types/combat" | "/talisman_types/skilling",
  maxSlots: number,
  talismanPower: number,
  gameData: GameData,
  context?: { combatStyleHrid?: string; skillName?: string }
): Record<string, number> {
  const totals: Record<string, number> = {};
  if (!talismans || talismans.length === 0 || maxSlots <= 0) return totals;

  const modMap = gameData.talismanModifierDetailMap;
  if (!modMap) return totals;

  const maxLines = gameData.talismanInfo?.maxModifierCount ?? 4;
  const powerMult = 1 + Math.max(0, talismanPower);

  const matching = talismans
    .filter((t) => t && t.typeHrid === talismanTypeHrid)
    .slice(0, maxSlots);

  for (const talisman of matching) {
    const lines = (talisman.lines ?? []).slice(0, maxLines);
    for (const line of lines) {
      if (!line?.modifierHrid || !line.grade) continue;
      const mod = resolveModifierDetail(
        line.modifierHrid,
        talismanTypeHrid,
        gameData,
        context
      );
      if (!mod || mod.talismanTypeHrid !== talismanTypeHrid) continue;
      if (isUnmodeledTalismanModifier(mod)) continue;

      const effectiveValue = getTalismanLineRawValue(mod, line.grade) * powerMult;
      if (effectiveValue === 0) continue;

      for (const rawKey of mod.keys ?? []) {
        const camelKey = talismanKeyToCamel(rawKey);
        // Matching special lines across the whole belt use only the best roll.
        const current = totals[camelKey] ?? 0;
        totals[camelKey] = mod.groupHrid === SPECIAL_GROUP
          ? Math.max(current, effectiveValue)
          : current + effectiveValue;
      }
    }
  }

  return totals;
}

/** Convenience: compute total combat stat bonuses from a BeltAndTalismansConfig. */
export function computeBeltTalismanCombatStats(
  config: BeltAndTalismansConfig | null | undefined,
  gameData: GameData,
  combatStyleHrid?: string
): Record<string, number> {
  if (!config?.beltHrid) return {};
  const belt = getBeltInfo(config.beltHrid, config.beltEnhancement, gameData);
  if (!belt || belt.slots <= 0) return {};
  return aggregateTalismanStats(
    config.talismans,
    "/talisman_types/combat",
    belt.slots,
    belt.talismanPower,
    gameData,
    { combatStyleHrid }
  );
}

/** Convenience: compute total noncombat stat bonuses from a BeltAndTalismansConfig. */
export function computeBeltTalismanNoncombatStats(
  config: BeltAndTalismansConfig | null | undefined,
  gameData: GameData,
  skillName?: string
): Record<string, number> {
  if (!config?.beltHrid) return {};
  const belt = getBeltInfo(config.beltHrid, config.beltEnhancement, gameData);
  if (!belt || belt.slots <= 0) return {};
  return aggregateTalismanStats(
    config.talismans,
    "/talisman_types/skilling",
    belt.slots,
    belt.talismanPower,
    gameData,
    { skillName }
  );
}

/** Format a talisman modifier value for UI display (respects isPercent and sign). */
export function formatTalismanValue(
  value: number,
  isPercent: boolean
): string {
  const sign = value >= 0 ? "+" : "";
  if (isPercent) {
    const pct = value * 100;
    const decimals = Math.abs(pct) < 1 ? 2 : Math.abs(pct % 1) > 0.005 ? 2 : 1;
    return `${sign}${pct.toFixed(decimals)}%`;
  }
  const decimals = Math.abs(value % 1) > 0.005 ? 1 : 0;
  return `${sign}${value.toFixed(decimals)}`;
}
