// =============================================================================
// Labyrinth Simulator - Binary search for max labyrinth level per monster
// =============================================================================
// The labyrinth is a 1v1 mode: one player fights one monster at a scaled level.
// Monsters scale proportionally (targetLevel / 100 * baseStats).
// Time limit: 120 seconds per fight. No consumables; only crate buffs.
// Since the sim is deterministic, each level only needs ONE fight.

import type { GameData, PlayerConfig, BuffData } from "../engine/types";
import Player from "../engine/player";
import Monster from "../engine/monster";
import Zone from "../engine/zone";
import Ability from "../engine/ability";
import Equipment from "../engine/equipment";
import Consumable from "../engine/consumable";
import Buff from "../engine/buff";
import DeterministicSimulator from "../engine/deterministicSimulator";

// =============================================================================
// Types
// =============================================================================

export type CrateTier = "none" | "basic" | "advanced" | "expert";

export interface LabyrinthResult {
  monsterHrid: string;
  maxLevel: number;
  rawMaxLevel: number;
  killTimeNs: number;
  estimatedClearRate: number;
  ccBonusCv: number;
}

export interface LabyrinthProgress {
  monsterHrid: string;
  currentLevel: number;
}

export interface LabyrinthFightResult {
  success: boolean;
  killTimeNs: number;
}

// =============================================================================
// Constants
// =============================================================================

const ONE_SECOND = 1e9;
const LABYRINTH_TIME_LIMIT_NS = 120 * ONE_SECOND; // 2 minutes
const DEFAULT_CV = 0.10; // coefficient of variation for kill time distribution
export const DEFAULT_LEVEL_CV = 0.05; // coefficient of variation for level-based variance (~5% deterministic bias)

// =============================================================================
// Normal Distribution Utilities
// =============================================================================

/**
 * Standard normal CDF using rational approximation (Abramowitz & Stegun 26.2.17).
 * Accurate to ~1.5e-7.
 */
export function normalCDF(z: number): number {
  if (z < -8) return 0;
  if (z > 8) return 1;

  const a1 = 0.254829592;
  const a2 = -0.284496736;
  const a3 = 1.421413741;
  const a4 = -1.453152027;
  const a5 = 1.061405429;
  const p = 0.3275911;

  const sign = z < 0 ? -1 : 1;
  const x = Math.abs(z) / Math.SQRT2;
  const t = 1.0 / (1.0 + p * x);
  const y = 1.0 - ((((a5 * t + a4) * t + a3) * t + a2) * t + a1) * t * Math.exp(-x * x);

  return 0.5 * (1.0 + sign * y);
}

/**
 * Inverse standard normal CDF using rational approximation (Peter Acklam).
 * Accurate to ~1.15e-9 for 0 < p < 1.
 */
export function inverseNormalCDF(p: number): number {
  if (p <= 0) return -Infinity;
  if (p >= 1) return Infinity;
  if (p === 0.5) return 0;

  const a = [
    -3.969683028665376e1, 2.209460984245205e2, -2.759285104469687e2,
    1.383577518672690e2, -3.066479806614716e1, 2.506628277459239e0,
  ];
  const b = [
    -5.447609879822406e1, 1.615858368580409e2, -1.556989798598866e2,
    6.680131188771972e1, -1.328068155288572e1,
  ];
  const c = [
    -7.784894002430293e-3, -3.223964580411365e-1, -2.400758277161838e0,
    -2.549732539343734e0, 4.374664141464968e0, 2.938163982698783e0,
  ];
  const d = [
    7.784695709041462e-3, 3.224671290700398e-1, 2.445134137142996e0,
    3.754408661907416e0,
  ];

  const pLow = 0.02425;
  const pHigh = 1 - pLow;

  let q: number, r: number;

  if (p < pLow) {
    q = Math.sqrt(-2 * Math.log(p));
    return (
      (((((c[0] * q + c[1]) * q + c[2]) * q + c[3]) * q + c[4]) * q + c[5]) /
      ((((d[0] * q + d[1]) * q + d[2]) * q + d[3]) * q + 1)
    );
  } else if (p <= pHigh) {
    q = p - 0.5;
    r = q * q;
    return (
      ((((((a[0] * r + a[1]) * r + a[2]) * r + a[3]) * r + a[4]) * r + a[5]) * q) /
      (((((b[0] * r + b[1]) * r + b[2]) * r + b[3]) * r + b[4]) * r + 1)
    );
  } else {
    q = Math.sqrt(-2 * Math.log(1 - p));
    return -(
      (((((c[0] * q + c[1]) * q + c[2]) * q + c[3]) * q + c[4]) * q + c[5]) /
      ((((d[0] * q + d[1]) * q + d[2]) * q + d[3]) * q + 1)
    );
  }
}

