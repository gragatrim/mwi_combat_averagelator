import type {
  GameData,
  PlayerConfig,
  EquipmentDTO,
  TriggerData,
} from "../types";
import type Buff from "../buff";
import {
  buildPlayerDeps,
  LABYRINTH_TIME_LIMIT_NS,
  type LabyrinthFight,
} from "../../features/labyrinthSimulator";
import Player from "../player";
import Ability from "../ability";
import Equipment from "../equipment";
import {
  EQUIPMENT_COMBAT_STAT_KEYS,
  EQUIPMENT_SLOTS,
  DEFAULT_COMBAT_STYLE_HRID,
  DEFAULT_DAMAGE_TYPE_HRID,
  DEFAULT_ATTACK_INTERVAL,
} from "../constants";
import { aggregateTalismanStats } from "../talisman";

const skills = [
  "stamina",
  "intelligence",
  "attack",
  "defense",
  "melee",
  "ranged",
  "magic",
] as const;
const equipmentStats = new Set<string>(EQUIPMENT_COMBAT_STAT_KEYS);
// Index order must match the stat and buff enums in duel.c.
const stats = `
  stabAccuracy slashAccuracy smashAccuracy rangedAccuracy magicAccuracy
  stabDamage slashDamage smashDamage rangedDamage magicDamage
  stabEvasion slashEvasion smashEvasion rangedEvasion magicEvasion
  defensiveDamage
  armor waterResistance natureResistance fireResistance
  physicalAmplify waterAmplify natureAmplify fireAmplify
  armorPenetration waterPenetration naturePenetration firePenetration
  maxHitpoints maxManapoints maxHitpointsRatio maxManapointsRatio
  criticalRate criticalDamage attackSpeed castSpeed abilityHaste
  hpRegenPer10 mpRegenPer10 lifeSteal manaLeech
  physicalThorns elementalThorns healingAmplify damageTaken
  tenacity parry curse fury weaken ripple bloom blaze
  autoAttackDamage abilityDamage retaliation finisher smite shatter consistency echo fortify
`
  .trim()
  .split(/\s+/);
const buffs = `
  accuracy damage evasion attack_speed cast_speed critical_rate critical_damage
  armor water_resistance nature_resistance fire_resistance
  physical_amplify water_amplify nature_amplify fire_amplify
  healing_amplify tenacity physical_thorns elemental_thorns retaliation
  damage_taken life_steal hp_regen mp_regen
  max_hitpoints max_manapoints expose threat
`
  .trim()
  .split(/\s+/);
const styles = "stab slash smash ranged magic".split(" "),
  elements = "physical water nature fire".split(" ");
const tail = (x: string) => x?.split("/").pop() ?? "";
function num(list: string[], key: string) {
  const i = list.indexOf(key);
  if (i < 0) throw Error("Unknown " + key);
  return i;
}
const cond = `
  current_hp missing_hp current_mp missing_mp
  lowest_hp_percentage number_of_active_units number_of_dead_units
  stun_status blind_status silence_status
`
  .trim()
  .split(/\s+/);
const prefix = `
  critical_aura critical_coffee intelligence_coffee stamina_coffee
  elemental_affinity fury guardian_aura insanity
  spike_shell toxic_pollen invincible mystic_aura
  pestilent_shot smoke_burst speed_aura toughness enrage
`
  .trim()
  .split(/\s+/);

