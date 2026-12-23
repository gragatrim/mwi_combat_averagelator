// Vitest test: parse full character data and run labyrinth with per-monster loadouts
// Usage: npx vitest run test_full_char_lab.test.ts

import { describe, it, expect } from "vitest";
import { readFileSync } from "fs";
import type { GameData, PlayerConfig } from "./src/engine/types";
import { parseFullCharacterData } from "./src/data/fullCharacterData";
import {
  buildCrateBuffs,
  findAllLabyrinthLevels,
  getLabyrinthMonsters,
  findMaxLabyrinthLevel,
} from "./src/features/labyrinthSimulator";

const gameData: GameData = JSON.parse(
  readFileSync("public/init_client_data.json", "utf-8")
);

const fullCharJson = readFileSync(
  "live_data/gragatrim_full_char_data.json",
  "utf-8"
);

describe("Full Character Data + Labyrinth", () => {
  it("should parse full character data with combat loadouts", () => {
    const parsed = parseFullCharacterData(fullCharJson, gameData);

    expect(parsed.hrid).toBe("gragatrim");
    const source = JSON.parse(fullCharJson).characterLoadoutMap as Record<string, { actionTypeHrid: string }>;
    const combatIds = Object.keys(source).filter(id => source[id].actionTypeHrid === "/action_types/combat");
    expect(parsed.combatLoadouts.map(l => l.id)).toEqual(combatIds);

    // Check that each loadout has a valid PlayerConfig
    for (const loadout of parsed.combatLoadouts) {
      expect(loadout.id).toBeTruthy();
      expect(loadout.name).toBeTruthy();
      expect(loadout.config.hrid).toBe("gragatrim");
      expect(loadout.config.staminaLevel).toBeGreaterThan(1);
      expect(loadout.config.equipment).toBeDefined();
      expect(loadout.config.abilities).toBeDefined();
    }

    // Check labyrinth crate detection
    expect(parsed.labyrinthCrates.coffeeCrate).toBe(
      "/items/expert_coffee_crate"
    );
    expect(parsed.labyrinthCrates.foodCrate).toBe("/items/expert_food_crate");
  });

  it("should find labyrinth-specific loadouts by name", () => {
    const raw = JSON.parse(fullCharJson);
    delete raw.characterSetting;
    const parsed = parseFullCharacterData(JSON.stringify(raw), gameData);
    for (const monster of getLabyrinthMonsters(gameData)) {
      const id = parsed.labyrinthMonsterLoadouts[monster];
      const assigned = parsed.combatLoadouts.find(l => l.id === id);
      expect(assigned?.name.toLowerCase()).toBe(monster.split("/").pop()!.replaceAll("_", " "));
    }
  });

  it("should parse labyrinth per-monster loadout assignments", () => {
    const parsed = parseFullCharacterData(fullCharJson, gameData);
    const monsterLoadouts = parsed.labyrinthMonsterLoadouts;

    console.log("Labyrinth monster loadouts:", monsterLoadouts);

    // Should have assignments for labyrinth monsters
    const labMonsters = getLabyrinthMonsters(gameData);
    const assignedMonsters = Object.keys(monsterLoadouts);

    // Every assigned monster should be a valid labyrinth monster
    for (const monsterHrid of assignedMonsters) {
      expect(labMonsters).toContain(monsterHrid);
    }

    // All assignments should reference valid combat loadouts
    const loadoutIds = new Set(parsed.combatLoadouts.map((l) => l.id));
    for (const [monsterHrid, loadoutId] of Object.entries(monsterLoadouts)) {
      expect(loadoutIds.has(loadoutId)).toBe(true);
      const loadout = parsed.combatLoadouts.find((l) => l.id === loadoutId);
      console.log(
        `  ${monsterHrid.split("/").pop()} -> ${loadout?.name} (${loadoutId})`
      );
    }

    // Should have at least some assignments
    expect(assignedMonsters.length).toBeGreaterThan(0);
  });

  it("should run labyrinth with a single loadout", { timeout: 30_000 }, () => {
    const parsed = parseFullCharacterData(fullCharJson, gameData);
    const rangedLab = parsed.combatLoadouts.find(l => {
      const weapon = l.config.equipment["/equipment_types/two_hand"] ?? l.config.equipment["/equipment_types/main_hand"];
      return weapon && gameData.itemDetailMap[weapon.hrid].equipmentDetail?.combatStats.combatStyleHrids?.includes("/combat_styles/ranged")
        && Object.values(parsed.labyrinthMonsterLoadouts).includes(l.id);
    });
    expect(rangedLab).toBeTruthy();

    const crateBuffs = buildCrateBuffs("expert", "expert");
    const result = findMaxLabyrinthLevel(
      rangedLab!.config,
      "/monsters/cyclops",
      crateBuffs,
      0,
      gameData,
      300
    );

    console.log("Ranged lab vs cyclops:", result);
    expect(result.maxLevel).toBeGreaterThan(0);
  });

  it(
    "should run labyrinth with per-monster loadouts",
    { timeout: 120_000 },
    () => {
      const parsed = parseFullCharacterData(fullCharJson, gameData);
      const loadouts = parsed.combatLoadouts;
      const crateBuffs = buildCrateBuffs("expert", "expert");

      // Use first loadout as default
      const defaultConfig = loadouts[0].config;

      // Assign specific loadouts for some monsters
      const monsterLoadoutMap: Record<string, PlayerConfig> = {};
      const rangedLab = loadouts.find((l) =>
        l.name.toLowerCase().includes("ranged lab")
      );
      const fireLab = loadouts.find((l) =>
        l.name.toLowerCase().includes("fire lab")
      );

      if (rangedLab) {
        monsterLoadoutMap["/monsters/cyclops"] = rangedLab.config;
        monsterLoadoutMap["/monsters/giant_scorpion"] = rangedLab.config;
      }
      if (fireLab) {
        monsterLoadoutMap["/monsters/salamander"] = fireLab.config;
      }

      const results = findAllLabyrinthLevels(
        defaultConfig,
        crateBuffs,
        0,
        gameData,
        300,
        (p) =>
          process.stdout.write(
            `  ${p.monsterHrid.split("/").pop()}: level ${p.currentLevel}   \r`
          ),
        monsterLoadoutMap
      );

      console.log("\n\n=== Per-Monster Loadout Results ===");
      for (const r of results.sort((a, b) => b.maxLevel - a.maxLevel)) {
        const name = r.monsterHrid.split("/").pop();
        const killSec = (r.killTimeNs / 1e9).toFixed(1);
        const loadoutUsed = monsterLoadoutMap[r.monsterHrid]
          ? "override"
          : "default";
        console.log(
          `  ${name}: level ${r.maxLevel}, kill ${killSec}s (${loadoutUsed})`
        );
      }

      expect(results.length).toBe(10);
      const total = results.reduce((s, r) => s + r.maxLevel, 0);
      console.log(`  Total: ${total}`);
      expect(total).toBeGreaterThan(0);
    }
  );
});
