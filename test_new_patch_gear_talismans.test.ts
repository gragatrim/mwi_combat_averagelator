import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import type {
  GameData,
  EquipmentDTO,
  ConsumableDTO,
  AbilityDTO,
  BeltAndTalismansConfig,
} from "./src/engine/types";
import CombatUnit from "./src/engine/combatUnit";
import CombatUtilities from "./src/engine/combatUtilities";
import Player from "./src/engine/player";
import Equipment from "./src/engine/equipment";
import Consumable from "./src/engine/consumable";
import Ability from "./src/engine/ability";
import Buff from "./src/engine/buff";
import DeterministicSimulator from "./src/engine/deterministicSimulator";
import Zone from "./src/engine/zone";
import {
  getBeltInfo,
  getBeltItems,
  aggregateTalismanStats,
  isUnmodeledTalismanModifier,
  VIRTUAL_COMBAT_STYLE_DAMAGE,
  VIRTUAL_COMBAT_STYLE_ACCURACY,
  VIRTUAL_SKILL_CHALLENGE_SUCCESS,
} from "./src/engine/talisman";
import { computeSkillBuffs } from "./src/features/labyrinthAnalyzer/skillBuffs";
import { LABYRINTH_SKILL_NAMES } from "./src/features/labyrinthAnalyzer/constants";
import { computeAllSkillThresholds } from "./src/features/labyrinthAnalyzer/thresholds";
import { generateAnalysis } from "./src/features/labyrinthAnalyzer";
import {
  EMPTY_LAB_WHAT_IF,
  labTalismanPreset,
  applyCombatWhatIfToConfig,
  applyCombatWhatIfToCharData,
  toSkillGearOverrides,
  type LabWhatIfState,
} from "./src/features/labWhatIf";
import { parseFullCharacterData } from "./src/data/fullCharacterData";
import { parsePlayerData } from "./src/data/playerData";
import {
  simulateLabyrinthFight,
  findMaxLabyrinthLevel,
} from "./src/features/labyrinthSimulator";

const gameData: GameData = JSON.parse(
  readFileSync("public/init_client_data.json", "utf8")
);
// These tests also run in a fresh checkout without private character exports.
const fullCharRaw = {
  characterSkills: [...LABYRINTH_SKILL_NAMES, "Stamina", "Intelligence", "Attack", "Melee", "Defense", "Ranged", "Magic"]
    .map(name => ({ skillHrid: "/skills/" + name.toLowerCase(), level: 100 })),
  characterItems: [
    { itemHrid: "/items/blazing_trident", enhancementLevel: 5 },
  ],
  characterLoadoutMap: {
    mage: {
      actionTypeHrid: "/action_types/combat",
      name: "Cyclops",
      wearableMap: { "/item_locations/main_hand": "1::/item_locations/inventory::/items/blazing_trident::5" },
    },
  },
  labyrinth: { teaCrateItemHrid: "/items/expert_tea_crate" },
};
const playerJson = JSON.stringify(fullCharRaw);
const basePlayerConfig = parsePlayerData(playerJson, gameData);

function buildPlayer(cfg: typeof basePlayerConfig): Player {
  return Player.createFromDTO(cfg, gameData, {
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
  });
}

