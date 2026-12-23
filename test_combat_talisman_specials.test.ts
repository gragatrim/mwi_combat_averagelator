import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import Ability from "./src/engine/ability";
import CombatUnit from "./src/engine/combatUnit";
import CombatUtilities from "./src/engine/combatUtilities";
import DeterministicSimulator from "./src/engine/deterministicSimulator";
import Equipment from "./src/engine/equipment";
import Consumable from "./src/engine/consumable";
import type EventQueue from "./src/engine/eventQueue";
import { DamageOverTimeEvent } from "./src/engine/events";
import Player from "./src/engine/player";
import type SimResult from "./src/engine/simResult";
import type { GameData } from "./src/engine/types";
import Zone from "./src/engine/zone";

const data: GameData = JSON.parse(readFileSync("public/init_client_data.json", "utf8"));

function enemy(hp = 1000) {
  const target = new CombatUnit();
  Object.assign(target.combatDetails, {
    maxHitpoints: hp, currentHitpoints: hp, totalArmor: 0, totalFireResistance: 0,
    smashEvasionRating: 0, magicEvasionRating: 0,
  });
  return target;
}

function attacker() {
  const source = new Player();
  Object.assign(source.combatDetails, {
    maxHitpoints: 1000, currentHitpoints: 500, maxManapoints: 1000, currentManapoints: 1000,
    smashMaxDamage: 100, magicMaxDamage: 100,
  });
  source.combatDetails.combatStats.criticalRate = 1;
  return source;
}

// Use real attack/cast handlers and event queue, stepping one action at a time.
function fight(player: Player, ...enemies: CombatUnit[]) {
  const zone = new Zone("/actions/combat/alligator", 0, data);
  const sim = new DeterministicSimulator([player], zone, data) as unknown as {
    enemies: CombatUnit[];
    simResult: SimResult;
    simulationTime: number;
    eventQueue: EventQueue;
    stunDelayMap: WeakMap<CombatUnit, number>;
    addNextAttackEvent(): void;
    checkEncounterEnd(): boolean;
    processAutoAttackEvent(event: { source: CombatUnit }): void;
    tryUseAbility(source: CombatUnit, ability: Ability): boolean;
    processDamageOverTimeTickEvent(event: DamageOverTimeEvent): void;
  };
  sim.enemies = enemies;
  sim.addNextAttackEvent = () => {};
  sim.checkEncounterEnd = () => false;
  return sim;
}

function fire(targetType = "enemy") {
  const ability = new Ability(data, "/abilities/firestorm");
  Object.assign(ability.abilityEffects[0], {
    targetType, damageFlat: 0, damageRatio: 1, bonusAccuracyRatio: 0,
    damageOverTimeRatio: 0, pierceChance: 0,
  });
  return ability;
}

