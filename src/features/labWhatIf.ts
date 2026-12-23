// =============================================================================
// Lab What-If Patch Gear & Talismans - Pure types and config transformers
// =============================================================================

import type {
  GameData,
  PlayerConfig,
  EquipmentDTO,
  BeltAndTalismansConfig,
  TalismanTypeHrid,
} from "../engine/types";
import {
  VIRTUAL_COMBAT_STYLE_ACCURACY,
  VIRTUAL_COMBAT_STYLE_DAMAGE,
  VIRTUAL_SKILL_EFFICIENCY,
  VIRTUAL_SKILL_SPEED,
} from "../engine/talisman";
import type { FullCharacterData } from "../data/fullCharacterData";
import type { SkillGearOverrides } from "./labyrinthAnalyzer/skillBuffs";

export type CombatStyleFilter = "all" | "magic" | "ranged" | "melee";

export interface CombatGearOverrideEntry {
  id: string;
  slotHrid: string;
  itemHrid: string;
  enhancementLevel: number;
  styleFilter: CombatStyleFilter;
}

export interface ExplorersSlotOverride {
  /** "" = keep imported item, or base/refined Explorer's item hrid */
  itemHrid: string;
  enhancementLevel: number;
}

export interface LabWhatIfState {
  /** Overrides for the 4 Explorer's skilling slots (hands, feet, head, off_hand). */
  explorersGear: {
    hands: ExplorersSlotOverride;
    feet: ExplorersSlotOverride;
    head: ExplorersSlotOverride;
    off_hand: ExplorersSlotOverride;
  };
  /** Hypothetical combat gear overrides applied to matching labyrinth combat loadouts. */
  combatGearOverrides: CombatGearOverrideEntry[];
  /** Belt + combat & skilling talismans configuration. */
  beltAndTalismans: BeltAndTalismansConfig;
}

export const EMPTY_LAB_WHAT_IF: LabWhatIfState = {
  explorersGear: {
    hands: { itemHrid: "", enhancementLevel: 10 },
    feet: { itemHrid: "", enhancementLevel: 10 },
    head: { itemHrid: "", enhancementLevel: 10 },
    off_hand: { itemHrid: "", enhancementLevel: 10 },
  },
  combatGearOverrides: [],
  beltAndTalismans: {
    beltHrid: null,
    beltEnhancement: 10,
    talismans: [],
  },
};

// Both Add line and Fill use the same order. Challenge Success now exists
// only as a universal skilling line. Active skill speed stacks with global speed.
export function labTalismanPreset(type: TalismanTypeHrid): string[] {
  return type === "/talisman_types/combat"
    ? [
        VIRTUAL_COMBAT_STYLE_DAMAGE,
        VIRTUAL_COMBAT_STYLE_ACCURACY,
        "/talisman_modifiers/critical_damage",
        "/talisman_modifiers/attack_speed",
      ]
    : [
        "/talisman_modifiers/skilling_challenge_success",
        VIRTUAL_SKILL_SPEED,
        VIRTUAL_SKILL_EFFICIENCY,
        "/talisman_modifiers/skilling_speed",
      ];
}

export const EXPLORERS_SLOT_SPECS = [
  {
    key: "hands" as const,
    slotHrid: "/equipment_types/hands",
    label: "Gloves",
    skillsLabel: "Enhancing · Alchemy",
    baseHrid: "/items/explorers_gloves",
    refinedHrid: "/items/explorers_gloves_refined",
  },
  {
    key: "feet" as const,
    slotHrid: "/equipment_types/feet",
    label: "Boots",
    skillsLabel: "Milking · Foraging · Woodcutting",
    baseHrid: "/items/explorers_boots",
    refinedHrid: "/items/explorers_boots_refined",
  },
  {
    key: "head" as const,
    slotHrid: "/equipment_types/head",
    label: "Hat",
    skillsLabel: "Cooking · Brewing",
    baseHrid: "/items/explorers_hat",
    refinedHrid: "/items/explorers_hat_refined",
  },
  {
    key: "off_hand" as const,
    slotHrid: "/equipment_types/off_hand",
    label: "Watch",
    skillsLabel: "Cheesesmithing · Crafting · Tailoring",
    baseHrid: "/items/explorers_watch",
    refinedHrid: "/items/explorers_watch_refined",
  },
] as const;

/** Determine broad combat style ("magic" | "ranged" | "melee") for a PlayerConfig's weapon. */
function getConfigCombatCategory(
  config: PlayerConfig,
  gameData: GameData
): Exclude<CombatStyleFilter, "all"> {
  const weaponHrid =
    config.equipment["/equipment_types/main_hand"]?.hrid ??
    config.equipment["/equipment_types/two_hand"]?.hrid;
  if (!weaponHrid) return "melee";
  const styles =
    gameData.itemDetailMap[weaponHrid]?.equipmentDetail?.combatStats
      ?.combatStyleHrids;
  const style = styles?.[0] ?? "";
  if (style === "/combat_styles/magic") return "magic";
  if (style === "/combat_styles/ranged") return "ranged";
  return "melee";
}

/** Convert Explorer's UI state into SkillGearOverrides for labyrinthAnalyzer. */
export function toSkillGearOverrides(whatIf: LabWhatIfState): SkillGearOverrides {
  const out: SkillGearOverrides = {};
  for (const spec of EXPLORERS_SLOT_SPECS) {
    const entry = whatIf.explorersGear[spec.key];
    if (entry?.itemHrid) {
      out[spec.slotHrid] = {
        itemHrid: entry.itemHrid,
        enhancementLevel: Math.max(0, Math.floor(entry.enhancementLevel || 0)),
      };
    }
  }
  return out;
}