describe("Bundled game data", () => {
  it.each([
    ["taurus_slasher", 2, 0.04],
    ["taurus_slasher_refined", 2.16, 0.0432],
  ] as const)("uses the updated slash damage and enhancement scaling on %s", (item, base, bonus) => {
    expect(new Equipment(gameData, "/items/" + item, 0).getCombatStat("slashDamage")).toBeCloseTo(base, 6);
    expect(new Equipment(gameData, "/items/" + item, 10).getCombatStat("slashDamage")).toBeCloseTo(base + bonus * 14.5, 6);
  });

  it("has the revised skilling pool for all ten skills", () => {
    const mods = gameData.talismanModifierDetailMap!;
    for (const skill of LABYRINTH_SKILL_NAMES) {
      const prefix = "/talisman_modifiers/" + skill.toLowerCase() + "_";
      for (const key of ["challenge_success", "essence_find", "rare_find"]) {
        expect(mods[prefix + key]).toBeUndefined();
      }
      for (const key of ["experience", "speed", "efficiency"]) {
        if (key === "efficiency" && skill === "Enhancing") continue;
        expect(mods[prefix + key].gradeValues).toEqual([0.02, 0.03, 0.04, 0.05, 0.06, 0.08]);
      }
    }
    expect(mods["/talisman_modifiers/skilling_challenge_success"].gradeValues[5]).toBe(0.04);
  });

  it("contains all 4 Explorer's pieces (+ refined) with skillingChallengeDoubleProgress", () => {
    for (const base of [
      "explorers_gloves",
      "explorers_boots",
      "explorers_hat",
      "explorers_watch",
    ]) {
      const item = gameData.itemDetailMap[`/items/${base}`];
      const refined = gameData.itemDetailMap[`/items/${base}_refined`];
      expect(item).toBeDefined();
      expect(refined).toBeDefined();
      expect(item.equipmentDetail?.noncombatStats?.skillingChallengeDoubleProgress).toBeCloseTo(0.02);
      expect(refined.equipmentDetail?.noncombatStats?.skillingChallengeDoubleProgress).toBeCloseTo(0.0216);
    }
  });

  it("contains new combat gear, belts, updated Mimic, and 3.0s bows", () => {
    expect(gameData.itemDetailMap["/items/gemini_gloves_refined"]).toBeDefined();
    expect(gameData.itemDetailMap["/items/orions_shield_refined"]).toBeDefined();
    expect(gameData.itemDetailMap["/items/taurus_slasher"]?.equipmentDetail?.combatStats?.finisher).toBeCloseTo(0.3);
    expect(gameData.itemDetailMap["/items/taurus_slasher_refined"]?.equipmentDetail?.combatStats?.finisher).toBeCloseTo(0.32);

    const belts = getBeltItems(gameData);
    expect(belts.map((b) => b.hrid)).toEqual([
      "/items/talisman_belt",
      "/items/dragon_belt",
      "/items/orions_belt",
      "/items/orions_belt_refined",
    ]);

    const mimic = gameData.combatMonsterDetailMap["/monsters/mimic"];
    expect(mimic.combatDetails.maxHitpoints).toBe(4400);
    expect(mimic.combatDetails.combatStats.attackInterval).toBe(1500000000);

    const cursedBow = gameData.itemDetailMap["/items/cursed_bow_refined"];
    expect(cursedBow.equipmentDetail?.combatStats?.attackInterval).toBe(3000000000);
  });
});