// A search owns its arena. All cached offsets expire together when the
// character, crate/shrine buffs or game data change, even on a reused worker.
export function createWasmFight(
  module: WebAssembly.Module,
  g: GameData,
  extras: Buff[],
): LabyrinthFight {
  const vm = new WebAssembly.Instance(module, {
    env: { power: (x: number) => Math.pow(x, 1.4) },
  }).exports;
  const mem = new Float64Array(
    (vm.memory as WebAssembly.Memory).buffer,
    Number((vm.io as WebAssembly.Global).value),
    900000,
  );
  const fight = vm.fight as () => number;
  // These three tags are also emitted by passive effects in duel.c.
  const tags = new Map<string, number>([
      ["curse", 70],
      ["weaken", 71],
      ["fury", 72],
    ]),
    ids = new Map<string, number>();
  function id(map: Map<string, number>, key: string) {
    if (!map.has(key)) map.set(key, map.size + 100);
    return map.get(key)!;
  }
  function triggerCode(name: string) {
    if (cond.includes(name)) return cond.indexOf(name);
    if (prefix.includes(name) || name === "curse" || name === "weaken")
      return id(tags, name);
    return -id(ids, name);
  }
  const byItem = new Map<string, number>(),
    byAbility = new Map<string, number>();
  const itemCache = new WeakMap<object, number>(),
    abilityCache = new WeakMap<object, number>(),
    charCache = new WeakMap<
      PlayerConfig,
      {
        offset: number;
        weapon?: EquipmentDTO | null;
        belt?: EquipmentDTO | null;
      }
    >();
  const monCache = new Map<string, number>();
  const staticPlayers = new Map<string, number>();
  // Slots 0-1 point to Blaze/Bloom, 2-3 to player/monster, 4 is the equipped
  // item count, 5-9 point to abilities and 10 onward point to equipped items.
  // All offsets are Float64 indices relative to the start of io in duel.c.
  let cursor = 80;

  function block(n: number) {
    const start = cursor;
    cursor += n;
    if (cursor >= mem.length) throw Error("Labyrinth arena full");
    return start;
  }
  function item(o: EquipmentDTO | null | undefined) {
    if (!o) return 0;
    let p = itemCache.get(o);
    if (p) return p;
    const key = o.hrid + "@" + o.enhancementLevel;
    p = byItem.get(key);
    if (!p) {
      p = block(stats.length);
      const eq = Equipment.createFromDTO(g, o);
      for (let i = 0; i < stats.length; i++)
        mem[p + i] = equipmentStats.has(stats[i])
          ? eq.getCombatStat(stats[i])
          : 0;
      byItem.set(key, p);
    }
    itemCache.set(o, p);
    return p;
  }
  function ability(
    o:
      | { hrid: string; level: number; triggers?: TriggerData[] }
      | null
      | undefined,
  ) {
    if (!o) return 0;
    let p = abilityCache.get(o);
    if (p) return p;
    const key = o.hrid + "@" + o.level + JSON.stringify(o.triggers);
    p = byAbility.get(key);
    if (!p) {
      // Each ability consists of a 6-number header, 4 numbers per trigger,
      // and 19 numbers per effect followed by 10 per attached buff.
      const a = o.triggers
        ? Ability.createFromDTO(g, { ...o, triggers: o.triggers })
        : new Ability(g, o.hrid, o.level);
      const fast = /(?:_aura|insanity|invincible|promote|revive)$/.test(o.hrid);
      const ar = [
        a.manaCost,
        a.cooldownDuration,
        a.castDuration,
        fast ? 0.75 : 0.5,
        a.triggers.length,
        a.abilityEffects.length,
      ];
      for (const t of a.triggers) {
        const name = tail(t.conditionHrid);
        ar.push(
          +["targeted_enemy", "all_enemies"].includes(tail(t.dependencyHrid)),
          triggerCode(name),
          num(
            [
              "greater_than_equal",
              "less_than_equal",
              "is_inactive",
              "is_active",
            ],
            tail(t.comparatorHrid),
          ),
          t.value,
        );
      }
      for (const e of a.abilityEffects) {
        const code = num(
          ["damage", "buff", "heal", "spend_hp", "revive", "promote"],
          tail(e.effectType),
        );
        if (
          code === 0 &&
          (!styles.includes(tail(e.combatStyleHrid)) ||
            !elements.includes(tail(e.damageType)))
        )
          throw Error("Unsupported damage effect on " + o.hrid);
        ar.push(
          code,
          styles.indexOf(tail(e.combatStyleHrid)),
          elements.indexOf(tail(e.damageType)),
          e.damageFlat,
          e.damageRatio,
          e.bonusAccuracyRatio,
          e.armorDamageRatio,
          e.overallResistanceDamageRatio ?? 0,
          e.hpDrainRatio,
          e.damageOverTimeRatio,
          e.damageOverTimeDuration / 3e9,
          e.stunChance,
          e.stunDuration,
          e.blindChance,
          e.blindDuration,
          e.silenceChance,
          e.silenceDuration,
          e.spendHpRatio,
          e.buffs?.length ?? 0,
        );
        for (const b of e.buffs ?? []) {
          const name = tail(b.uniqueHrid);
          ar.push(
            id(ids, name),
            id(tags, prefix.find((t) => name.startsWith(t)) ?? name),
            num(buffs, tail(b.typeHrid)),
            b.flatBoost,
            b.ratioBoost,
            b.duration,
            skills.findIndex(
              (skill) => skill === tail(b.multiplierForSkillHrid ?? ""),
            ),
            b.multiplierPerSkillLevel ?? 0,
            Number(b.isPerDamageDealt),
            b.ratioBoostCap ?? 0,
          );
        }
      }
      if (ar.some((v) => !Number.isFinite(v)))
        throw Error("Invalid ability " + o.hrid + " " + JSON.stringify(ar));
      p = block(ar.length);
      mem.set(ar, p);
      byAbility.set(key, p);
    }
    abilityCache.set(o, p);
    return p;
  }
  function monster(hrid: string, lvl: number) {
    const key = hrid + "@" + lvl;
    let p = monCache.get(key);
    if (p) return p;
    const m = g.combatMonsterDetailMap[hrid],
      d = m.combatDetails,
      s = d.combatStats,
      f = lvl / 100;
    const abs = m.abilities
      .filter((x) => x.minDifficultyTier <= 0)
      .map((x) =>
        ability({ hrid: x.abilityHrid, level: Math.floor(f * x.level) }),
      );
    if (
      !m.isLabyrinthMonster ||
      abs.length > 5 ||
      m.enrageTime <= LABYRINTH_TIME_LIMIT_NS
    )
      throw Error("Unsupported monster");
    const row = [
      ...skills.map((k) => f * d[`${k}Level`]),
      num(styles, tail(s.combatStyleHrids[0])),
      num(elements, tail(s.damageType)),
      s.attackInterval || d.attackInterval,
      ...stats.map(
        (k, i) =>
          Number(s[k] ?? 0) *
          ((i >= 16 && i < 20) || i === 28 || i === 29 ? f : 1),
      ),
      ...abs,
    ];
    p = block(10 + stats.length + 5);
    mem.set(row, p);
    monCache.set(key, p);
    return p;
  }
  function character(c: PlayerConfig) {
    // The optimizer clones a fresh config per weapon on each pass. Cache only
    // its invariant inputs. Abilities and non-weapon items change during search.
    const eg = c.equipment;
    const w =
      eg["/equipment_types/main_hand"] ?? eg["/equipment_types/two_hand"];
    const beltSlot = eg["/equipment_types/belt"];
    const cached = charCache.get(c);
    if (cached && cached.weapon === w && cached.belt === beltSlot)
      return cached.offset;
    const key = JSON.stringify([
      skills.map((k) => c[`${k}Level`]),
      c.achievements,
      c.houseRooms,
      w,
      eg["/equipment_types/belt"],
      c.talismans,
    ]);
    let p = staticPlayers.get(key);
    if (p) {
      charCache.set(c, { offset: p, weapon: w, belt: beltSlot });
      return p;
    }
    const pc = Player.createFromDTO(
      {
        ...c,
        abilities: [],
        specialAbility: null,
        equipment: {},
        food: [],
        drinks: [],
      },
      g,
      buildPlayerDeps(g),
    );
    pc.actionTypeHrid = "/action_types/labyrinth";
    pc.extraBuffs = extras;
    pc.generatePermanentBuffs();
    const per = pc.permanentBuffs;
    const levels = skills.map((k) => {
      const v = c[`${k}Level`],
        b = per["/buff_types/" + k + "_level"];
      return b ? v + v * b.ratioBoost + b.flatBoost : v;
    });
    const weapon = w && Equipment.createFromDTO(g, w);
    const style = weapon?.getCombatStyle() ?? DEFAULT_COMBAT_STYLE_HRID;
    const data = [
      ...levels,
      num(styles, tail(style)),
      num(elements, tail(weapon?.getDamageType() ?? DEFAULT_DAMAGE_TYPE_HRID)!),
      weapon?.getCombatStat("attackInterval") ?? DEFAULT_ATTACK_INTERVAL,
      Number(!!w?.hrid.includes("bulwark")),
    ];
    for (const k of buffs) {
      const b = per["/buff_types/" + k];
      data.push(b?.flatBoost ?? 0, b?.ratioBoost ?? 0);
    }
    const belt =
      eg["/equipment_types/belt"] &&
      Equipment.createFromDTO(g, eg["/equipment_types/belt"]);
    const totals =
      belt && c.talismans?.length
        ? aggregateTalismanStats(
            c.talismans,
            "/talisman_types/combat",
            Math.floor(belt.getCombatStat("talismanSlots")),
            belt.getCombatStat("talismanPower"),
            g,
            { combatStyleHrid: style },
          )
        : {};
    data.push(...stats.map((k) => totals[k] ?? 0));
    p = block(data.length);
    mem.set(data, p);
    staticPlayers.set(key, p);
    charCache.set(c, { offset: p, weapon: w, belt: beltSlot });
    return p;
  }
  const orders = new WeakMap<object, string[]>();
  mem[0] = ability({ hrid: "blaze", level: 1 });
  mem[1] = ability({ hrid: "bloom", level: 1 });
  return (c, hrid, lvl) => {
    if (c.abilities.length > 4 && c.abilities.slice(4).some(Boolean))
      throw Error("Unsupported ability slots");
    mem[2] = character(c);
    mem[3] = monster(hrid, lvl);
    const eq = c.equipment;
    let order = orders.get(eq);
    if (!order) {
      order = Array.from(new Set([...EQUIPMENT_SLOTS, ...Object.keys(eq)]));
      orders.set(eq, order);
    }
    let n = 0;
    for (const k of order) {
      if (eq[k]) {
        if (n >= 60) throw Error("Too many items");
        mem[10 + n++] = item(eq[k]);
      }
    }
    mem[4] = n;
    for (let i = 0; i < 4; i++) mem[5 + i] = ability(c.abilities[i]);
    mem[9] = ability(c.specialAbility);
    const t = fight();
    if (t < 0 || !Number.isFinite(t)) throw Error("Unsupported encounter");
    return { success: t > 0, killTimeNs: t || LABYRINTH_TIME_LIMIT_NS };
  };
}
