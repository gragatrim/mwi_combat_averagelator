// =============================================================================
// Skill buff extraction from raw character data — ported from labyrinth_analyzer.py
// =============================================================================

import type { GameData, BeltAndTalismansConfig } from "../../engine/types";
import { parseLoadoutTalismans } from "../../data/talismans";
import {
  getEnhancementMultiplier,
  computeBeltTalismanNoncombatStats,
} from "../../engine/talisman";
import type { SkillBuffs } from "./types";
import {
  DEFAULT_CRATE_LEVEL_BOOST,
  GATHERING_SKILLS,
  LABYRINTH_MONSTER_NAMES,
  labSkillOrder,
  labMonsterOrderByName,
} from "./constants";

// Raw character data types (not the parsed FullCharacterData)
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type RawCharData = Record<string, any>;

type RawLoadout = Record<string, unknown>;

function monsterNameToHrid(name: string): string {
  return `/monsters/${name.toLowerCase().replace(/ /g, "_")}`;
}

function normalizeLoadoutName(name: string): string {
  return name
    .toLowerCase()
    .replace(/[_-]+/g, " ")
    .replace(/[^a-z0-9 ]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function isCombatLoadout(loadout: unknown): loadout is RawLoadout {
  return !!loadout && typeof loadout === "object" &&
    (loadout as RawLoadout).actionTypeHrid === "/action_types/combat";
}

function getLabyrinthCombatLoadoutAssignments(charData: RawCharData): Map<string, RawLoadout> {
  const result = new Map<string, RawLoadout>();
  const loadoutMap = charData.characterLoadoutMap;
  if (!loadoutMap || typeof loadoutMap !== "object") return result;

  const settings = charData.characterSetting;
  const prefix = "labyrinthLoadout";

  // Preferred source: explicit in-game labyrinthLoadout* settings, when present.
  if (settings && typeof settings === "object") {
    for (const [key, value] of Object.entries(settings)) {
      if (!key.startsWith(prefix) || value == null) continue;
      if (key.startsWith("labyrinthLoadoutSkip")) continue;
      const suffix = key.slice(prefix.length);
      const monsterHrid = `/monsters/${pascalToSnake(suffix)}`;
      const loadout = (loadoutMap as Record<string, unknown>)[String(value)];
      if (isCombatLoadout(loadout)) result.set(monsterHrid, loadout);
    }
  }

  // Privacy-filtered exports omit characterSetting. Infer lab assignments by
  // matching combat loadout names to labyrinth monster names.
  const combatLoadouts = Object.values(loadoutMap as Record<string, unknown>).filter(isCombatLoadout);
  const normalizedLoadouts = combatLoadouts.map((loadout) => ({
    loadout,
    normalizedName: normalizeLoadoutName(String(loadout.name ?? "")),
  }));

  for (const monsterName of LABYRINTH_MONSTER_NAMES) {
    const monsterHrid = monsterNameToHrid(monsterName);
    if (result.has(monsterHrid)) continue;

    const normalizedMonster = normalizeLoadoutName(monsterName);
    let match = normalizedLoadouts.find((l) => l.normalizedName === normalizedMonster);
    if (!match) {
      const containing = normalizedLoadouts.filter((l) =>
        l.normalizedName.includes(` ${normalizedMonster} `) ||
        l.normalizedName.startsWith(`${normalizedMonster} `) ||
        l.normalizedName.endsWith(` ${normalizedMonster}`)
      );
      if (containing.length === 1) match = containing[0];
    }
    if (match) result.set(monsterHrid, match.loadout);
  }

  return result;
}

/** Monster hrid → loadout name, used by floor analysis display. */
export function getLabyrinthCombatLoadoutNameMap(charData: RawCharData): Record<string, string> {
  const result: Record<string, string> = {};
  for (const [monsterHrid, loadout] of getLabyrinthCombatLoadoutAssignments(charData)) {
    result[monsterHrid] = String(loadout.name ?? "");
  }
  return result;
}

/** Extract base skill levels from characterSkills array */
export function getBaseSkillLevels(charData: RawCharData): Record<string, number> {
  const skills: Record<string, number> = {};
  const arr = charData.characterSkills;
  if (!Array.isArray(arr)) return skills;
  for (const s of arr) {
    if (s?.skillHrid) {
      skills[s.skillHrid] = s.level ?? 0;
    }
  }
  return skills;
}

/**
 * Player combat level — the value used by the in-game labyrinth auto-skip
 * threshold for combat rooms. Skip rule is `room_level <= combat_level + threshold - 1`.
 *
 *   combatLevel = 0.1 * (stamina + intelligence + attack + defense + max(melee, ranged, magic))
 *               + 0.5 * max(attack, defense, melee, ranged, magic)
 */
export function computeCombatLevel(baseSkills: Record<string, number>): number {
  const sta = baseSkills["/skills/stamina"] ?? 0;
  const int_ = baseSkills["/skills/intelligence"] ?? 0;
  const atk = baseSkills["/skills/attack"] ?? 0;
  const def = baseSkills["/skills/defense"] ?? 0;
  const mel = baseSkills["/skills/melee"] ?? 0;
  const rng = baseSkills["/skills/ranged"] ?? 0;
  const mag = baseSkills["/skills/magic"] ?? 0;
  return 0.1 * (sta + int_ + atk + def + Math.max(mel, rng, mag))
       + 0.5 * Math.max(atk, def, mel, rng, mag);
}

/** Get character name */
export function getCharacterName(charData: RawCharData): string {
  return charData.character?.name ?? "unknown";
}

/** Get data timestamp */
export function getDataTimestamp(charData: RawCharData): string {
  const ts = charData.currentTimestamp;
  if (ts) {
    try {
      const dt = new Date(ts);
      return dt.toISOString().replace("T", " ").slice(0, 16) + " UTC";
    } catch { /* ignore */ }
  }
  return new Date().toISOString().slice(0, 10);
}

/** Parse labyrinthSkip* from characterSetting */
export function parseLabyrinthSkip(charData: RawCharData): {
  skillRooms: [string, string, number][] | null;
  combatRooms: [string, string, string, number][] | null;
} {
  const setting = charData.characterSetting;
  if (!setting || typeof setting !== "object") return { skillRooms: null, combatRooms: null };

  const LABYRINTH_SKILL_NAMES_SET = new Set([
    "Milking", "Foraging", "Woodcutting", "Cheesesmithing",
    "Crafting", "Tailoring", "Cooking", "Brewing", "Alchemy", "Enhancing",
  ]);

  const COMBAT_MONSTER_SKILL: Record<string, string> = {
    shadow_archer: "/skills/magic",
    pyre_hunter: "/skills/magic",
    frost_sniper: "/skills/magic",
    siren: "/skills/ranged",
    salamander: "/skills/ranged",
    dryad: "/skills/magic",
    giant_scorpion: "/skills/magic",
    giant_mantis: "/skills/magic",
    cyclops: "/skills/magic",
    mimic: "/skills/magic",
  };

  const skillRooms: [string, string, number][] = [];
  const combatRooms: [string, string, string, number][] = [];

  for (const [key, value] of Object.entries(setting).sort()) {
    if (!key.startsWith("labyrinthSkip") || value == null) continue;
    const suffix = key.slice("labyrinthSkip".length);
    const threshold = Number(value);
    const snake = pascalToSnake(suffix);
    const display = pascalToDisplay(suffix);

    if (LABYRINTH_SKILL_NAMES_SET.has(suffix)) {
      skillRooms.push([display, `/skills/${snake}`, threshold]);
    } else {
      const combatSkill = COMBAT_MONSTER_SKILL[snake] ?? "/skills/magic";
      const loadout = combatSkill.split("/").pop()!;
      combatRooms.push([display, loadout, combatSkill, threshold]);
    }
  }

  // Sort by canonical in-game labyrinth menu order (not alphabetic), so all
  // downstream tables/sections render skills + monsters in the same order.
  skillRooms.sort((a, b) => labSkillOrder(a[0]) - labSkillOrder(b[0]));
  combatRooms.sort((a, b) => labMonsterOrderByName(a[0]) - labMonsterOrderByName(b[0]));

  return {
    skillRooms: skillRooms.length > 0 ? skillRooms : null,
    combatRooms: combatRooms.length > 0 ? combatRooms : null,
  };
}

/** Get labyrinth loadout for a skill */
function getLabyrinthLoadout(skillName: string, charData: RawCharData): Record<string, unknown> | null {
  const loadoutMap = charData.characterLoadoutMap ?? {};
  if (!loadoutMap || typeof loadoutMap !== "object") return null;

  const settings = charData.characterSetting ?? {};
  const key = `labyrinthLoadout${skillName}`;
  const loadoutId = settings[key];

  if (loadoutId != null) {
    // Sanitized exports may remove the nested loadout.id field for privacy, but
    // characterLoadoutMap's keys are the stable IDs referenced by settings.
    const direct = (loadoutMap as Record<string, unknown>)[String(loadoutId)];
    if (direct && typeof direct === "object") return direct as Record<string, unknown>;

    // Backward-compatible fallback for older/raw exports where only the nested
    // id is available or the map key shape differs.
    for (const loadout of Object.values(loadoutMap) as Record<string, unknown>[]) {
      if (String(loadout.id) === String(loadoutId)) return loadout;
    }
  }

  // Last-resort fallback for exports missing characterSetting: choose a unique
  // loadout with the matching skilling action type.
  const actionTypeHrid = `/action_types/${skillName.toLowerCase()}`;
  const matches = (Object.values(loadoutMap) as Record<string, unknown>[]).filter(
    (loadout) => loadout?.actionTypeHrid === actionTypeHrid
  );
  return matches.length === 1 ? matches[0] : null;
}

/** Hypothetical skilling equipment override for a single slot. */
export interface SkillGearOverrideItem {
  itemHrid: string;
  enhancementLevel: number;
}

/** Map from slot hrid (e.g. "/equipment_types/hands" or "/item_locations/hands") to override item. */
export type SkillGearOverrides = Record<string, SkillGearOverrideItem | null | undefined>;

/** Build max owned enhancement level per itemHrid from characterItems. */
function buildMaxOwnedEnhancementMap(charData: RawCharData): Map<string, number> | null {
  const maxEnh = new Map<string, number>();
  const items = charData?.characterItems;
  if (!Array.isArray(items)) return null;
  for (const it of items) {
    if (it?.count != null && Number(it.count) <= 0) continue;
    const hrid = it?.itemHrid as string | undefined;
    const enh = Number(it?.enhancementLevel ?? 0) || 0;
    if (hrid && enh > (maxEnh.get(hrid) ?? -1)) {
      maxEnh.set(hrid, enh);
    }
  }
  return maxEnh;
}

/** Normalize a slot hrid to /item_locations/<slot>. */
function normalizeWearableSlotKey(slotKey: string): string {
  if (slotKey.startsWith("/equipment_types/")) {
    return slotKey.replace("/equipment_types/", "/item_locations/");
  }
  return slotKey;
}

/** Apply noncombat stat key-value map to skill buff totals. */
function accumulateNoncombatStat(
  totals: {
    actionSpeed: number;
    efficiency: number;
    gathering: number;
    enhancingSuccess: number;
    challengeSuccess: number;
    challengeDoubleProgress: number;
  },
  statName: string,
  totalValue: number,
  skillName: string
): void {
  if (!totalValue) return;
  if (statName === `${skillName}ChallengeSuccess` || statName === "skillingChallengeSuccess") {
    totals.challengeSuccess += totalValue;
  } else if (
    statName === `${skillName}ChallengeDoubleProgress` ||
    statName === "skillingChallengeDoubleProgress"
  ) {
    totals.challengeDoubleProgress += totalValue;
  } else if (statName === `${skillName}Speed` || statName === "skillingSpeed") {
    totals.actionSpeed += totalValue;
  } else if (statName === `${skillName}Efficiency` || statName === "skillingEfficiency") {
    totals.efficiency += totalValue;
  } else if (statName === "gatheringQuantity" && GATHERING_SKILLS.has(skillName)) {
    totals.gathering += totalValue;
  } else if (statName === "enhancingSuccess" && skillName === "enhancing") {
    totals.enhancingSuccess += totalValue;
  }
}

/** Compute noncombat equipment buffs from a labyrinth loadout (with optional slot overrides). */
function computeLoadoutEquipmentBuffs(
  loadout: Record<string, unknown> | null,
  skillName: string,
  gameData: GameData,
  maxOwnedEnh: Map<string, number> | null,
  characterTalismans: unknown,
  whatIf?: SkillWhatIfOverrides
): {
  actionSpeed: number;
  efficiency: number;
  gathering: number;
  enhancingSuccess: number;
  challengeSuccess: number;
  challengeDoubleProgress: number;
} {
  const totals = {
    actionSpeed: 0,
    efficiency: 0,
    gathering: 0,
    enhancingSuccess: 0,
    challengeSuccess: 0,
    challengeDoubleProgress: 0,
  };

  const slots = new Map<string, { itemHrid: string; enhLevel: number }>();
  const wearableMap = ((loadout?.wearableMap ?? {}) as Record<string, string>);
  const useExactEnhancement = Boolean(loadout?.useExactEnhancement);

  for (const [slotKey, value] of Object.entries(wearableMap)) {
    if (!value) continue;
    const parts = value.split("::");
    if (parts.length < 4) continue;
    const itemHrid = parts[2];
    let enhLevel = parseInt(parts[3], 10) || 0;
    // Automatic loadouts use the best copy still owned, even if the saved
    // level was higher. Exports without an inventory only have the saved level.
    if (maxOwnedEnh && !useExactEnhancement) {
      const ownedMax = maxOwnedEnh.get(itemHrid);
      if (ownedMax == null) continue;
      enhLevel = ownedMax;
    }
    slots.set(normalizeWearableSlotKey(slotKey), { itemHrid, enhLevel });
  }

  // Apply hypothetical gear overrides (exact enhancement level as configured by user).
  if (whatIf?.gearOverrides) {
    for (const [rawSlotKey, overrideItem] of Object.entries(whatIf.gearOverrides)) {
      if (!overrideItem?.itemHrid) continue;
      const locKey = normalizeWearableSlotKey(rawSlotKey);
      slots.set(locKey, {
        itemHrid: overrideItem.itemHrid,
        enhLevel: Math.max(0, Math.floor(overrideItem.enhancementLevel || 0)),
      });
    }
  }

  for (const { itemHrid, enhLevel } of slots.values()) {
    const itemDetail = gameData.itemDetailMap[itemHrid];
    if (!itemDetail) continue;
    const equipDetail = itemDetail.equipmentDetail;
    if (!equipDetail) continue;
    const baseStats = equipDetail.noncombatStats ?? {};
    const enhBonuses = equipDetail.noncombatEnhancementBonuses ?? {};
    const enhMult = getEnhancementMultiplier(gameData, enhLevel);

    for (const statName of new Set([...Object.keys(baseStats), ...Object.keys(enhBonuses)])) {
      const totalValue =
        ((baseStats[statName] as number) ?? 0) +
        ((enhBonuses[statName] as number) ?? 0) * enhMult;
      accumulateNoncombatStat(totals, statName, totalValue, skillName);
    }
  }

  // Use the same resolved belt enhancement as the loadout. An explicit
  // what-if belt replaces both the belt and its socket assignments.
  const belt = slots.get("/item_locations/belt");
  let config = whatIf?.beltAndTalismans;
  if (!config?.beltHrid && belt) {
    config = {
      beltHrid: belt.itemHrid,
      beltEnhancement: belt.enhLevel,
      talismans: parseLoadoutTalismans(
        characterTalismans, loadout?.talismanIdMap, "/talisman_types/skilling", gameData
      ),
    };
  }
  const talismanStats = computeBeltTalismanNoncombatStats(config, gameData, skillName);
  for (const [stat, value] of Object.entries(talismanStats)) {
    accumulateNoncombatStat(totals, stat, value, skillName);
  }
  return totals;
}

/** Get crate buffs from character data + game data */
function getCrateBuffs(
  charData: RawCharData,
  gameData: GameData
): { efficiency: number; successRate: number; doubleProgress: number; levelBoosts: Record<string, number> } {
  const result = { efficiency: 0, successRate: 0, doubleProgress: 0, levelBoosts: {} as Record<string, number> };

  const lab = charData.labyrinth ?? {};
  let crateHrid = lab.teaCrateItemHrid;
  if (!crateHrid) {
    const settings = charData.characterSetting ?? {};
    crateHrid = settings.labyrinthTeaCrateHrid ?? settings.labyrinthCoffeeCrateHrid;
  }
  if (!crateHrid) return result;

  const crateDetailMap = gameData.labyrinthCrateDetailMap ?? {};
  const crateBuffs = crateDetailMap[crateHrid];
  if (!Array.isArray(crateBuffs)) return result;

  for (const buff of crateBuffs) {
    const typeHrid = buff.typeHrid ?? "";
    if (typeHrid.includes("_level") && typeHrid.startsWith("/buff_types/")) {
      const skill = typeHrid.replace("/buff_types/", "").replace("_level", "");
      result.levelBoosts[skill] = buff.flatBoost ?? 0;
    } else if (typeHrid === "/buff_types/efficiency") {
      result.efficiency = buff.ratioBoost ?? 0;
    } else if (typeHrid === "/buff_types/success_rate") {
      result.successRate = buff.ratioBoost ?? 0;
    } else if (typeHrid === "/buff_types/labyrinth_double_progress") {
      result.doubleProgress = buff.flatBoost ?? 0;
    }
  }
  return result;
}

/** Optional override for the skilling-upgrade levels read from charData. */
export interface SkillUpgradeOverride {
  skillSpeed?: number;
  skillEfficiency?: number;
  skillSuccess?: number;
  skillDoubleProgress?: number;
}

/** Optional what-if overrides for skilling gear and belt/talismans in lab analysis. */
export interface SkillWhatIfOverrides {
  gearOverrides?: SkillGearOverrides;
  beltAndTalismans?: BeltAndTalismansConfig | null;
}

/** Aggregate all buffs for a skill */
export function computeSkillBuffs(
  skillName: string,
  charData: RawCharData,
  gameData: GameData,
  upgradeOverride?: SkillUpgradeOverride,
  whatIf?: SkillWhatIfOverrides
): SkillBuffs {
  const actionType = `/action_types/${skillName}`;
  const buffs: SkillBuffs = {
    efficiency: 0,
    actionSpeed: 0,
    srBoost: 0,
    dpChance: 0,
    levelBoost: DEFAULT_CRATE_LEVEL_BOOST,
  };

  // Permanent labyrinth skilling upgrades (purchased with tokens; apply in-lab only).
  const upgrades = getLabyrinthUpgradeLevels(charData);
  const sSpeed   = upgradeOverride?.skillSpeed           ?? upgrades.skillSpeed;
  const sEff     = upgradeOverride?.skillEfficiency      ?? upgrades.skillEfficiency;
  const sSuccess = upgradeOverride?.skillSuccess         ?? upgrades.skillSuccess;
  const sDp      = upgradeOverride?.skillDoubleProgress  ?? upgrades.skillDoubleProgress;
  buffs.actionSpeed += 0.01  * sSpeed;
  buffs.efficiency  += 0.01  * sEff;
  buffs.srBoost     += 0.005 * sSuccess;
  buffs.dpChance    += 0.01  * sDp;

  // 1. Equipment buffs from labyrinth loadout (+ optional hypothetical gear overrides)
  const titleName = skillName.charAt(0).toUpperCase() + skillName.slice(1);
  const loadout = getLabyrinthLoadout(titleName, charData);
  const hasGearOverrides =
    !!whatIf?.gearOverrides &&
    Object.values(whatIf.gearOverrides).some((v) => !!v?.itemHrid);
  if (loadout || hasGearOverrides || whatIf?.beltAndTalismans?.beltHrid) {
    const maxOwnedEnh = buildMaxOwnedEnhancementMap(charData);
    const equip = computeLoadoutEquipmentBuffs(
      loadout,
      skillName,
      gameData,
      maxOwnedEnh,
      charData.characterTalismans,
      whatIf
    );
    buffs.efficiency += equip.efficiency;
    buffs.actionSpeed += equip.actionSpeed;
    if (GATHERING_SKILLS.has(skillName)) {
      buffs.dpChance += equip.gathering;
    }
    buffs.dpChance += equip.challengeDoubleProgress;
    buffs.srBoost += equip.challengeSuccess;
    if (skillName === "enhancing") {
      buffs.srBoost += equip.enhancingSuccess;
    }
  }

  // These maps are already scaled. Equipment comes from the assigned loadout,
  // and regular consumables and personal seals do not apply in the Labyrinth.
  const buffMapKeys = [
    "houseActionTypeBuffsMap",
    "communityActionTypeBuffsMap",
    "achievementActionTypeBuffsMap",
    "guildActionTypeBuffsMap",
    "mooPassActionTypeBuffsMap",
  ];
  for (const mapKey of buffMapKeys) {
    const buffList = (charData[mapKey] ?? {})[actionType] ?? [];
    if (!Array.isArray(buffList)) continue;
    for (const b of buffList) {
      const typeHrid = b.typeHrid ?? "";
      const value = (b.flatBoost ?? 0) + (b.ratioBoost ?? 0);
      if (typeHrid === "/buff_types/efficiency") {
        buffs.efficiency += value;
      } else if (typeHrid === "/buff_types/action_speed") {
        buffs.actionSpeed += value;
      } else if (typeHrid === "/buff_types/success_rate" || typeHrid === `/buff_types/${skillName}_success`) {
        buffs.srBoost += value;
      } else if (typeHrid === "/buff_types/labyrinth_double_progress") {
        buffs.dpChance += value;
      } else if (typeHrid === "/buff_types/gathering" && GATHERING_SKILLS.has(skillName)) {
        buffs.dpChance += value;
      }
    }
  }

  // Crate buffs
  const crate = getCrateBuffs(charData, gameData);
  buffs.efficiency += crate.efficiency;
  buffs.srBoost += crate.successRate;
  buffs.dpChance = Math.min(1, Math.max(0, buffs.dpChance + crate.doubleProgress));
  buffs.levelBoost = crate.levelBoosts[skillName] ?? DEFAULT_CRATE_LEVEL_BOOST;

  return buffs;
}

/** Get labyrinth upgrade levels from characterInfo */
export function getLabyrinthUpgradeLevels(charData: RawCharData): {
  torch: number; shroud: number; beacon: number; cooldown: number;
  fullAuto: number; skillSpeed: number; skillEfficiency: number; skillSuccess: number;
  skillDoubleProgress: number; combatDamage: number; attackSpeed: number; castSpeed: number;
  criticalRate: number; experience: number; points: number;
} {
  const ci = charData.characterInfo ?? {};

  // Capacity upgrades stored as caps (derive level from cap delta vs base)
  const capBases: Record<string, number> = { torch: 100, shroud: 4, beacon: 5, cooldown: 72 };
  const capPerLevel: Record<string, number> = { torch: 20, shroud: 1, beacon: 1, cooldown: -4 };
  const levels: Record<string, number> = {};
  for (const utype of Object.keys(capBases)) {
    let cap: number;
    if (utype === "cooldown") {
      cap = ci.labyrinthCooldownHours ?? capBases[utype];
    } else {
      const key = `labyrinth${utype.charAt(0).toUpperCase() + utype.slice(1)}Cap`;
      cap = ci[key] ?? capBases[utype];
    }
    const per = capPerLevel[utype];
    levels[utype] = per !== 0 ? Math.round((cap - capBases[utype]) / per) : 0;
  }

  // Stat-style upgrades stored directly as level fields.
  const lv = (k: string) => Math.max(0, Number(ci[k]) || 0);
  const fullAuto             = lv("labyrinthFullAutoLevel");
  const skillSpeed           = lv("labyrinthSkillActionSpeedLevel");
  const skillEfficiency      = lv("labyrinthSkillingEfficiencyLevel");
  const skillSuccess         = lv("labyrinthSkillingSuccessLevel");
  const skillDoubleProgress  = lv("labyrinthSkillingDoubleProgressLevel");
  const combatDamage         = lv("labyrinthCombatDamageLevel");
  const attackSpeed          = lv("labyrinthAttackSpeedLevel");
  const castSpeed            = lv("labyrinthCastSpeedLevel");
  const criticalRate         = lv("labyrinthCriticalRateLevel");
  const experience           = lv("labyrinthExperienceLevel");

  // Unspent token count comes from the labyrinth_token inventory item.
  // characterInfo.labyrinthPoints is lifetime/cumulative, not spendable.
  let points = 0;
  const items = charData.characterItems;
  if (Array.isArray(items)) {
    for (const item of items) {
      if (item?.itemHrid === "/items/labyrinth_token") {
        points = item.count ?? 0;
        break;
      }
    }
  }

  return {
    torch: levels.torch ?? 0,
    shroud: levels.shroud ?? 0,
    beacon: levels.beacon ?? 0,
    cooldown: levels.cooldown ?? 0,
    fullAuto,
    skillSpeed,
    skillEfficiency,
    skillSuccess,
    skillDoubleProgress,
    combatDamage,
    attackSpeed,
    castSpeed,
    criticalRate,
    experience,
    points,
  };
}

/** Get the player's highest achieved labyrinth floor from characterInfo */
export function getHighestAchievedFloor(charData: RawCharData): number {
  return charData.characterInfo?.labyrinthHighestFloor ?? 0;
}

/** Per-monster combat loadout characteristics relevant to upgrade scoring. */
export interface CombatLoadoutProfile {
  /** Number of slotted abilities whose effects deal direct damage. */
  damageAbilityCount: number;
  /** Sum of cast durations (seconds) for slotted abilities. */
  totalCastDurationS: number;
}

/**
 * Parse the player's labyrinth combat loadouts and produce per-monster ability
 * profiles. Returned map is keyed by monster hrid (e.g. "/monsters/frost_sniper").
 *
 * Used by the upgrade-priority ranker so combat upgrades like cast speed are
 * only credited for monsters whose loadout actually casts damage spells.
 */
export function parseCombatLoadoutProfiles(
  charData: RawCharData,
  gameData: GameData
): Map<string, CombatLoadoutProfile> {
  const result = new Map<string, CombatLoadoutProfile>();
  const assignments = getLabyrinthCombatLoadoutAssignments(charData);

  for (const [monsterHrid, loadout] of assignments) {
    const abilityMap = (loadout.abilityMap ?? {}) as Record<string, string>;
    let damageAbilityCount = 0;
    let totalCastDurationS = 0;
    for (const abilityHrid of Object.values(abilityMap)) {
      if (!abilityHrid || typeof abilityHrid !== "string") continue;
      const ability = gameData.abilityDetailMap[abilityHrid];
      if (!ability) continue;
      const dealsDamage = (ability.abilityEffects ?? []).some(
        (e) => !!e.damageType && e.damageType !== ""
      );
      if (dealsDamage) damageAbilityCount++;
      totalCastDurationS += (ability.castDuration ?? 0) / 1e9;
    }

    result.set(monsterHrid, { damageAbilityCount, totalCastDurationS });
  }
  return result;
}

// --- Helpers ---

function pascalToSnake(s: string): string {
  return s.replace(/([A-Z])/g, "_$1").toLowerCase().replace(/^_/, "");
}

function pascalToDisplay(s: string): string {
  return s.replace(/([A-Z])/g, " $1").trim();
}