describe("Talisman damage rolls", () => {
  it.each([[5000, 104], [10000, 108], [30000, 108]])(
    "scales Smite on direct hits by maximum HP (%i), including non-bosses",
    (hp, expected) => {
      const player = attacker();
      const target = enemy(hp);
      target.combatDetails.currentHitpoints = 800;
      player.combatDetails.combatStats.smite = 0.08;
      expect(CombatUtilities.processAttack(player, target).damageDone).toBe(expected);
      expect(CombatUtilities.processAttack(player, target, fire().abilityEffects[0]).damageDone).toBe(expected);
    }
  );

  it("raises the auto roll floor, leaving crits and ability damage unchanged", () => {
    const player = attacker();
    const target = enemy();
    const stats = player.combatDetails.combatStats;
    stats.consistency = 0.12;
    expect(CombatUtilities.processAttack(player, target).damageDone).toBe(100);
    stats.criticalRate = 0;
    expect(CombatUtilities.processAttack(player, target).damageDone).toBe(56);
    expect(CombatUtilities.processAttack(player, target, fire().abilityEffects[0]).damageDone).toBe(51);
  });

  it.each(["physical", "fire"])("uses Shatter only on the critical portion of %s hits", type => {
    const player = attacker();
    const target = enemy();
    const stats = player.combatDetails.combatStats;
    stats.damageType = "/damage_types/" + type;
    stats.shatter = 0.2;
    stats.armorPenetration = stats.firePenetration = 0.1;
    target.combatDetails.totalArmor = target.combatDetails.totalFireResistance = 100;
    player.combatDetails.smashMaxDamage = 1000;
    for (const p of [0, 0.5, 1]) {
      stats.criticalRate = p;
      const expected = Math.ceil((1 - p) * 500.5 * 1.1 / 2.1 + p * 1000 * 1.3 / 2.3);
      expect(CombatUtilities.processAttack(player, target).damageDone).toBe(expected);
    }
  });

  it("applies the defender's Smite and Shatter to thorns and retaliation", () => {
    const source = enemy(10000);
    const target = attacker();
    source.combatDetails.totalArmor = 100;
    target.combatDetails.totalArmor = 0;
    target.combatDetails.defensiveMaxDamage = 300;
    const stats = target.combatDetails.combatStats;
    stats.physicalThorns = stats.retaliation = 1;
    const baseline = CombatUtilities.processAttack(source, target);
    stats.smite = 0.08;
    const smite = CombatUtilities.processAttack(source, target);
    stats.shatter = 0.16;
    const both = CombatUtilities.processAttack(source, target);
    for (const key of ["thornDamageDone", "retaliationDamageDone"] as const) {
      expect(smite[key]).toBeGreaterThan(baseline[key]);
      expect(both[key]).toBeGreaterThan(smite[key]);
    }
    const sim = fight(target, source);
    sim.processAutoAttackEvent({ source });
    expect(sim.simResult.playerStats.player.totalDamageDealt).toBeCloseTo(both.thornDamageDone + both.retaliationDamageDone);
  });
});

describe("Fortify", () => {
  function tank() {
    const player = Player.createFromDTO({
      hrid: "tank", defenseLevel: 100, staminaLevel: 100, intelligenceLevel: 100,
      attackLevel: 100, meleeLevel: 100, rangedLevel: 100, magicLevel: 100,
      equipment: { "/equipment_types/belt": { hrid: "/items/orions_belt", enhancementLevel: 0 } },
      talismans: [{
        typeHrid: "/talisman_types/combat",
        lines: [{ modifierHrid: "/talisman_modifiers/fortify", grade: 6 }],
      }],
      food: [], drinks: [], abilities: [], specialAbility: null, houseRooms: {}, achievements: {},
    }, data, {
      Equipment: { createFromDTO: dto => Equipment.createFromDTO(data, dto) },
      Ability: { createFromDTO: dto => Ability.createFromDTO(data, dto) },
      Consumable: { createFromDTO: dto => Consumable.createFromDTO(data, dto) },
    });
    player.reset();
    return player;
  }

  it("stacks on misses, caps at three and refreshes all defenses together", () => {
    const player = tank();
    const cd = player.combatDetails;
    const stack = 0.04 * 1.2;
    const source = enemy();
    source.combatDetails.smashAccuracyRating = 0;
    const sim = fight(player, source);
    const defenses = ["totalArmor", "totalWaterResistance", "totalNatureResistance", "totalFireResistance"] as const;
    const base = defenses.map(key => cd[key]);
    for (let i = 0; i < 4; i++) {
      sim.simulationTime = i * 1e9;
      sim.processAutoAttackEvent({ source });
      defenses.forEach((key, j) => expect(cd[key]).toBeCloseTo(base[j] * (1 + Math.min(3, i + 1) * stack)));
    }
    expect(cd.currentHitpoints).toBe(cd.maxHitpoints);
    player.removeExpiredBuffs(7.99e9);
    expect(cd.totalArmor).toBeCloseTo(base[0] * (1 + 3 * stack));
    player.removeExpiredBuffs(8e9);
    defenses.forEach((key, j) => expect(cd[key]).toBeCloseTo(base[j]));
    sim.simulationTime = 9e9;
    sim.processAutoAttackEvent({ source });
    expect(cd.totalArmor).toBeCloseTo(base[0] * (1 + stack));
    player.clearBuffs();
    expect(cd.totalArmor).toBe(base[0]);
  });

  it("mitigates only subsequent attacks, including when a hit ties expiration", () => {
    const player = tank();
    const source = enemy();
    source.combatDetails.smashMaxDamage = 300;
    source.combatDetails.smashAccuracyRating = 1000;
    source.combatDetails.combatStats.criticalRate = 1;
    const sim = fight(player, source);
    const firstDamage = CombatUtilities.processAttack(source, player).damageDone;
    const hit = (seconds: number) => {
      sim.simulationTime = seconds * 1e9;
      const hp = player.combatDetails.currentHitpoints;
      sim.processAutoAttackEvent({ source });
      return hp - player.combatDetails.currentHitpoints;
    };
    expect(hit(0)).toBeCloseTo(firstDamage);
    expect(hit(1)).toBeLessThan(firstDamage);
    expect(hit(6)).toBeCloseTo(firstDamage);
  });
});