/**
 * Apply hypothetical combat gear overrides + belt/combat talismans to a single
 * PlayerConfig (returns a cloned config, never mutates input).
 */
export function applyCombatWhatIfToConfig(
  config: PlayerConfig,
  whatIf: LabWhatIfState | null | undefined,
  gameData: GameData
): PlayerConfig {
  if (!whatIf) return config;

  const hasOverrides = whatIf.combatGearOverrides.some((o) => !!o.itemHrid);
  const hasBelt = !!whatIf.beltAndTalismans.beltHrid;
  if (!hasOverrides && !hasBelt) return config;

  const cloned: PlayerConfig = JSON.parse(JSON.stringify(config));
  const category = getConfigCombatCategory(cloned, gameData);

  // Apply combat gear slot overrides
  for (const ov of whatIf.combatGearOverrides) {
    if (!ov.itemHrid || !ov.slotHrid) continue;
    if (ov.styleFilter !== "all" && ov.styleFilter !== category) continue;

    const enh = Math.max(0, Math.floor(ov.enhancementLevel || 0));
    if (ov.slotHrid === "/equipment_types/main_hand") {
      cloned.equipment["/equipment_types/main_hand"] = {
        hrid: ov.itemHrid,
        enhancementLevel: enh,
      };
      cloned.equipment["/equipment_types/two_hand"] = null;
    } else if (ov.slotHrid === "/equipment_types/two_hand") {
      cloned.equipment["/equipment_types/two_hand"] = {
        hrid: ov.itemHrid,
        enhancementLevel: enh,
      };
      cloned.equipment["/equipment_types/main_hand"] = null;
      cloned.equipment["/equipment_types/off_hand"] = null;
    } else if (ov.slotHrid === "/equipment_types/off_hand") {
      // Do not force an off-hand onto a two-handed weapon loadout
      if (cloned.equipment["/equipment_types/two_hand"]?.hrid) continue;
      cloned.equipment["/equipment_types/off_hand"] = {
        hrid: ov.itemHrid,
        enhancementLevel: enh,
      };
    } else {
      cloned.equipment[ov.slotHrid] = {
        hrid: ov.itemHrid,
        enhancementLevel: enh,
      };
    }
  }

  // Apply belt + combat talismans
  if (hasBelt && whatIf.beltAndTalismans.beltHrid) {
    cloned.equipment["/equipment_types/belt"] = {
      hrid: whatIf.beltAndTalismans.beltHrid,
      enhancementLevel: Math.max(
        0,
        Math.floor(whatIf.beltAndTalismans.beltEnhancement || 0)
      ),
    };
    cloned.talismans = whatIf.beltAndTalismans.talismans
      .filter((t) => t.typeHrid === "/talisman_types/combat")
      .map((t) => ({
        typeHrid: t.typeHrid,
        lines: t.lines.map((l) => ({ ...l })),
      }));
  }

  return cloned;
}

/**
 * Apply hypothetical belt/talismans + combat gear overrides to FullCharacterData
 * before running the Labyrinth Loadout Optimizer.
 * - Belt & combat talismans are applied to all combat loadouts.
 * - Hypothetical combat gear overrides are both applied to matching loadouts AND
 *   added to the owned gearPool so the optimizer can freely pick or swap them.
 */
export function applyCombatWhatIfToCharData(
  charData: FullCharacterData,
  whatIf: LabWhatIfState | null | undefined,
  gameData: GameData
): FullCharacterData {
  if (!whatIf) return charData;
  const hasOverrides = whatIf.combatGearOverrides.some((o) => !!o.itemHrid);
  const hasBelt = !!whatIf.beltAndTalismans.beltHrid;
  if (!hasOverrides && !hasBelt) return charData;

  const nextLoadouts = charData.combatLoadouts.map((l) => ({
    ...l,
    config: applyCombatWhatIfToConfig(l.config, whatIf, gameData),
  }));

  const nextGearPool = new Map<string, EquipmentDTO[]>();
  for (const [slot, items] of charData.gearPool.entries()) {
    nextGearPool.set(
      slot,
      items.map((it) => ({ ...it }))
    );
  }

  for (const ov of whatIf.combatGearOverrides) {
    if (!ov.itemHrid || !ov.slotHrid) continue;
    const enh = Math.max(0, Math.floor(ov.enhancementLevel || 0));
    const list = nextGearPool.get(ov.slotHrid) ?? [];
    const existing = list.find((it) => it.hrid === ov.itemHrid);
    if (existing) {
      if (enh > existing.enhancementLevel) existing.enhancementLevel = enh;
    } else {
      list.push({ hrid: ov.itemHrid, enhancementLevel: enh });
    }
    nextGearPool.set(ov.slotHrid, list);
  }

  return {
    ...charData,
    combatLoadouts: nextLoadouts,
    gearPool: nextGearPool,
  };
}

/** Count how many active what-if selections are configured (for UI badge). */
export function countActiveWhatIf(whatIf: LabWhatIfState): number {
  let count = 0;
  for (const spec of EXPLORERS_SLOT_SPECS) {
    if (whatIf.explorersGear[spec.key]?.itemHrid) count++;
  }
  count += whatIf.combatGearOverrides.filter((o) => !!o.itemHrid).length;
  if (whatIf.beltAndTalismans.beltHrid) count++;
  return count;
}
