import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import CombatUnit from "./src/engine/combatUnit";
import Ability from "./src/engine/ability";
import Buff from "./src/engine/buff";
import Monster from "./src/engine/monster";
import { LABYRINTH_MONSTER_HRIDS } from "./src/features/labyrinthAnalyzer/constants";
import CombatUtilities from "./src/engine/combatUtilities";
import DeterministicSimulator from "./src/engine/deterministicSimulator";
import { estimateSuccessRate } from "./src/features/labyrinthAnalyzer/markovChain";
import { computeSkillBuffs } from "./src/features/labyrinthAnalyzer/skillBuffs";
import type { GameData } from "./src/engine/types";

const data: GameData = JSON.parse(readFileSync("public/init_client_data.json", "utf8"));
const unit = () => { const u = new CombatUnit(); u.updateCombatDetails(); u.combatDetails.currentHitpoints = 1e8; return u; };
// Exercise private effect handlers without starting a full event loop.
const simulator = () => {
  const s = Object.create(DeterministicSimulator.prototype) as any;
  s.simulationTime = 0;
  s.events = [];
  s.eventQueue = { addEvent: (e: unknown) => s.events.push(e) };
  return s;
};

describe("Labyrinth test patch", () => {
  it("uses a 70% base success rate", () => {
    expect(estimateSuccessRate(100, 100, 0)).toBe(0.70);
  });

  it("extracts Challenge Success and enhancement stats from real skilling gear", () => {
    const items = Object.values(data.itemDetailMap).filter(i =>
      (i.equipmentDetail?.noncombatStats?.milkingChallengeSuccess ?? 0) > 0);
    expect(items.some(i => i.hrid === "/items/celestial_brush")).toBe(true);
    expect(items.length).toBeGreaterThan(3);
    for (const item of items) {
      const char = { characterLoadoutMap: { skill: {
        actionTypeHrid: "/action_types/milking", wearableMap: { tool: `a::b::${item.hrid}::5` },
      } } };
      const actual = computeSkillBuffs("milking", char, data);
      const mult5 = data.enhancementLevelTotalBonusMultiplierTable[5];
      const expected = (item.equipmentDetail!.noncombatStats!.milkingChallengeSuccess ?? 0) +
        mult5 * (item.equipmentDetail!.noncombatEnhancementBonuses?.milkingChallengeSuccess ?? 0);
      expect(actual.srBoost).toBeCloseTo(expected);
      expect(estimateSuccessRate(100, 120, actual.srBoost)).toBeGreaterThan(estimateSuccessRate(100, 120, 0));
    }
  });

  it("extracts generic Challenge Success even when only an enhancement stat exists", () => {
    const gd = structuredClone(data);
    const item = gd.itemDetailMap["/items/celestial_brush"];
    item.equipmentDetail!.noncombatStats = {};
    item.equipmentDetail!.noncombatEnhancementBonuses = { skillingChallengeSuccess: 0.01 };
    const char = { characterLoadoutMap: { skill: {
      actionTypeHrid: "/action_types/milking", wearableMap: { tool: "a::b::/items/celestial_brush::5" },
    } } };
    const mult5 = gd.enhancementLevelTotalBonusMultiplierTable[5];
    expect(computeSkillBuffs("milking", char, gd).srBoost).toBeCloseTo(0.01 * mult5);
  });

  it("uses 25% remaining cooldown for fast abilities and 50% otherwise, with haste", () => {
    const fast = new Set(["critical_aura", "fierce_aura", "guardian_aura", "mystic_aura", "speed_aura", "insanity", "invincible", "promote", "revive"]);
    for (const hrid of Object.keys(data.abilityDetailMap)) {
      const u = unit();
      const ability = new Ability(data, hrid, 1);
      u.abilities = [ability];
      u.combatDetails.combatStats.abilityHaste = 25;
      u.resetCooldowns(1e9);
      const cd = ability.cooldownDuration * 100 / 125;
      const fraction = fast.has(hrid.split("/").pop()!) ? 0.75 : 0.5;
      expect(ability.lastUsed).toBe(1e9 - Math.floor(cd * fraction));
    }
  });

  it("initializes real Labyrinth monster cooldowns independently of tier scaling", () => {
    class MonsterAbility extends Ability {
      constructor(hrid: string, gd: GameData, level = 1) { super(gd, hrid, level); }
    }
    for (const hrid of LABYRINTH_MONSTER_HRIDS) {
      const monster = new Monster(hrid, data, 0, { Ability: MonsterAbility });
      monster.setLabyrinthTargetLevel(200);
      monster.updateCombatDetails();
      monster.resetCooldowns(0);
      for (const ability of monster.abilities) {
        if (!ability) continue;
        const haste = monster.combatDetails.combatStats.abilityHaste;
        const cd = ability.cooldownDuration * 100 / (100 + Math.max(0, haste));
        const fast = /\/(critical_aura|fierce_aura|guardian_aura|mystic_aura|speed_aura|insanity|invincible|promote|revive)$/.test(ability.hrid);
        expect(ability.lastUsed).toBe(0 - Math.floor(cd * (fast ? 0.75 : 0.5)));
      }
    }
  });

  it("computes Overall Resistance after all defensive buffs", () => {
    const u = unit();
    for (const [i, stat] of ["armor", "water_resistance", "nature_resistance", "fire_resistance"].entries()) {
      u.addBuff(new Buff({ uniqueHrid: stat, typeHrid: `/buff_types/${stat}`, flatBoost: 100 + i * 40,
        ratioBoost: 0, ratioBoostLevelBonus: 0, flatBoostLevelBonus: 0, duration: 10e9, startTime: 0 }), 0);
    }
    const d = u.combatDetails;
    expect(d.totalOverallResistance).toBeCloseTo((d.totalArmor + (d.totalWaterResistance + d.totalNatureResistance + d.totalFireResistance) / 3) / 2);
  });

  it.each([1, 51, 100])("applies level-scaled, capped Expose to the attacker and expires at 6s, level %s", level => {
    const s = simulator(); const source = unit(); const target = unit(); target.isPlayer = true;
    const expose = new Ability(data, "/abilities/provoke", level).abilityEffects.flatMap(e => e.buffs ?? []).find(b => b.typeHrid === "/buff_types/expose")!;
    target.addBuff(new Buff({ ...expose, ratioBoostLevelBonus: 0, flatBoostLevelBonus: 0 }), 0);
    target.combatDetails.totalOverallResistance = level === 100 ? 10000 : 200;
    s.applyExpose(source, target);
    const expected = Math.min(0.5, (0.04 + (level - 1) * 0.0004) * target.combatDetails.totalOverallResistance / 100);
    expect(Object.values(source.combatBuffs)).toHaveLength(4);
    for (const b of Object.values(source.combatBuffs)) {
      expect(b.ratioBoost).toBeCloseTo(-expected); expect(b.duration).toBe(6e9);
    }
    source.removeExpiredBuffs(6e9 - 1); expect(Object.keys(source.combatBuffs)).toHaveLength(4);
    source.removeExpiredBuffs(6e9); expect(Object.keys(source.combatBuffs)).toHaveLength(0);
    expect(s.events).toHaveLength(1);
  });

  it("resolves Shield Bash resistance damage and creates fresh damage-scaled defensive buffs", () => {
    const a = new Ability(data, "/abilities/shield_bash", 21);
    expect(a.abilityEffects[0].overallResistanceDamageRatio).toBeCloseTo(1.2);
    expect(a.abilityEffects[0].armorDamageRatio).toBe(0);
    const attacker = unit(); const defender = unit();
    const damageEffect = a.abilityEffects[0];
    attacker.combatDetails.totalOverallResistance = 0;
    const baseDamage = CombatUtilities.processAttack(attacker, defender, damageEffect).damageDone;
    attacker.combatDetails.totalOverallResistance = 500;
    expect(CombatUtilities.processAttack(attacker, defender, damageEffect).damageDone).toBeGreaterThan(baseDamage);
    const s = simulator(); const u = unit();
    const effect = a.abilityEffects[1];
    s.processAbilityBuffEffect(u, a, effect, 0);
    expect(Object.keys(u.combatBuffs)).toHaveLength(0);
    for (const damage of [100, 250]) {
      s.processAbilityBuffEffect(u, a, effect, damage);
      for (const b of Object.values(u.combatBuffs)) { expect(b.flatBoost).toBe(0.2 * damage); expect(b.duration).toBe(10e9); }
      expect(effect.buffs![0].flatBoost).toBe(0.2);
      expect(u.combatBuffs[effect.buffs![0].uniqueHrid]).not.toBe(effect.buffs![0]);
    }
    u.removeExpiredBuffs(10e9); expect(Object.keys(u.combatBuffs)).toHaveLength(0);
  });

  it.each(["physicalThorns", "retaliation"])("%s uses defender amplify and critical stats", stat => {
    const source = unit(); const target = unit();
    const stats = target.combatDetails.combatStats;
    stats[stat as "physicalThorns" | "retaliation"] = 1;
    stats.criticalRate = 0; stats.physicalAmplify = 0;
    const key = stat === "retaliation" ? "retaliationDamageDone" : "thornDamageDone";
    const baseline = CombatUtilities.processAttack(source, target)[key];
    stats.physicalAmplify = 1;
    const amplified = CombatUtilities.processAttack(source, target)[key];
    expect(amplified).toBeGreaterThan(baseline);
    stats.criticalRate = 1; stats.criticalDamage = 1;
    expect(CombatUtilities.processAttack(source, target)[key]).toBeGreaterThan(amplified);
  });

  it("loads the updated bulwarks without defense experience bonuses", () => {
    for (const name of ["spiked_bulwark", "griffin_bulwark", "griffin_bulwark_refined"]) {
      const item = data.itemDetailMap[`/items/${name}`];
      expect(item).toBeDefined();
      expect(item.equipmentDetail?.combatStats?.defenseExperience ?? 0).toBe(0);
    }
  });
});
