// =============================================================================
// Equipment - A single equipped item with enhancement-level stat lookups
// =============================================================================
// Ported from: MWICombatSimulatorTest/src/combatsimulator/equipment.js
// All logic preserved exactly; typed with interfaces from types.ts.
// Data imports replaced with GameData dependency injection.

import type { GameData, ItemData, EquipmentDTO, CombatStyleHrid, DamageTypeHrid } from "./types";

class Equipment {
  hrid: string;
  gameItem: ItemData;
  enhancementLevel: number;

  private gameData: GameData;

  constructor(gameData: GameData, hrid: string, enhancementLevel: number) {
    this.gameData = gameData;
    this.hrid = hrid;

    const gameItem = gameData.itemDetailMap[this.hrid];
    if (!gameItem) {
      throw new Error("No equipment found for hrid: " + this.hrid);
    }
    this.gameItem = gameItem;
    // Older saved configs could contain +21 to +25 despite the table ending at +20.
    this.enhancementLevel = Math.max(0, Math.min(
      Math.floor(enhancementLevel) || 0,
      gameData.enhancementLevelTotalBonusMultiplierTable.length - 1
    ));
  }

  static createFromDTO(gameData: GameData, dto: EquipmentDTO): Equipment {
    const equipment = new Equipment(gameData, dto.hrid, dto.enhancementLevel);
    return equipment;
  }

  getCombatStat(combatStat: string): number {
    const multiplier =
      this.gameData.enhancementLevelTotalBonusMultiplierTable[this.enhancementLevel];

    const combatStats = this.gameItem.equipmentDetail!.combatStats;
    const statValue = combatStats[combatStat] ?? 0;
    const enhancementBonus = this.gameItem.equipmentDetail!.combatEnhancementBonuses?.[combatStat] ?? 0;
    return Number(statValue) + multiplier * enhancementBonus;
  }

  getCombatStyle(): CombatStyleHrid | string {
    return this.gameItem.equipmentDetail!.combatStats.combatStyleHrids![0];
  }

  getDamageType(): DamageTypeHrid | string {
    return this.gameItem.equipmentDetail!.combatStats.damageType!;
  }

  getPrimaryTraining(): string {
    return this.gameItem.equipmentDetail!.combatStats.primaryTraining!;
  }

  getFocusTraining(): string {
    // Current item data may omit focusTraining. Such items do not select a
    // focus-training skill.
    return this.gameItem.equipmentDetail?.combatStats.focusTraining ?? "";
  }
}

export default Equipment;