describe("Explorer's skilling gear & skillingChallengeDoubleProgress", () => {
  it("uses enhancementLevelTotalBonusMultiplierTable for noncombat gear", () => {
    const mult10 = gameData.enhancementLevelTotalBonusMultiplierTable[10]; // 14.5
    const char = {
      characterLoadoutMap: {
        skill: {
          actionTypeHrid: "/action_types/enhancing",
          wearableMap: {
            "/item_locations/hands": "a::b::/items/explorers_gloves_refined::10",
          },
        },
      },
    };
    const buffs = computeSkillBuffs("enhancing", char, gameData);
    const ed = gameData.itemDetailMap["/items/explorers_gloves_refined"].equipmentDetail!;
    const expectedSpeed =
      ed.noncombatStats.enhancingSpeed +
      ed.noncombatEnhancementBonuses.enhancingSpeed * mult10;
    const expectedSr =
      ed.noncombatStats.enhancingChallengeSuccess +
      ed.noncombatEnhancementBonuses.enhancingChallengeSuccess * mult10;
    const expectedDp =
      ed.noncombatStats.skillingChallengeDoubleProgress +
      ed.noncombatEnhancementBonuses.skillingChallengeDoubleProgress * mult10;

    expect(buffs.actionSpeed).toBeCloseTo(expectedSpeed);
    expect(buffs.srBoost).toBeCloseTo(expectedSr);
    expect(buffs.dpChance).toBeCloseTo(expectedDp);
  });

  it("stacks skillingChallengeDoubleProgress across all 4 Explorer's pieces for every skill", () => {
    const whatIf: LabWhatIfState = {
      ...EMPTY_LAB_WHAT_IF,
      explorersGear: {
        hands: { itemHrid: "/items/explorers_gloves_refined", enhancementLevel: 10 },
        feet: { itemHrid: "/items/explorers_boots_refined", enhancementLevel: 10 },
        head: { itemHrid: "/items/explorers_hat_refined", enhancementLevel: 10 },
        off_hand: { itemHrid: "/items/explorers_watch_refined", enhancementLevel: 10 },
      },
    };

    const baselineAnalysis = generateAnalysis(fullCharRaw, null, gameData);
    const upgradedAnalysis = generateAnalysis(fullCharRaw, null, gameData, {
      skillGearOverrides: toSkillGearOverrides(whatIf),
    });

    expect(baselineAnalysis.skillData).toHaveLength(10);
    for (let i = 0; i < baselineAnalysis.skillData.length; i++) {
      const base = baselineAnalysis.skillData[i];
      const up = upgradedAnalysis.skillData[i];
      expect(up.name).toBe(base.name);
      // Every skill gains double progress from all 4 pieces + challenge success from its piece
      expect(up.buffs!.dpChance).toBeGreaterThan(base.buffs!.dpChance + 0.1);
      expect(up.buffs!.srBoost).toBeGreaterThan(base.buffs!.srBoost);
      expect(up.maxClearable).toBeGreaterThan(base.maxClearable);
    }
  });
});

describe("Taurus Slasher Finisher mechanic", () => {
  it("deals no bonus damage at >= 50% HP and +30%/+32% damage below 50% HP", () => {
    const attacker = new CombatUnit();
    attacker.updateCombatDetails();
    attacker.combatDetails.combatStats.finisher = 0.32;
    attacker.combatDetails.slashMaxDamage = 500;
    attacker.combatDetails.slashAccuracyRating = 1000;
    attacker.combatDetails.combatStats.combatStyleHrid = "/combat_styles/slash";
    attacker.combatDetails.combatStats.damageType = "/damage_types/physical";

    const defender = new CombatUnit();
    defender.updateCombatDetails();
    defender.combatDetails.maxHitpoints = 10000;
    defender.combatDetails.slashEvasionRating = 100;

    // Above 50% HP
    defender.combatDetails.currentHitpoints = 8000;
    const dmgHigh = CombatUtilities.processAttack(attacker, defender).damageDone;

    // Exactly 50% HP (tooltip says "below 50% HP")
    defender.combatDetails.currentHitpoints = 5000;
    const dmgHalf = CombatUtilities.processAttack(attacker, defender).damageDone;
    expect(dmgHalf).toBeCloseTo(dmgHigh, 6);

    // Below 50% HP
    defender.combatDetails.currentHitpoints = 4999;
    const dmgLow = CombatUtilities.processAttack(attacker, defender).damageDone;
    expect(dmgLow / dmgHigh).toBeCloseTo(1.32, 2);
  });

  it("loads finisher from Taurus Slasher ★ on a Player and speeds up labyrinth kills", () => {
    const baseCfg = JSON.parse(JSON.stringify(basePlayerConfig));
    baseCfg.attackLevel = 120;
    baseCfg.meleeLevel = 120;
    baseCfg.abilities = [];
    baseCfg.specialAbility = null;
    baseCfg.equipment["/equipment_types/main_hand"] = null;
    baseCfg.equipment["/equipment_types/off_hand"] = null;
    baseCfg.equipment["/equipment_types/two_hand"] = {
      hrid: "/items/taurus_slasher_refined",
      enhancementLevel: 10,
    };
    const player = buildPlayer(baseCfg);
    player.updateCombatDetails();
    expect(player.combatDetails.combatStats.finisher).toBeCloseTo(0.32);

    // Compare kill time with vs without finisher by temporarily zeroing finisher in cloned gameData
    const gdNoFinisher: GameData = structuredClone(gameData);
    gdNoFinisher.itemDetailMap["/items/taurus_slasher_refined"].equipmentDetail!.combatStats.finisher = 0;

    const withFinisher = simulateLabyrinthFight(
      baseCfg,
      "/monsters/giant_scorpion",
      15,
      [],
      0,
      gameData
    );
    const withoutFinisher = simulateLabyrinthFight(
      baseCfg,
      "/monsters/giant_scorpion",
      15,
      [],
      0,
      gdNoFinisher
    );
    expect(withFinisher.success).toBe(true);
    expect(withoutFinisher.success).toBe(true);
    expect(withFinisher.killTimeNs).toBeLessThan(withoutFinisher.killTimeNs);
  });
});