/**
 * Compute the adjusted time limit in nanoseconds for a target success rate.
 * Model: kill time ~ Normal(T, CV*T). For success rate p, we need
 * T <= timeLimit / (1 + z_p * CV).
 */
export function computeAdjustedTimeLimit(
  successRate: number,
  cv: number = DEFAULT_CV
): number {
  const z = inverseNormalCDF(successRate);
  return LABYRINTH_TIME_LIMIT_NS / (1 + z * cv);
}

/**
 * Compute the estimated probability of clearing within the time limit,
 * given an expected kill time from the deterministic sim.
 */
export function computeClearRate(
  expectedKillTimeNs: number,
  cv: number = DEFAULT_CV
): number {
  if (expectedKillTimeNs <= 0) return 0;
  const std = cv * expectedKillTimeNs;
  if (std <= 0) return expectedKillTimeNs <= LABYRINTH_TIME_LIMIT_NS ? 1 : 0;
  const z = (LABYRINTH_TIME_LIMIT_NS - expectedKillTimeNs) / std;
  return normalCDF(z);
}

/**
 * Compute adjusted max level for a target success rate.
 * The deterministic max level represents the ~50th percentile outcome.
 * For higher target CRs, reduce the level proportionally:
 *   adjustedLevel = floor(rawMaxLevel / (1 + z * CV))
 * where z = inverseNormalCDF(successRate) and CV = DEFAULT_LEVEL_CV.
 */
export function computeAdjustedLevel(
  rawMaxLevel: number,
  successRate: number,
  cv: number = DEFAULT_LEVEL_CV
): number {
  if (rawMaxLevel <= 0) return 0;
  const z = inverseNormalCDF(successRate);
  const adjusted = Math.floor(rawMaxLevel / (1 + z * cv));
  return Math.max(0, adjusted);
}

/**
 * Compute the estimated clear rate at a given level, based on
 * the raw max level from the deterministic sim.
 * Inverse of computeAdjustedLevel: find the success rate p such that
 *   level = floor(rawMaxLevel / (1 + z_p * CV))
 * Equivalently: z = (rawMaxLevel / level - 1) / CV
 */
export function computeLevelBasedClearRate(
  level: number,
  rawMaxLevel: number,
  cv: number = DEFAULT_LEVEL_CV
): number {
  if (level <= 0 || rawMaxLevel <= 0) return 0;
  // z = (rawMaxLevel/level - 1) / cv; works for both above and below raw max.
  // At rawMax: z=0 → 50%. Below: z>0 → >50%. Above: z<0 → <50%.
  const z = (rawMaxLevel / level - 1) / cv;
  return normalCDF(z);
}

// =============================================================================
// Crate Buff Definitions
// =============================================================================
// Ported from stochastic sim's labyrinthSimulator.js

function makeCrateBuff(
  uniqueSuffix: string,
  typeHrid: string,
  flatBoost: number,
  ratioBoost: number
): BuffData {
  return {
    uniqueHrid: `/buff_uniques/labyrinth_crate_${uniqueSuffix}`,
    typeHrid,
    flatBoost,
    flatBoostLevelBonus: 0,
    ratioBoost,
    ratioBoostLevelBonus: 0,
    startTime: 0,
    duration: 0,
  };
}

