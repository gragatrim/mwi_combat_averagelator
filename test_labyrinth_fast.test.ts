import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import type { GameData, PlayerConfig } from "./src/engine/types";
import { createWasmFight } from "./src/engine/labyrinth/duelBridge";
import { createLabFight } from "./src/engine/labyrinth/fight";
import {
  buildCrateBuffs,
  buildLabyrinthUpgradeBuffs,
  buildShrineBuffs,
  findMaxLabyrinthLevel,
  getLabyrinthMonsters,
  simulateLabyrinthFight,
} from "./src/features/labyrinthSimulator";
import { parseFullCharacterData } from "./src/data/fullCharacterData";
import {
  collectLabResults,
  createLabSearch,
  labWeaponJobs,
  optimizeLabyrinthLoadouts,
  type LabSearchOptions,
  type LabSearchPlan,
} from "./src/optimizer/labyrinthOptimizer";

const game: GameData = JSON.parse(
  readFileSync("public/init_client_data.json", "utf8"),
);
const wasm = new WebAssembly.Module(
  readFileSync("src/engine/labyrinth/duel.wasm"),
);
const cyclops = "/monsters/cyclops";
const buffs = [
  ...buildCrateBuffs("expert", "advanced"),
  ...buildLabyrinthUpgradeBuffs({
    combatDamage: 3,
    attackSpeed: 4,
    castSpeed: 1,
    criticalRate: 2,
  }),
  ...buildShrineBuffs({ force: 2, tempo: 2, spirit: 3 }, game),
];
const trident = { hrid: "/items/blazing_trident", enhancementLevel: 12 };
const bow = { hrid: "/items/cursed_bow", enhancementLevel: 10 };
function ability(name: string) {
  const hrid = "/abilities/" + name;
  return {
    hrid,
    level: 40,
    triggers: game.abilityDetailMap[hrid].defaultCombatTriggers ?? [],
  };
}

function player(): PlayerConfig {
  return {
    hrid: "lab-test",
    staminaLevel: 145,
    intelligenceLevel: 160,
    attackLevel: 150,
    defenseLevel: 153,
    meleeLevel: 141,
    rangedLevel: 151,
    magicLevel: 163,
    equipment: {
      "/equipment_types/main_hand": trident,
      "/equipment_types/belt": {
        hrid: "/items/orions_belt",
        enhancementLevel: 8,
      },
      "/equipment_types/body": {
        hrid: "/items/anchorbound_plate_body_refined",
        enhancementLevel: 10,
      },
    },
    talismans: [
      {
        typeHrid: "/talisman_types/combat",
        lines: ["fortify", "echo", "smite"].map((name) => ({
          modifierHrid: "/talisman_modifiers/" + name,
          grade: 6,
        })),
      },
    ],
    abilities: [
      ability("fireball"),
      ability("firestorm"),
      ability("heal"),
      null,
    ],
    specialAbility: ability("invincible"),
    food: [],
    drinks: [],
    houseRooms: {},
    achievements: {},
  };
}

describe("fast Labyrinth encounters", () => {
  it("matches full simulator outcomes and exact kill times for all monsters", () => {
    // Use the strict bridge here. An accidental fallback must fail this test.
    const fight = createWasmFight(wasm, game, buffs);
    const config = player();
    for (const monster of getLabyrinthMonsters(game)) {
      for (const level of [15, 90, 230]) {
        expect(fight(config, monster, level), monster + " " + level).toEqual(
          simulateLabyrinthFight(config, monster, level, buffs, 0, game),
        );
      }
    }
  }, 20000);

  it("refreshes Expose even when recasting Provoke at the same strength", () => {
    const config = player();
    config.abilities = [];
    config.specialAbility = { ...ability("provoke"), triggers: [] };
    const monster = "/monsters/frost_sniper";
    const expected = simulateLabyrinthFight(
      config,
      monster,
      15,
      buffs,
      0,
      game,
    );
    expect(expected.success).toBe(true);
    expect(expected.killTimeNs).toBeGreaterThan(65e9);
    expect(createWasmFight(wasm, game, buffs)(config, monster, 15)).toEqual(
      expected,
    );
  });

  it("reads gear, ability and trigger changes during a search and resets buffs on the next search", () => {
    const config = player();
    const fast = createWasmFight(wasm, game, buffs);
    fast(config, cyclops, 70);
    config.equipment["/equipment_types/main_hand"] = null;
    config.equipment["/equipment_types/two_hand"] = bow;
    config.abilities = [ability("quick_shot"), ability("puncture"), null, null];
    config.specialAbility = {
      ...ability("invincible"),
      triggers: [
        {
          dependencyHrid: "/combat_trigger_dependencies/self",
          conditionHrid: "/combat_trigger_conditions/invincible_armor",
          comparatorHrid: "/combat_trigger_comparators/is_inactive",
          value: 0,
        },
      ],
    };
    expect(fast(config, cyclops, 70)).toEqual(
      simulateLabyrinthFight(config, cyclops, 70, buffs, 0, game),
    );
    const unbuffed = createWasmFight(wasm, game, []);
    expect(unbuffed(config, cyclops, 70)).toEqual(
      simulateLabyrinthFight(config, cyclops, 70, [], 0, game),
    );
    expect(
      findMaxLabyrinthLevel(
        config,
        cyclops,
        buffs,
        0,
        game,
        360,
        undefined,
        0.9,
        fast,
      ),
    ).toEqual(
      findMaxLabyrinthLevel(
        config,
        cyclops,
        buffs,
        0,
        game,
        360,
        undefined,
        0.9,
      ),
    );
  }, 20000);

  it("falls back when the asset is unavailable or a custom monster enrages early", () => {
    const config = player();
    const custom = {
      ...game,
      combatMonsterDetailMap: {
        ...game.combatMonsterDetailMap,
        [cyclops]: {
          ...game.combatMonsterDetailMap[cyclops],
          enrageTime: 60e9,
        },
      },
    };
    const expected = simulateLabyrinthFight(
      config,
      cyclops,
      55,
      buffs,
      0,
      custom,
    );
    expect(expected.success).toBe(true);
    expect(() =>
      createWasmFight(wasm, custom, buffs)(config, cyclops, 55),
    ).toThrow();
    for (const module of [wasm, null]) {
      expect(
        createLabFight(module, custom, buffs, 0)(config, cyclops, 55),
      ).toEqual(expected);
    }
  });
});