describe("Belt & Talisman system (combat & skilling)", () => {
  const combatBelt = (...slots: string[][]) => applyCombatWhatIfToConfig(
    basePlayerConfig,
    {
      ...EMPTY_LAB_WHAT_IF,
      beltAndTalismans: {
        beltHrid: "/items/orions_belt", beltEnhancement: 0,
        talismans: slots.map(keys => ({
          typeHrid: "/talisman_types/combat",
          lines: keys.map(key => ({ modifierHrid: "/talisman_modifiers/" + key, grade: 6 })),
        })),
      },
    },
    gameData
  );

  it("uses the strongest copy of each special while ordinary lines stack, including after refresh", () => {
    const cfg = combatBelt(
      ["echo", "smite", "magic_damage", "consistency"],
      ["shatter", "fortify", "overkill", "magic_damage"],
      ["echo", "smite", "fortify"]
    );
    cfg.talismans![0].lines[0].grade = 2;
    cfg.talismans![2].lines[1].grade = 1;
    const player = buildPlayer(cfg);
    const expected = { echo: 0.12, smite: 0.08, consistency: 0.12, shatter: 0.16, fortify: 0.04, overkill: 0.4 };
    player.updateCombatDetails();
    player.clearBuffs();
    const stats = player.combatDetails.combatStats;
    const mods = gameData.talismanModifierDetailMap!;
    for (const key of Object.keys(expected) as (keyof typeof expected)[]) {
      expect(isUnmodeledTalismanModifier(mods["/talisman_modifiers/" + key])).toBe(false);
      expect(stats[key]).toBeCloseTo(expected[key] * 1.2);
    }
    expect(isUnmodeledTalismanModifier(mods["/talisman_modifiers/invigoration"])).toBe(true);
    const plain = buildPlayer(basePlayerConfig);
    plain.updateCombatDetails();
    expect(stats.magicDamage - plain.combatDetails.combatStats.magicDamage).toBeCloseTo(2 * 0.12 * 1.2);
    player.equipment["/equipment_types/belt"] = null;
    player.updateCombatDetails();
    for (const key of Object.keys(expected) as (keyof typeof expected)[]) expect(stats[key]).toBe(0);
  });

  it("uses specials in a Lab fight and never imports carry from another fight", () => {
    const fight = (cfg: typeof basePlayerConfig) =>
      simulateLabyrinthFight(cfg, "/monsters/cyclops", 15, [], 0, gameData);
    const plain = fight(combatBelt());
    const boosted = fight(combatBelt(["smite", "consistency", "shatter", "fortify"]));
    expect(plain.success).toBe(true);
    expect(boosted.killTimeNs).toBeLessThan(plain.killTimeNs);
    expect(fight(combatBelt(["overkill"]))).toEqual(plain);
  });

  it("carries Overkill between real zone encounters", () => {
    const run = (cfg: typeof basePlayerConfig) => {
      const player = buildPlayer(cfg);
      const zone = new Zone("/actions/combat/alligator", 0, gameData);
      const sim = new DeterministicSimulator([player], zone, gameData, { maxSimTimeNs: 180e9 });
      const result = sim.simulate();
      expect(result.encounters).toBeGreaterThan(2);
      return result.playerStats[player.hrid].totalPreClampDamageDealt;
    };
    expect(run(combatBelt(["overkill"]))).toBeGreaterThan(run(combatBelt()));
  });

  it("computes belt slot count and enhancement-scaled talismanPower", () => {
    const mult10 = gameData.enhancementLevelTotalBonusMultiplierTable[10]; // 14.5
    const orionRef = getBeltInfo("/items/orions_belt_refined", 10, gameData)!;
    expect(orionRef.slots).toBe(3);
    expect(orionRef.talismanPower).toBeCloseTo(0.216 + 0.00432 * mult10);

    const basic = getBeltInfo("/items/talisman_belt", 0, gameData)!;
    expect(basic.slots).toBe(1);
    expect(basic.talismanPower).toBeCloseTo(0.1);
  });

  it("caps active talismans to belt slots and scales combat stats by (1 + talismanPower)", () => {
    const talismans = [
      {
        typeHrid: "/talisman_types/combat" as const,
        lines: [
          { modifierHrid: "/talisman_modifiers/magic_damage", grade: 6 }, // 0.12
          { modifierHrid: "/talisman_modifiers/damage_taken", grade: 6 }, // -0.02
          { modifierHrid: "/talisman_modifiers/elemental_resistance", grade: 6 }, // 12 each
          { modifierHrid: "/talisman_modifiers/smite", grade: 6 },
        ],
      },
      {
        typeHrid: "/talisman_types/combat" as const,
        lines: [
          { modifierHrid: "/talisman_modifiers/magic_damage", grade: 6 }, // ignored when slots=1
        ],
      },
    ];

    const stats1Slot = aggregateTalismanStats(
      talismans,
      "/talisman_types/combat",
      1,
      0.2,
      gameData
    );
    expect(stats1Slot.magicDamage).toBeCloseTo(0.12 * 1.2);
    expect(stats1Slot.damageTaken).toBeCloseTo(-0.02 * 1.2);
    expect(stats1Slot.waterResistance).toBeCloseTo(12 * 1.2);
    expect(stats1Slot.natureResistance).toBeCloseTo(12 * 1.2);
    expect(stats1Slot.fireResistance).toBeCloseTo(12 * 1.2);
    expect(stats1Slot.smite).toBeCloseTo(0.08 * 1.2);
  });

  it("applies combat talismans to Player stats (preserving damageTaken with buffs) and boosts lab level", () => {
    const beltCfg = JSON.parse(JSON.stringify(basePlayerConfig));
    beltCfg.equipment["/equipment_types/belt"] = {
      hrid: "/items/orions_belt_refined",
      enhancementLevel: 10,
    };
    beltCfg.talismans = [
      {
        typeHrid: "/talisman_types/combat",
        lines: [
          { modifierHrid: VIRTUAL_COMBAT_STYLE_DAMAGE, grade: 6 },
          { modifierHrid: VIRTUAL_COMBAT_STYLE_ACCURACY, grade: 6 },
          { modifierHrid: "/talisman_modifiers/damage_taken", grade: 6 },
          { modifierHrid: "/talisman_modifiers/critical_damage", grade: 6 },
        ],
      },
      {
        typeHrid: "/talisman_types/combat",
        lines: [
          { modifierHrid: VIRTUAL_COMBAT_STYLE_DAMAGE, grade: 6 },
          { modifierHrid: "/talisman_modifiers/attack_speed", grade: 6 },
          { modifierHrid: "/talisman_modifiers/cast_speed", grade: 6 },
          { modifierHrid: "/talisman_modifiers/critical_rate", grade: 6 },
        ],
      },
      {
        typeHrid: "/talisman_types/combat",
        lines: [
          { modifierHrid: VIRTUAL_COMBAT_STYLE_DAMAGE, grade: 6 },
          { modifierHrid: "/talisman_modifiers/ability_damage", grade: 6 },
          { modifierHrid: "/talisman_modifiers/auto_attack_damage", grade: 6 },
          { modifierHrid: "/talisman_modifiers/armor", grade: 6 },
        ],
      },
    ];

    const plainPlayer = buildPlayer(basePlayerConfig);
    plainPlayer.updateCombatDetails();

    const talPlayer = buildPlayer(beltCfg);
    talPlayer.updateCombatDetails();

    const orion = getBeltInfo("/items/orions_belt_refined", 10, gameData)!;
    expect(talPlayer.combatDetails.combatStats.damageTaken).toBeCloseTo(
      -0.02 * (1 + orion.talismanPower)
    );

    // Ensure adding a curse damage_taken buff adds to (does not overwrite) talisman damageTaken
    talPlayer.addBuff(
      new Buff({
        uniqueHrid: "/buff_uniques/curse_test",
        typeHrid: "/buff_types/damage_taken",
        flatBoost: 0.05,
        flatBoostLevelBonus: 0,
        ratioBoost: 0,
        ratioBoostLevelBonus: 0,
        duration: 10e9,
        startTime: 0,
      }),
      0
    );
    expect(talPlayer.combatDetails.combatStats.damageTaken).toBeCloseTo(
      0.05 - 0.02 * (1 + orion.talismanPower)
    );
    talPlayer.clearBuffs();
    talPlayer.clearCCs();
    expect(talPlayer.combatDetails.combatStats.damageTaken).toBeCloseTo(
      -0.02 * (1 + orion.talismanPower)
    );

    // Verify labyrinth combat level increases significantly with Orion's Belt + 3 G6 talismans
    const baseRes = findMaxLabyrinthLevel(
      basePlayerConfig,
      "/monsters/cyclops",
      [],
      0,
      gameData,
      100
    );
    const talRes = findMaxLabyrinthLevel(
      beltCfg,
      "/monsters/cyclops",
      [],
      0,
      gameData,
      100
    );
    expect(talRes.maxLevel).toBeGreaterThan(baseRes.maxLevel + 5);
  });

  it("applies skilling talismans (including dynamic active-skill lines) to labyrinth skill rooms", () => {
    const beltAndTalismans: BeltAndTalismansConfig = {
      beltHrid: "/items/orions_belt_refined",
      beltEnhancement: 10,
      talismans: [
        {
          typeHrid: "/talisman_types/skilling",
          lines: labTalismanPreset("/talisman_types/skilling").map(modifierHrid => ({ modifierHrid, grade: 6 })),
        },
      ],
    };

    const baseLevels = { "/skills/milking": 120, "/skills/enhancing": 120 };
    const baseThresholds = computeAllSkillThresholds(fullCharRaw, gameData, baseLevels, null);
    const talThresholds = computeAllSkillThresholds(fullCharRaw, gameData, baseLevels, null, undefined, {
      beltAndTalismans,
    });

    const baseMilk = baseThresholds.find((s) => s.name === "Milking")!;
    const talMilk = talThresholds.find((s) => s.name === "Milking")!;
    const baseEnh = baseThresholds.find((s) => s.name === "Enhancing")!;
    const talEnh = talThresholds.find((s) => s.name === "Enhancing")!;

    const powerMult = 1 + getBeltInfo("/items/orions_belt_refined", 10, gameData)!.talismanPower;
    expect(talMilk.buffs!.srBoost - baseMilk.buffs!.srBoost).toBeCloseTo(0.04 * powerMult);
    expect(talMilk.buffs!.actionSpeed - baseMilk.buffs!.actionSpeed).toBeCloseTo((0.08 + 0.04) * powerMult);
    expect(talMilk.buffs!.efficiency - baseMilk.buffs!.efficiency).toBeCloseTo(0.08 * powerMult);
    expect(talMilk.maxClearable).toBeGreaterThan(baseMilk.maxClearable);

    // Enhancing has no efficiency modifier in game data, so efficiency delta must be 0
    expect(talEnh.buffs!.efficiency - baseEnh.buffs!.efficiency).toBeCloseTo(0);
    expect(talEnh.buffs!.srBoost - baseEnh.buffs!.srBoost).toBeCloseTo(0.04 * powerMult);
    expect(talEnh.buffs!.actionSpeed - baseEnh.buffs!.actionSpeed).toBeCloseTo(0.12 * powerMult);
    expect(talEnh.maxClearable).toBeGreaterThan(baseEnh.maxClearable);
  });

  it("does not count retired saved lines or apply a second Challenge Success bonus", () => {
    const stats = aggregateTalismanStats([{
      typeHrid: "/talisman_types/skilling",
      lines: [
        { modifierHrid: VIRTUAL_SKILL_CHALLENGE_SUCCESS, grade: 6 },
        { modifierHrid: "/talisman_modifiers/milking_challenge_success", grade: 6 },
        { modifierHrid: "/talisman_modifiers/skilling_challenge_success", grade: 4 },
      ],
    }], "/talisman_types/skilling", 1, 0, gameData, { skillName: "milking" });
    expect(stats).toEqual({ skillingChallengeSuccess: 0.025 });
  });
});

