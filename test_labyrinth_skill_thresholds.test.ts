import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import type { GameData } from "./src/engine/types";
import { generateAnalysis } from "./src/features/labyrinthAnalyzer";
import { calcSkillRoomProb, estimateSuccessRate } from "./src/features/labyrinthAnalyzer/markovChain";
import { computeSkillBuffs } from "./src/features/labyrinthAnalyzer/skillBuffs";

const game: GameData = JSON.parse(readFileSync("public/init_client_data.json", "utf8"));
const equipment = [
  // Slot, item, saved enhancement, highest owned enhancement.
  ["back", "artificer_cape_refined", 5, 5],
  ["body", "cheesemakers_top", 7, 7],
  ["legs", "cheesemakers_bottoms", 8, 0],
  ["cheesesmithing_tool", "celestial_hammer", 6, 6],
  ["neck", "philosophers_necklace", 10, 10],
  ["off_hand", "eye_watch", 0, 10],
] as const;
const efficiency = (flatBoost: number) => ({ typeHrid: "/buff_types/efficiency", flatBoost });
const character = {
  characterSkills: [{ skillHrid: "/skills/cheesesmithing", level: 132 }],
  characterInfo: {
    labyrinthSkillingSuccessLevel: 12, labyrinthSkillingDoubleProgressLevel: 12,
    labyrinthSkillActionSpeedLevel: 12, labyrinthSkillingEfficiencyLevel: 12,
  },
  labyrinth: { teaCrateItemHrid: "/items/expert_tea_crate" },
  characterSetting: { labyrinthLoadoutCheesesmithing: 1, labyrinthSkipCheesesmithing: 113 },
  characterLoadoutMap: {
    1: {
      useExactEnhancement: false,
      wearableMap: Object.fromEntries(equipment.map(([slot, item, saved]) =>
        ["/item_locations/" + slot, "1::/item_locations/inventory::/items/" + item + "::" + saved])),
    },
  },
  characterItems: [
    ...equipment.map(([, item, , enhancementLevel]) => ({ itemHrid: "/items/" + item, enhancementLevel, count: 1 })),
    { itemHrid: "/items/eye_watch", enhancementLevel: 0, count: 1 },
    { itemHrid: "/items/cheesemakers_bottoms", enhancementLevel: 8, count: 0 },
  ],
  houseActionTypeBuffsMap: { "/action_types/cheesesmithing": [efficiency(0.12)] },
  achievementActionTypeBuffsMap: { "/action_types/cheesesmithing": [efficiency(0.02)] },
  communityActionTypeBuffsMap: { "/action_types/cheesesmithing": [efficiency(0.197)] },
  guildActionTypeBuffsMap: { "/action_types/cheesesmithing": [
    efficiency(0.025), { typeHrid: "/buff_types/action_speed", flatBoost: 0.035 },
  ] },
};

describe("Labyrinth skilling clear targets", () => {
  it("floors progress for each success and applies the 5% minimum to individual actions", () => {
    const sr = estimateSuccessRate(100, 250, 0.2);
    expect(sr).toBe(0.05);
    expect(calcSkillRoomProb(30, 10.9, 10000, sr, 0, 30000)).toBeCloseTo(sr ** 3, 8);
    expect(calcSkillRoomProb(32, 10.9, 10000, sr, 0, 30000)).toBe(0);
  });

  it("uses owned gear in both directions and counts Challenge Success once per action", () => {
    const buffs = computeSkillBuffs("cheesesmithing", character, game);
    const level = 132 + buffs.levelBoost;
    expect(level).toBe(147);
    expect(buffs.srBoost).toBeCloseTo(0.34592 + 0.06 + 0.06, 8);
    expect(buffs.actionSpeed).toBeCloseTo(1.5533, 8);
    expect(buffs.efficiency).toBeCloseTo(1.0282, 8);
    const sr = estimateSuccessRate(level, 262, buffs.srBoost);
    expect(sr).toBeCloseTo(0.221144, 8);
    const clear = calcSkillRoomProb(2620, level * (1 + buffs.efficiency),
      10000 / (1 + buffs.actionSpeed), sr, buffs.dpChance);
    expect(clear).toBeCloseTo(0.3864256262, 8);
  });

  it.each([
    [0.10, 269, 123],
    [0.33, 263, 117],
    [0.50, 258, 112],
    [0.75, 250, 104],
    [0.90, 242, 96],
    [0.95, 238, 92],
    [0.99, 232, 86],
  ])("applies the %s target to floor analysis and the first skipped level", (targetClearRate, maxClearable, threshold) => {
    const analysis = generateAnalysis(character, null, game, { targetClearRate });
    expect(analysis.skillData[0]).toMatchObject({ maxClearable, threshold, igMaxClearable: 259 });
    expect(analysis.skipRecommendations).toContainEqual(expect.objectContaining({
      name: "Cheesesmithing", currentThreshold: 113, recommendedThreshold: threshold, maxClearable,
    }));
  });

  it("keeps the default at 50% and honors exact saved levels", () => {
    expect(generateAnalysis(character, null, game).skillData[0].maxClearable).toBe(258);
    const exact = structuredClone(character);
    exact.characterLoadoutMap[1].useExactEnhancement = true;
    exact.characterLoadoutMap[1].wearableMap["/item_locations/legs"] = "1::/item_locations/inventory::/items/cheesemakers_bottoms::0";
    const buffs = computeSkillBuffs("cheesesmithing", exact, game);
    expect(buffs.srBoost).toBeCloseTo(0.46592 - 0.0006 * 14.5, 8);
  });

  it("includes applicable non-equipment buffs without stacking ordinary drinks or current gear", () => {
    const speed = { typeHrid: "/buff_types/action_speed", flatBoost: 0.08 };
    const buffs = computeSkillBuffs("enhancing", {
      characterLoadoutMap: { skill: { actionTypeHrid: "/action_types/enhancing", wearableMap: {} } },
      houseActionTypeBuffsMap: { "/action_types/enhancing": [
        speed, { typeHrid: "/buff_types/enhancing_success", ratioBoost: 0.004 },
      ] },
      communityActionTypeBuffsMap: { "/action_types/enhancing": [speed] },
      equipmentActionTypeBuffsMap: { "/action_types/enhancing": [speed] },
      consumableActionTypeBuffsMap: { "/action_types/enhancing": [speed] },
    }, game);
    expect(buffs.srBoost).toBeCloseTo(0.004, 8);
    expect(buffs.actionSpeed).toBeCloseTo(0.16, 8);
  });
});
