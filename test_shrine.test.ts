// Vitest test: guild shrine buffs in the labyrinth simulation
// Usage: npx vitest run test_shrine.test.ts
//
// Shrines (guild update) are purchasable buildings with per-level combat buff
// tracks. This test validates the shrine buff builder against the game data
// and confirms the buffs actually change labyrinth fight outcomes.

import { describe, it, expect } from "vitest";
import { readFileSync } from "fs";
import { parsePlayerData } from "./src/data/playerData";
import type {
  GameData,
  EquipmentDTO,
  ConsumableDTO,
  AbilityDTO,
} from "./src/engine/types";
import Player from "./src/engine/player";
import {
  buildShrineBuffs,
  getShrineEntries,
  simulateLabyrinthFight,
  findMaxLabyrinthLevel,
  EMPTY_SHRINE_LEVELS,
  type ShrineLevels,
} from "./src/features/labyrinthSimulator";
import Equipment from "./src/engine/equipment";
import Consumable from "./src/engine/consumable";
import Ability from "./src/engine/ability";

const gameData: GameData = JSON.parse(
  readFileSync("public/init_client_data.json", "utf-8")
);

const playerJson = JSON.stringify({
  player: {
    staminaLevel: 100, intelligenceLevel: 100, defenseLevel: 100, attackLevel: 100,
    magicLevel: 140, meleeLevel: 100, rangedLevel: 100,
    equipment: {
      "/equipment_types/main_hand": { hrid: "/items/blazing_trident", enhancementLevel: 10 },
      "/equipment_types/hands": { hrid: "/items/gemini_gloves_refined", enhancementLevel: 10 },
    },
  },
});
const playerConfig = parsePlayerData(playerJson, gameData);

function buildPlayer(playerConfig: ReturnType<typeof parsePlayerData>) {
  const deps = {
    Equipment: {
      createFromDTO: (dto: EquipmentDTO, gd: GameData) =>
        Equipment.createFromDTO(gd, dto),
    },
    Consumable: {
      createFromDTO: (dto: ConsumableDTO, gd: GameData) =>
        Consumable.createFromDTO(gd, dto),
    },
    Ability: {
      createFromDTO: (dto: AbilityDTO, gd: GameData) =>
        Ability.createFromDTO(gd, dto),
    },
  };
  return Player.createFromDTO(playerConfig, gameData, deps);
}

describe("Guild Shrine data (game data)", () => {
  it("should list all 5 shrines in sort order", () => {
    const entries = getShrineEntries(gameData);
    expect(entries.length).toBe(5);
    expect(entries.map((e) => e.key)).toEqual([
      "force",
      "tempo",
      "spirit",
      "rarity",
      "scholar",
    ]);
    for (const e of entries) {
      expect(e.maxLevel).toBe(20);
      expect(e.name).toMatch(/^Shrine of /);
    }
  });

  it("should describe per-level combat effects", () => {
    const entries = getShrineEntries(gameData);
    const byKey = Object.fromEntries(entries.map((e) => [e.key, e]));

    expect(byKey.force.combatEffectPerLevel).toEqual(["+0.3% Damage"]);
    expect(byKey.tempo.combatEffectPerLevel.sort()).toEqual(
      ["+0.4% Attack Speed", "+0.4% Cast Speed"].sort()
    );
    expect(byKey.spirit.combatEffectPerLevel.sort()).toEqual(
      ["+1% Max HP", "+1% Max MP"].sort()
    );
    expect(byKey.rarity.combatEffectPerLevel).toEqual(["+1.5% Rare Find"]);
    expect(byKey.scholar.combatEffectPerLevel).toEqual(["+0.5% Wisdom"]);
  });

  it("should return no entries when game data lacks shrines (older versions)", () => {
    const oldData: Partial<GameData> = {
      ...gameData,
      guildShrineDetailMap: undefined,
      guildBuffDetailMap: undefined,
    };
    expect(getShrineEntries(oldData as GameData)).toEqual([]);
    expect(buildShrineBuffs({ force: 5 }, oldData as GameData)).toEqual([]);
  });
});