function makeLevelBuffs(flatBoost: number): BuffData[] {
  return [
    makeCrateBuff("stamina_level", "/buff_types/stamina_level", flatBoost, 0),
    makeCrateBuff("intelligence_level", "/buff_types/intelligence_level", flatBoost, 0),
    makeCrateBuff("attack_level", "/buff_types/attack_level", flatBoost, 0),
    makeCrateBuff("defense_level", "/buff_types/defense_level", flatBoost, 0),
    makeCrateBuff("melee_level", "/buff_types/melee_level", flatBoost, 0),
    makeCrateBuff("ranged_level", "/buff_types/ranged_level", flatBoost, 0),
    makeCrateBuff("magic_level", "/buff_types/magic_level", flatBoost, 0),
  ];
}

const CRATE_BUFFS: Record<string, Record<string, BuffData[]>> = {
  coffee: {
    basic: [
      ...makeLevelBuffs(5),
      makeCrateBuff("attack_speed", "/buff_types/attack_speed", 0, 0.05),
      makeCrateBuff("cast_speed", "/buff_types/cast_speed", 0.05, 0),
    ],
    advanced: [
      ...makeLevelBuffs(10),
      makeCrateBuff("attack_speed", "/buff_types/attack_speed", 0, 0.10),
      makeCrateBuff("cast_speed", "/buff_types/cast_speed", 0.10, 0),
      makeCrateBuff("critical_rate", "/buff_types/critical_rate", 0.03, 0),
      makeCrateBuff("critical_damage", "/buff_types/critical_damage", 0.05, 0),
    ],
    expert: [
      ...makeLevelBuffs(15),
      makeCrateBuff("attack_speed", "/buff_types/attack_speed", 0, 0.15),
      makeCrateBuff("cast_speed", "/buff_types/cast_speed", 0.15, 0),
      makeCrateBuff("critical_rate", "/buff_types/critical_rate", 0.06, 0),
      makeCrateBuff("critical_damage", "/buff_types/critical_damage", 0.10, 0),
    ],
  },
  food: {
    basic: [
      makeCrateBuff("hp_regen", "/buff_types/hp_regen", 0.02, 0),
      makeCrateBuff("mp_regen", "/buff_types/mp_regen", 0.02, 0),
    ],
    advanced: [
      makeCrateBuff("hp_regen", "/buff_types/hp_regen", 0.04, 0),
      makeCrateBuff("mp_regen", "/buff_types/mp_regen", 0.04, 0),
    ],
    expert: [
      makeCrateBuff("hp_regen", "/buff_types/hp_regen", 0.06, 0),
      makeCrateBuff("mp_regen", "/buff_types/mp_regen", 0.06, 0),
    ],
  },
};

// =============================================================================
// Crate Buff Builder
// =============================================================================

export function buildCrateBuffs(
  coffeeCrate: CrateTier,
  foodCrate: CrateTier
): Buff[] {
  const buffs: Buff[] = [];

  if (coffeeCrate !== "none" && CRATE_BUFFS.coffee[coffeeCrate]) {
    for (const bd of CRATE_BUFFS.coffee[coffeeCrate]) {
      buffs.push(new Buff(bd));
    }
  }

  if (foodCrate !== "none" && CRATE_BUFFS.food[foodCrate]) {
    for (const bd of CRATE_BUFFS.food[foodCrate]) {
      buffs.push(new Buff(bd));
    }
  }

  return buffs;
}

// =============================================================================
// Guild Shrine Buffs
// =============================================================================
// Guild update: purchasable shrine buildings with per-level buff tracks.
// Each shrine (e.g. Shrine of Force) has a combat buff track and a skilling
// buff track, each leveled independently up to the shrine's maxLevel (20).
// Only the combat track affects labyrinth fights; buff values are read
// directly from the game data (guildBuffDetailMap) so future game updates
// that tweak the numbers are picked up automatically.

/**
 * Shrine combat-track levels, keyed by shrine key (the part after
 * "/guild_shrines/" in the hrid, e.g. "force"). 0 = not purchased.
 */
export type ShrineLevels = Record<string, number>;

/** All shrine keys known to the game, with 0 levels (no shrines purchased). */
export const EMPTY_SHRINE_LEVELS: ShrineLevels = {
  force: 0,
  tempo: 0,
  spirit: 0,
  rarity: 0,
  scholar: 0,
};