function options(): LabSearchOptions {
  const charData = parseFullCharacterData(
    JSON.stringify({
      characterLoadoutMap: {
        test: { actionTypeHrid: "/action_types/combat", name: "test" },
      },
    }),
    game,
  );
  const config = player();
  config.abilities = [null, null, null, null];
  config.specialAbility = null;
  charData.combatLoadouts[0].config = config;
  charData.gearPool.set("/equipment_types/main_hand", [trident]);
  charData.gearPool.set("/equipment_types/two_hand", [bow]);
  charData.abilityLevels.set("/abilities/fireball", 35);
  return {
    charData,
    defaultLoadoutId: "test",
    monsterOverrides: {},
    successRate: 0.9,
    bestGearMode: "owned",
    useBestAbilities: false,
    singleMonsterHrid: cyclops,
    ownedBackOnly: false,
  };
}

describe("weapon search", () => {
  it("merges out-of-order jobs into the same full result as sequential search", () => {
    const input = options();
    const search = createLabSearch(
      input,
      game,
      buffs,
      0,
      createWasmFight(wasm, game, buffs),
    );
    const plan = search.plan();
    const jobs = Array.from(labWeaponJobs(plan));
    expect(jobs).toHaveLength(2);
    const merge = collectLabResults(plan);
    for (const job of jobs.reverse())
      merge.accept(search.searchWeapon(job.monsterIndex, job.weaponIndex));
    expect(merge.result()).toEqual(
      optimizeLabyrinthLoadouts(
        input.charData,
        "test",
        {},
        buffs,
        0,
        game,
        input.successRate,
        undefined,
        "owned",
        false,
        cyclops,
      ),
    );
  }, 30000);

  it("breaks ties in favor of baseline then original weapon order", () => {
    const baseline = {
      monsterHrid: cyclops,
      weaponCount: 2,
      config: player(),
      maxLevel: 80,
      rawMaxLevel: 90,
      killTimeNs: 100e9,
    };
    const plan: LabSearchPlan = { baselines: [baseline], simRuns: 8 };
    for (const level of [80, 81]) {
      const merge = collectLabResults(plan);
      for (const i of [1, 0]) {
        merge.accept({
          ...baseline,
          maxLevel: level,
          config: { ...baseline.config, hrid: "weapon-" + i },
          weaponIndex: i,
          monsterIndex: 0,
          simRuns: 2,
        });
      }
      const result = merge.result();
      expect(result.monsterResults[0].optimizedConfig.hrid).toBe(
        level === 80 ? "lab-test" : "weapon-0",
      );
      expect(result.totalSimRuns).toBe(12);
    }
  });

  it("finishes when the all-monster +10R baseline skips every weapon", () => {
    const search = createLabSearch(
      { ...options(), bestGearMode: "best10R", singleMonsterHrid: null },
      game,
      buffs,
      0,
      () => ({ success: true, killTimeNs: 1e9 }),
    );
    const plan = search.plan();
    expect([...labWeaponJobs(plan)]).toEqual([]);
    const result = collectLabResults(plan).result();
    expect(result.monsterResults.length).toBe(
      getLabyrinthMonsters(game).length,
    );
    expect(result.baselineTotalLevels).toBe(result.optimizedTotalLevels);
  });
});