describe("Echo", () => {
  it("weights a half-strength repeat without a second mana cost, stun, burn or Blaze", () => {
    const player = attacker();
    const target = enemy();
    const sim = fight(player, target);
    const ability = fire();
    const effect = ability.abilityEffects[0];
    Object.assign(effect, { damageOverTimeRatio: 1, damageOverTimeDuration: 6e9, stunChance: 1, stunDuration: 2e9 });
    const original = structuredClone(effect);
    const stats = player.combatDetails.combatStats;
    stats.echo = 0.12;
    stats.blaze = 0.5;
    expect(sim.tryUseAbility(player, ability)).toBe(true);
    expect(target.combatDetails.currentHitpoints).toBeCloseTo(1000 - 100 - 0.12 * 50 - 0.5 * 30);
    expect(player.combatDetails.currentManapoints).toBe(1000 - ability.manaCost);
    expect(sim.stunDelayMap.get(target)).toBe(2e9);
    expect(sim.eventQueue.getNextEvent()).toMatchObject({ damage: 100, totalTicks: 2 });
    expect(sim.eventQueue.getNextEvent()).toBeUndefined();
    expect(effect).toEqual(original);
  });

  it("does not redirect a killing cast's repeat to a different enemy", () => {
    const player = attacker();
    player.combatDetails.combatStats.echo = 1;
    const next = enemy();
    const sim = fight(player, enemy(1), next);
    sim.tryUseAbility(player, fire());
    expect(next.combatDetails.currentHitpoints).toBe(1000);
  });

  it("repeats healing independently of Bloom", () => {
    const player = attacker();
    player.combatDetails.combatStats.echo = 0.2;
    player.combatDetails.combatStats.bloom = 0.4;
    const sim = fight(player, enemy());
    const heal = new Ability(data, "/abilities/heal");
    Object.assign(heal.abilityEffects[0], { damageFlat: 10, damageRatio: 1 });
    sim.tryUseAbility(player, heal);
    expect(player.combatDetails.currentHitpoints).toBeCloseTo(500 + 60.5 + 0.2 * 30.5 + 0.4 * 18);
  });
});