/** A shrine's combat-track buff at level 1, with per-level scaling. */
export interface ShrineCombatBuff {
  typeHrid: string;
  ratioBoost: number;
  ratioBoostLevelBonus: number;
  flatBoost: number;
  flatBoostLevelBonus: number;
}

/** A shrine entry for UI display, in the game's sort order. */
export interface ShrineEntry {
  /** Shrine key (hrid suffix), e.g. "force". */
  key: string;
  /** Full shrine hrid, e.g. "/guild_shrines/force". */
  hrid: string;
  /** Display name, e.g. "Shrine of Force". */
  name: string;
  /** Maximum level for the shrine's buff tracks. */
  maxLevel: number;
  /** Raw combat-track buff data (level-1 values + per-level bonuses). */
  combatBuffs: ShrineCombatBuff[];
  /** Human-readable per-level effect, e.g. ["+0.3% Damage"]. */
  combatEffectPerLevel: string[];
}

function fmtPct(fraction: number): string {
  const s = (fraction * 100).toFixed(1);
  return s.endsWith(".0") ? s.slice(0, -2) : s;
}

/** Human-readable description of one buff's per-level effect. */
export function describeShrineBuffPerLevel(
  buff: {
    typeHrid: string;
    ratioBoost: number;
    flatBoost: number;
  },
  gameData: GameData
): string {
  const typeName =
    gameData.buffTypeDetailMap[buff.typeHrid]?.name ??
    buff.typeHrid.split("/").pop() ??
    buff.typeHrid;
  // Per-level boost = the level-1 value (Buff(data, 1) uses the base value;
  // level scaling comes from *LevelBonus fields, which equal the base here).
  if (buff.ratioBoost !== 0) return `+${fmtPct(buff.ratioBoost)}% ${typeName}`;
  if (buff.flatBoost !== 0) {
    // Sub-1 flat values (e.g. 0.004 cast speed) are percentages in disguise.
    return buff.flatBoost < 1
      ? `+${fmtPct(buff.flatBoost)}% ${typeName}`
      : `+${buff.flatBoost} ${typeName}`;
  }
  return typeName;
}

/**
 * List all shrines from game data (sorted by the game's sortIndex) with a
 * description of each shrine's per-level combat-track effect.
 * Returns [] if the game data predates the shrine update.
 */
export function getShrineEntries(gameData: GameData): ShrineEntry[] {
  const shrines = gameData.guildShrineDetailMap;
  const guildBuffs = gameData.guildBuffDetailMap;
  if (!shrines) return [];

  return Object.values(shrines)
    .sort((a, b) => a.sortIndex - b.sortIndex)
    .map((shrine) => {
      const combatBuffs: ShrineCombatBuff[] = [];
      const combatEffects: string[] = [];
      if (guildBuffs) {
        for (const gb of Object.values(guildBuffs)) {
          if (gb.shrineHrid !== shrine.hrid || !gb.isCombat) continue;
          for (const buff of gb.buffs) {
            combatBuffs.push({
              typeHrid: buff.typeHrid,
              ratioBoost: buff.ratioBoost,
              ratioBoostLevelBonus: buff.ratioBoostLevelBonus,
              flatBoost: buff.flatBoost,
              flatBoostLevelBonus: buff.flatBoostLevelBonus,
            });
            combatEffects.push(describeShrineBuffPerLevel(buff, gameData));
          }
        }
      }
      return {
        key: shrine.hrid.split("/").pop() ?? shrine.hrid,
        hrid: shrine.hrid,
        name: shrine.name,
        maxLevel: shrine.maxLevel ?? 20,
        combatBuffs,
        combatEffectPerLevel: combatEffects,
      };
    });
}

/**
 * Build the combat-track buffs for the purchased shrine levels.
 * A shrine at level N produces Buff(data, N), i.e.
 * boost = base + (N-1) * perLevelBonus, matching the game data's intent.
 * Only the combat tracks are included; skilling tracks don't affect fights.
 */