describe("Belt and talisman imports", () => {
  const combat = {
    id: 41, slotIndex: 0, talismanTypeHrid: "/talisman_types/combat",
    modifiers: [{ hrid: "/talisman_modifiers/critical_rate", grade: 6 }],
  };
  const skilling = {
    id: 42, slotIndex: 1, talismanTypeHrid: "/talisman_types/skilling",
    modifiers: [
      { hrid: "/talisman_modifiers/skilling_challenge_success", grade: 4 },
      { hrid: "/talisman_modifiers/milking_speed", grade: 6 },
    ],
  };
  const belt = { itemHrid: "/items/talisman_belt", enhancementLevel: 10 };
  const wearableMap = { "/item_locations/belt": "1::/item_locations/inventory::/items/talisman_belt::2" };
  const power = 1 + 0.1 + 0.002 * 14.5;
  const raw = {
    ...fullCharRaw,
    characterItems: [belt],
    characterTalismans: [skilling, combat],
    characterLoadoutMap: {
      mage: { actionTypeHrid: "/action_types/combat", wearableMap, talismanIdMap: { 1: 41, 2: 0 } },
      empty: { actionTypeHrid: "/action_types/combat", wearableMap, talismanIdMap: { 1: 0, 2: 41 } },
      milk: { actionTypeHrid: "/action_types/milking", wearableMap, talismanIdMap: { 1: 42 } },
    },
  };

  it("uses assigned IDs, empty slots and the highest owned enhancement for each loadout", () => {
    const parsed = parseFullCharacterData(JSON.stringify(raw), gameData);
    const [assigned, empty] = parsed.combatLoadouts.map(l => buildPlayer(l.config));
    assigned.updateCombatDetails();
    empty.updateCombatDetails();
    expect(assigned.combatDetails.combatStats.criticalRate).toBeCloseTo(0.024 * power, 6);
    expect(empty.combatDetails.combatStats.criticalRate).toBe(0);
    expect(parsed.gearPool.get("/equipment_types/belt")).toEqual([{ hrid: belt.itemHrid, enhancementLevel: 10 }]);
    const milk = computeSkillBuffs("milking", raw, gameData);
    const base = computeSkillBuffs("milking", { ...raw, characterTalismans: [] }, gameData);
    expect(milk.srBoost - base.srBoost).toBeCloseTo(0.025 * power, 6);
    expect(milk.actionSpeed - base.actionSpeed).toBeCloseTo(0.08 * power, 6);
    const exact = structuredClone(raw);
    Object.assign(exact.characterLoadoutMap.milk, { useExactEnhancement: true });
    expect(computeSkillBuffs("milking", exact, gameData).actionSpeed - base.actionSpeed)
      .toBeCloseTo(0.08 * (1.1 + 0.002 * 2.1), 6);
  });

  it("replaces imported socket assignments when testing a different belt", () => {
    const beltAndTalismans = { beltHrid: "/items/dragon_belt", beltEnhancement: 10, talismans: [] };
    const noLines = computeSkillBuffs("milking", raw, gameData, undefined, { beltAndTalismans });
    expect(noLines).toEqual(computeSkillBuffs("milking", { ...raw, characterTalismans: [] }, gameData));
    const parsed = parseFullCharacterData(JSON.stringify(raw), gameData);
    const result = applyCombatWhatIfToCharData(parsed, { ...EMPTY_LAB_WHAT_IF, beltAndTalismans }, gameData);
    expect(result.combatLoadouts[0].config.talismans).toEqual([]);
    expect(parsed.combatLoadouts[0].config.talismans).toHaveLength(1);
  });

  it("reads equipped gear and slots in single-player exports without equipping inventory", () => {
    const equipped = { ...belt, itemLocationHrid: "/item_locations/belt" };
    const worn = { ...combat, slotIndex: 1 };
    const native = parsePlayerData(JSON.stringify({
      ...fullCharRaw,
      characterItems: [{ ...belt, enhancementLevel: 19 }, equipped],
      characterTalismans: [combat, worn],
    }), gameData);
    const simple = parsePlayerData(JSON.stringify({
      player: { equipment: [equipped], talismans: [worn] },
    }), gameData);
    const mapped = parsePlayerData(JSON.stringify({
      player: { equipment: simple.equipment, talismans: simple.talismans },
    }), gameData);
    for (const config of [native, simple, mapped]) {
      expect(config.equipment["/equipment_types/belt"]).toEqual({ hrid: belt.itemHrid, enhancementLevel: 10 });
      expect(config.talismans).toHaveLength(1);
      const player = buildPlayer(config);
      player.updateCombatDetails();
      expect(player.combatDetails.combatStats.criticalRate).toBeCloseTo(0.024 * power, 6);
    }
    const inventory = parsePlayerData(JSON.stringify(raw), gameData);
    expect(inventory.equipment["/equipment_types/belt"]).toBeUndefined();
  });
});