describe("buildShrineBuffs", () => {
  it("should build no buffs for zero/missing levels", () => {
    expect(buildShrineBuffs(EMPTY_SHRINE_LEVELS, gameData)).toEqual([]);
    expect(buildShrineBuffs(null, gameData)).toEqual([]);
    expect(buildShrineBuffs(undefined, gameData)).toEqual([]);
    expect(buildShrineBuffs({}, gameData)).toEqual([]);
  });

  it("should scale Force shrine damage by level (0.3% per level)", () => {
    const buffs = buildShrineBuffs({ force: 5 }, gameData);
    expect(buffs.length).toBe(1);
    const damage = buffs.find((b) => b.typeHrid === "/buff_types/damage")!;
    // Buff(data, 5) => 0.003 + (5-1)*0.003 = 0.015
    expect(damage.ratioBoost).toBeCloseTo(0.015);
    expect(damage.flatBoost).toBe(0);
  });

  it("should scale Tempo shrine attack/cast speed by level", () => {
    const buffs = buildShrineBuffs({ tempo: 10 }, gameData);
    expect(buffs.length).toBe(2);
    const atkSpd = buffs.find(
      (b) => b.typeHrid === "/buff_types/attack_speed"
    )!;
    const castSpd = buffs.find(
      (b) => b.typeHrid === "/buff_types/cast_speed"
    )!;
    expect(atkSpd.ratioBoost).toBeCloseTo(0.04);
    expect(castSpd.flatBoost).toBeCloseTo(0.04);
  });

  it("should include both Spirit shrine max HP and max MP buffs", () => {
    const buffs = buildShrineBuffs({ spirit: 20 }, gameData);
    expect(buffs.length).toBe(2);
    const hp = buffs.find((b) => b.typeHrid === "/buff_types/max_hitpoints")!;
    const mp = buffs.find((b) => b.typeHrid === "/buff_types/max_manapoints")!;
    // 0.01 + (20-1)*0.01 = 0.20
    expect(hp.ratioBoost).toBeCloseTo(0.2);
    expect(mp.ratioBoost).toBeCloseTo(0.2);
  });

  it("should include only combat tracks (not skilling tracks)", () => {
    // Force's skilling track is /buff_types/efficiency — must NOT appear.
    const buffs = buildShrineBuffs({ force: 5 }, gameData);
    const types = buffs.map((b) => b.typeHrid);
    expect(types).not.toContain("/buff_types/efficiency");
    expect(types).toContain("/buff_types/damage");
  });

  it("should clamp levels above the shrine maxLevel", () => {
    const buffs = buildShrineBuffs({ force: 999 }, gameData);
    expect(buffs.length).toBe(1);
    // Clamped to level 20: 0.003 + 19*0.003 = 0.06
    expect(buffs[0].ratioBoost).toBeCloseTo(0.06);
  });

  it("should combine multiple shrines", () => {
    const buffs = buildShrineBuffs(
      { force: 5, tempo: 5, spirit: 5, rarity: 5, scholar: 5 },
      gameData
    );
    // force=1, tempo=2, spirit=2, rarity=1, scholar=1
    expect(buffs.length).toBe(7);
    const types = buffs.map((b) => b.typeHrid);
    expect(types).toContain("/buff_types/damage");
    expect(types).toContain("/buff_types/attack_speed");
    expect(types).toContain("/buff_types/cast_speed");
    expect(types).toContain("/buff_types/max_hitpoints");
    expect(types).toContain("/buff_types/max_manapoints");
    expect(types).toContain("/buff_types/rare_find");
    expect(types).toContain("/buff_types/wisdom");
  });
});