export function buildShrineBuffs(
  shrineLevels: ShrineLevels | null | undefined,
  gameData: GameData
): Buff[] {
  const shrines = gameData.guildShrineDetailMap;
  const guildBuffs = gameData.guildBuffDetailMap;
  if (!shrines || !guildBuffs || !shrineLevels) return [];

  const buffs: Buff[] = [];
  for (const [shrineHrid, shrine] of Object.entries(shrines)) {
    const key = shrineHrid.split("/").pop() ?? shrineHrid;
    const level = shrineLevels[key];
    if (!level || level <= 0) continue;

    for (const gb of Object.values(guildBuffs)) {
      if (gb.shrineHrid !== shrineHrid || !gb.isCombat) continue;
      for (const buffData of gb.buffs) {
        buffs.push(new Buff(buffData, Math.min(level, shrine.maxLevel ?? level)));
      }
    }
  }
  return buffs;
}

// =============================================================================
// Permanent Labyrinth Upgrade Buffs
// =============================================================================
// Token-purchased upgrades visible in the lab UI. Each level grants a flat or
// ratio buff that applies for the duration of every lab fight.

export interface LabyrinthUpgradeLevels {
  combatDamage: number;
  attackSpeed: number;
  castSpeed: number;
  criticalRate: number;
  experience: number;
}

export function buildLabyrinthUpgradeBuffs(levels: Partial<LabyrinthUpgradeLevels> | null | undefined): Buff[] {
  if (!levels) return [];
  const make = (key: string, typeHrid: string, flatBoost: number, ratioBoost: number): Buff =>
    new Buff({
      uniqueHrid: `/buff_uniques/labyrinth_upgrade_${key}`,
      typeHrid,
      flatBoost,
      flatBoostLevelBonus: 0,
      ratioBoost,
      ratioBoostLevelBonus: 0,
      startTime: 0,
      duration: 0,
    });
  const buffs: Buff[] = [];
  if ((levels.combatDamage ?? 0) > 0)
    buffs.push(make("combat_damage", "/buff_types/damage", 0, 0.01 * (levels.combatDamage ?? 0)));
  if ((levels.attackSpeed ?? 0) > 0)
    buffs.push(make("attack_speed", "/buff_types/attack_speed", 0, 0.01 * (levels.attackSpeed ?? 0)));
  if ((levels.castSpeed ?? 0) > 0)
    buffs.push(make("cast_speed", "/buff_types/cast_speed", 0.01 * (levels.castSpeed ?? 0), 0));
  if ((levels.criticalRate ?? 0) > 0)
    buffs.push(make("critical_rate", "/buff_types/critical_rate", 0.01 * (levels.criticalRate ?? 0), 0));
  if ((levels.experience ?? 0) > 0)
    buffs.push(make("experience", "/buff_types/combat_experience", 0.01 * (levels.experience ?? 0), 0));
  return buffs;
}

// =============================================================================
// Player Deps Builder (same as useSimulation)
// =============================================================================

function buildPlayerDeps(gameData: GameData) {
  return {
    Equipment: {
      createFromDTO: (
        dto: { hrid: string; enhancementLevel: number },
        _gd: GameData
      ) => Equipment.createFromDTO(gameData, dto),
    },
    Consumable: {
      createFromDTO: (
        dto: { hrid: string; triggers: any[] },
        _gd: GameData
      ) => Consumable.createFromDTO(gameData, dto),
    },
    Ability: {
      createFromDTO: (
        dto: { hrid: string; level: number; triggers: any[] },
        _gd: GameData
      ) => Ability.createFromDTO(gameData, dto),
    },
  };
}

// =============================================================================
// Single Labyrinth Fight
// =============================================================================

/**
 * Simulate a single labyrinth fight at a specific target level.
 * Returns success (monster killed within 120s) and kill time.
 */