describe("Lab What-If combat config transformers", () => {
  it("applies style-filtered combat overrides and injects items into optimizer gearPool", () => {
    const parsed = parseFullCharacterData(playerJson, gameData);
    const whatIf: LabWhatIfState = {
      ...EMPTY_LAB_WHAT_IF,
      combatGearOverrides: [
        {
          id: "1",
          slotHrid: "/equipment_types/hands",
          itemHrid: "/items/gemini_gloves_refined",
          enhancementLevel: 12,
          styleFilter: "magic",
        },
        {
          id: "2",
          slotHrid: "/equipment_types/off_hand",
          itemHrid: "/items/orions_shield_refined",
          enhancementLevel: 10,
          styleFilter: "ranged",
        },
      ],
      beltAndTalismans: {
        beltHrid: "/items/orions_belt_refined",
        beltEnhancement: 10,
        talismans: [
          {
            typeHrid: "/talisman_types/combat",
            lines: [{ modifierHrid: VIRTUAL_COMBAT_STYLE_DAMAGE, grade: 6 }],
          },
        ],
      },
    };

    const magicCfg = applyCombatWhatIfToConfig(basePlayerConfig, whatIf, gameData);
    expect(magicCfg.equipment["/equipment_types/hands"]).toEqual({
      hrid: "/items/gemini_gloves_refined",
      enhancementLevel: 12,
    });
    expect(magicCfg.equipment["/equipment_types/belt"]).toEqual({
      hrid: "/items/orions_belt_refined",
      enhancementLevel: 10,
    });
    expect(magicCfg.talismans).toHaveLength(1);

    const nextChar = applyCombatWhatIfToCharData(parsed, whatIf, gameData);
    expect(
      nextChar.gearPool
        .get("/equipment_types/hands")
        ?.some((it) => it.hrid === "/items/gemini_gloves_refined" && it.enhancementLevel === 12)
    ).toBe(true);
    expect(
      nextChar.gearPool
        .get("/equipment_types/off_hand")
        ?.some((it) => it.hrid === "/items/orions_shield_refined" && it.enhancementLevel === 10)
    ).toBe(true);
  });
});