describe("Shrine buffs in engine", () => {
  it("should increase player max HP/MP via Spirit shrine", () => {
    const plain = buildPlayer(playerConfig);
    plain.generatePermanentBuffs();
    plain.updateCombatDetails();
    const baseHp = plain.combatDetails.maxHitpoints;
    const baseMp = plain.combatDetails.maxManapoints;
    expect(baseHp).toBeGreaterThan(100);

    const buffed = buildPlayer(playerConfig);
    buffed.extraBuffs = buildShrineBuffs({ spirit: 20 }, gameData);
    buffed.generatePermanentBuffs();
    buffed.updateCombatDetails();

    // +20% max HP/MP
    expect(buffed.combatDetails.maxHitpoints).toBeCloseTo(
      Math.floor(baseHp * 1.2),
      -3
    );
    expect(buffed.combatDetails.maxManapoints).toBeCloseTo(
      Math.floor(baseMp * 1.2),
      -3
    );
  });

  it("should increase player damage via Force shrine", () => {
    const totalDamage = (p: Player) =>
      p.combatDetails.stabMaxDamage +
      p.combatDetails.slashMaxDamage +
      p.combatDetails.smashMaxDamage +
      p.combatDetails.rangedMaxDamage +
      p.combatDetails.magicMaxDamage;

    const plain = buildPlayer(playerConfig);
    plain.generatePermanentBuffs();
    plain.updateCombatDetails();
    const baseDamage = totalDamage(plain);
    expect(baseDamage).toBeGreaterThan(0);

    const buffed = buildPlayer(playerConfig);
    buffed.extraBuffs = buildShrineBuffs({ force: 20 }, gameData);
    buffed.generatePermanentBuffs();
    buffed.updateCombatDetails();

    // +6% damage at level 20, applied uniformly to all styles
    expect(totalDamage(buffed)).toBeCloseTo(baseDamage * 1.06, -3);
  });
});

describe("Shrine buffs in labyrinth fights", () => {
  const MONSTER = "/monsters/cyclops";
  // A level where the fight is a clear win but takes a meaningful fraction
  // of the 120s limit, so buff differences show up in kill time.
  const LEVEL = 25;

  it("Force shrine should kill faster than no shrine", () => {
    const baseline = simulateLabyrinthFight(
      playerConfig,
      MONSTER,
      LEVEL,
      [],
      0,
      gameData
    );
    expect(baseline.success).toBe(true);

    const withForce = simulateLabyrinthFight(
      playerConfig,
      MONSTER,
      LEVEL,
      buildShrineBuffs({ force: 20 }, gameData),
      0,
      gameData
    );
    expect(withForce.success).toBe(true);
    console.log(
      `  cyclops lv${LEVEL}: baseline=${(baseline.killTimeNs / 1e9).toFixed(1)}s ` +
        `force20=${(withForce.killTimeNs / 1e9).toFixed(1)}s`
    );
    expect(withForce.killTimeNs).toBeLessThan(baseline.killTimeNs);
  });

  it("Tempo shrine should kill faster than no shrine", () => {
    const baseline = simulateLabyrinthFight(
      playerConfig,
      MONSTER,
      LEVEL,
      [],
      0,
      gameData
    );
    const withTempo = simulateLabyrinthFight(
      playerConfig,
      MONSTER,
      LEVEL,
      buildShrineBuffs({ tempo: 20 }, gameData),
      0,
      gameData
    );
    expect(withTempo.success).toBe(true);
    console.log(
      `  cyclops lv${LEVEL}: baseline=${(baseline.killTimeNs / 1e9).toFixed(1)}s ` +
        `tempo20=${(withTempo.killTimeNs / 1e9).toFixed(1)}s`
    );
    expect(withTempo.killTimeNs).toBeLessThan(baseline.killTimeNs);
  });

  it("Spirit shrine should not slow the fight down", () => {
    const baseline = simulateLabyrinthFight(
      playerConfig,
      MONSTER,
      LEVEL,
      [],
      0,
      gameData
    );
    const withSpirit = simulateLabyrinthFight(
      playerConfig,
      MONSTER,
      LEVEL,
      buildShrineBuffs({ spirit: 20 }, gameData),
      0,
      gameData
    );
    expect(withSpirit.success).toBe(true);
    expect(withSpirit.killTimeNs).toBeLessThanOrEqual(
      baseline.killTimeNs + 1e7 // 10ms tolerance
    );
  });

  it("full shrines should push max level up vs none", () => {
    const fullShrines: ShrineLevels = {
      force: 20,
      tempo: 20,
      spirit: 20,
    };
    const none = findMaxLabyrinthLevel(
      playerConfig,
      MONSTER,
      [],
      0,
      gameData,
      60,
      undefined,
      0.5
    );
    const withShrines = findMaxLabyrinthLevel(
      playerConfig,
      MONSTER,
      buildShrineBuffs(fullShrines, gameData),
      0,
      gameData,
      60,
      undefined,
      0.5
    );
    console.log(
      `  cyclops max: none=${none.maxLevel} full-shrines=${withShrines.maxLevel}`
    );
    expect(withShrines.maxLevel).toBeGreaterThanOrEqual(none.maxLevel + 1);
  });
});