export function simulateLabyrinthFight(
  playerConfig: PlayerConfig,
  monsterHrid: string,
  targetLevel: number,
  crateBuffs: Buff[],
  wisdomBuffBonus: number,
  gameData: GameData,
  timeLimitNs: number = LABYRINTH_TIME_LIMIT_NS
): LabyrinthFightResult {
  // Create fresh player
  const deps = buildPlayerDeps(gameData);
  const player = Player.createFromDTO(playerConfig, gameData, deps);

  // Seals are intentionally not applied — they have no effect in labyrinth.
  player.extraBuffs = [...crateBuffs];
  player.wisdomBuffBonus = wisdomBuffBonus;

  // Clear consumables - labyrinth only uses crate buffs
  player.food = [null, null, null];
  player.drinks = [null, null, null];

  // Create a labyrinth zone with the single monster
  const zone = Zone.createLabyrinthZone(monsterHrid);

  // Run the deterministic simulator for a single encounter.
  // labyrinthTargetLevel in the config tells the sim to apply
  // proportional scaling to all spawned monsters.
  // isLabyrinth disables taskDamage (labyrinth monsters are not task targets).
  const simulator = new DeterministicSimulator([player], zone, gameData, {
    stopAfterFirstEncounter: true,
    labyrinthTargetLevel: targetLevel,
    maxSimTimeNs: timeLimitNs,
    isLabyrinth: true,
  });
  const simResult = simulator.simulate();

  const simTimeNs = simResult.totalSimTimeNs;
  const monsterKilled = simResult.encounters > 0;

  // Log diagnostics for fights that took more than 50% of the time limit or failed
  if (simTimeNs > timeLimitNs * 0.5 || !monsterKilled) {
    const playerKey = Object.keys(simResult.playerStats).find(k => !k.startsWith('/'));
    const ps = playerKey ? simResult.playerStats[playerKey] : null;
    const overkillPct = ps && ps.totalPreClampDamageDealt > 0
      ? ((1 - ps.totalDamageDealt / ps.totalPreClampDamageDealt) * 100).toFixed(1) : '0.0';
    const oom = ps?.ranOutOfMana ? ` OOM=${(ps.outOfManaTimeNs / 1e9).toFixed(0)}s` : '';
    console.error(`[LAB] ${monsterHrid.split('/').pop()} lvl=${targetLevel}: ${monsterKilled ? 'KILL' : 'FAIL'} time=${(simTimeNs / 1e9).toFixed(1)}s overkill=${overkillPct}%${oom} dps=${ps ? (ps.totalDamageDealt / (simTimeNs / 1e9)).toFixed(0) : '?'}`);
  }

  return {
    success: monsterKilled,
    killTimeNs: monsterKilled ? simTimeNs : LABYRINTH_TIME_LIMIT_NS,
  };
}

// =============================================================================
// Binary Search for Max Level
// =============================================================================

/**
 * Find the maximum labyrinth level where the player can kill the monster
 * within 120 seconds using a binary search.
 */
export function findMaxLabyrinthLevel(
  playerConfig: PlayerConfig,
  monsterHrid: string,
  crateBuffs: Buff[],
  wisdomBuffBonus: number,
  gameData: GameData,
  maxLevel: number = 360,
  onProgress?: (level: number) => void,
  successRate: number = 0.5
): { maxLevel: number; killTimeNs: number; rawMaxLevel: number } {
  // Binary search always uses the full 120s time limit to find the raw max
  let low = 1;
  let high = maxLevel;
  let bestLevel = 0;
  let bestKillTime = 0;

  while (low <= high) {
    const mid = Math.floor((low + high) / 2);
    onProgress?.(mid);

    const result = simulateLabyrinthFight(
      playerConfig,
      monsterHrid,
      mid,
      crateBuffs,
      wisdomBuffBonus,
      gameData
    );

    if (result.success) {
      bestLevel = mid;
      bestKillTime = result.killTimeNs;
      low = mid + 1;
    } else {
      high = mid - 1;
    }
  }

  const rawMaxLevel = bestLevel;

  // Apply level-based variance adjustment for success rates > 50%
  const adjustedLevel = computeAdjustedLevel(rawMaxLevel, successRate);

  // If adjusted level differs, run one more sim to get its kill time
  let finalKillTime = bestKillTime;
  if (adjustedLevel < rawMaxLevel && adjustedLevel > 0) {
    const adjResult = simulateLabyrinthFight(
      playerConfig,
      monsterHrid,
      adjustedLevel,
      crateBuffs,
      wisdomBuffBonus,
      gameData
    );
    finalKillTime = adjResult.killTimeNs;
  }

  return { maxLevel: adjustedLevel, killTimeNs: finalKillTime, rawMaxLevel };
}

