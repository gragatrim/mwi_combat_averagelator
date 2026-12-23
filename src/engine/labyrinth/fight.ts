import type Buff from "../buff";
import type { GameData } from "../types";
import {
  simulateLabyrinthFight,
  type LabyrinthFight,
} from "../../features/labyrinthSimulator";
import { createWasmFight } from "./duelBridge";

export function createLabFight(
  module: WebAssembly.Module | null,
  game: GameData,
  buffs: Buff[],
  wisdom: number,
): LabyrinthFight {
  const reference: LabyrinthFight = (config, monster, level) =>
    simulateLabyrinthFight(config, monster, level, buffs, wisdom, game);
  if (!module) return reference;

  let duel: LabyrinthFight;
  try {
    duel = createWasmFight(module, game, buffs);
  } catch (error) {
    console.warn(
      "Could not start the Labyrinth engine. Using the full simulator.",
      error,
    );
    return reference;
  }
  return (config, monster, level) => {
    try {
      return duel(config, monster, level);
    } catch {
      // Custom game data, unsupported effects and arena limits must never
      // become a false loss or alter the optimizer's search.
      return reference(config, monster, level);
    }
  };
}