describe("Overkill", () => {
  it("reproduces the Rust reference's 511 damage kill with 162 HP left, then 706", () => {
    const player = attacker();
    player.combatDetails.smashMaxDamage = 511;
    player.combatDetails.combatStats.overkill = 0.56;
    const sim = fight(player, enemy(162));
    sim.processAutoAttackEvent({ source: player });
    expect(player.overkillStored).toBe(195);
    const next = enemy();
    sim.enemies = [next];
    sim.processAutoAttackEvent({ source: player });
    expect(next.combatDetails.currentHitpoints).toBe(1000 - 706);
    expect(player.overkillStored).toBe(0);
  });

  it("caps the bank at the hit's own damage, and clears it for a new simulation", () => {
    const player = attacker();
    player.combatDetails.smashMaxDamage = 438;
    player.combatDetails.combatStats.overkill = 0.56;
    player.overkillStored = 468;
    const sim = fight(player, enemy(13));
    sim.processAutoAttackEvent({ source: player });
    expect(player.overkillStored).toBe(245);
    player.reset(0);
    expect(player.overkillStored).toBe(0);
  });

  it("banks all direct AoE kills separately, spends on the first target only, and bypasses armor", () => {
    const player = attacker();
    player.combatDetails.combatStats.overkill = 0.4;
    const survivor = enemy();
    const sim = fight(player, enemy(21), enemy(51), survivor);
    sim.tryUseAbility(player, fire("allEnemies"));
    expect(survivor.combatDetails.currentHitpoints).toBe(900);
    expect(player.overkillStored).toBe(31 + 19);
    survivor.combatDetails.totalFireResistance = 100;
    const second = enemy();
    sim.enemies = [survivor, second];
    sim.tryUseAbility(player, fire("allEnemies"));
    expect(survivor.combatDetails.currentHitpoints).toBe(800);
    expect(second.combatDetails.currentHitpoints).toBe(900);
    expect(player.overkillStored).toBe(0);
  });

  it("retains a miss for the next action, never spending on a later AoE target or Echo", () => {
    const player = attacker();
    player.overkillStored = 50;
    player.combatDetails.combatStats.overkill = 0.4;
    player.combatDetails.combatStats.echo = 1;
    const first = enemy();
    first.combatDetails.magicEvasionRating = Infinity;
    const second = enemy();
    const sim = fight(player, first, second);
    sim.tryUseAbility(player, fire("allEnemies"));
    expect(second.combatDetails.currentHitpoints).toBe(850);
    expect(player.overkillStored).toBe(50);
    first.combatDetails.smashEvasionRating = player.combatDetails.smashAccuracyRating;
    sim.processAutoAttackEvent({ source: player });
    expect(first.combatDetails.currentHitpoints).toBe(925);
    expect(player.overkillStored).toBe(25);
  });

  it("allows auto pierce to spend a new kill's store and Mayhem to spend a missed swing's store", () => {
    const player = attacker();
    const stats = player.combatDetails.combatStats;
    stats.overkill = 0.4;
    stats.pierce = 1;
    const second = enemy();
    const sim = fight(player, enemy(20), second);
    sim.processAutoAttackEvent({ source: player });
    expect(second.combatDetails.currentHitpoints).toBe(868);
    expect(player.overkillStored).toBe(0);
    stats.pierce = 0;
    stats.mayhem = 1;
    player.overkillStored = 40;
    const first = enemy();
    first.combatDetails.smashEvasionRating = Infinity;
    sim.enemies = [first, second];
    sim.processAutoAttackEvent({ source: player });
    expect(second.combatDetails.currentHitpoints).toBe(728);
    expect(player.overkillStored).toBe(0);
  });

  it("includes the carry in burn damage without banking damage-over-time kills", () => {
    const player = attacker();
    player.combatDetails.combatStats.overkill = 0.4;
    player.overkillStored = 50;
    const target = enemy(160);
    const sim = fight(player, target);
    const ability = fire();
    Object.assign(ability.abilityEffects[0], { damageOverTimeRatio: 1, damageOverTimeDuration: 6e9 });
    sim.tryUseAbility(player, ability);
    const tick = sim.eventQueue.getNextEvent() as DamageOverTimeEvent;
    expect(tick).toBeInstanceOf(DamageOverTimeEvent);
    expect(tick.damage).toBe(150);
    sim.processDamageOverTimeTickEvent(tick);
    expect(target.combatDetails.currentHitpoints).toBe(0);
    expect(player.overkillStored).toBe(0);
  });
});