// =============================================================================
// CC Variance Estimation
// =============================================================================

// Weights reflecting relative DPS impact of each CC type
const CC_WEIGHTS: Record<string, number> = {
  blind: 0.15,  // high: binary miss-or-not per cast
  stun: 0.10,   // medium: complete action lockout
  silence: 0.08, // medium: delays abilities only
};

/**
 * Estimate additional coefficient of variation from a monster's CC abilities.
 * Looks at blind/stun/silence on each ability and computes a variance proxy
 * based on: chance * (duration / cooldown) * CC_WEIGHT.
 * Returns a bonus CV to add to DEFAULT_LEVEL_CV (capped at 0.10).
 */
export function estimateMonsterCcCv(
  monsterHrid: string,
  gameData: GameData
): number {
  const monster = gameData.combatMonsterDetailMap[monsterHrid];
  if (!monster?.abilities?.length) return 0;

  let totalCcCv = 0;

  for (const abilityRef of monster.abilities) {
    const abilityData = gameData.abilityDetailMap[abilityRef.abilityHrid];
    if (!abilityData?.abilityEffects?.length) continue;

    const cooldownSec = Math.max(abilityData.cooldownDuration / 1e9, 10);

    for (const effect of abilityData.abilityEffects) {
      if (effect.blindChance > 0) {
        totalCcCv +=
          effect.blindChance *
          (effect.blindDuration / 1e9) /
          cooldownSec *
          CC_WEIGHTS.blind;
      }
      if (effect.stunChance > 0) {
        totalCcCv +=
          effect.stunChance *
          (effect.stunDuration / 1e9) /
          cooldownSec *
          CC_WEIGHTS.stun;
      }
      if (effect.silenceChance > 0) {
        totalCcCv +=
          effect.silenceChance *
          (effect.silenceDuration / 1e9) /
          cooldownSec *
          CC_WEIGHTS.silence;
      }
    }
  }

  return Math.min(totalCcCv, 0.10);
}

// =============================================================================
// Run All Monsters
// =============================================================================

/**
 * Get the list of all labyrinth monster hrids from game data.
 */
export function getLabyrinthMonsters(gameData: GameData): string[] {
  return Object.entries(gameData.combatMonsterDetailMap)
    .filter(([, m]) => m.isLabyrinthMonster)
    .map(([hrid]) => hrid);
}

/**
 * Find max level for all labyrinth monsters.
 * Optionally accepts a per-monster loadout map for using different
 * equipment/ability setups against different monsters.
 */
export function findAllLabyrinthLevels(
  defaultPlayerConfig: PlayerConfig,
  crateBuffs: Buff[],
  wisdomBuffBonus: number,
  gameData: GameData,
  maxLevel: number = 360,
  onProgress?: (progress: LabyrinthProgress) => void,
  monsterLoadoutMap?: Record<string, PlayerConfig>,
  successRate: number = 0.5
): LabyrinthResult[] {
  const monsters = getLabyrinthMonsters(gameData);
  const results: LabyrinthResult[] = [];

  for (const monsterHrid of monsters) {
    const playerConfig = monsterLoadoutMap?.[monsterHrid] ?? defaultPlayerConfig;

    const result = findMaxLabyrinthLevel(
      playerConfig,
      monsterHrid,
      crateBuffs,
      wisdomBuffBonus,
      gameData,
      maxLevel,
      (currentLevel) => onProgress?.({ monsterHrid, currentLevel }),
      successRate
    );

    const ccBonusCv = estimateMonsterCcCv(monsterHrid, gameData);

    results.push({
      monsterHrid,
      maxLevel: result.maxLevel,
      rawMaxLevel: result.rawMaxLevel,
      killTimeNs: result.killTimeNs,
      estimatedClearRate: result.maxLevel > 0
        ? computeLevelBasedClearRate(result.maxLevel, result.rawMaxLevel)
        : 0,
      ccBonusCv,
    });
  }

  return results;
}
