import type { GameData } from "../engine/types";
import { createLabFight } from "../engine/labyrinth/fight";
import {
  buildCrateBuffs,
  buildLabyrinthUpgradeBuffs,
  buildShrineBuffs,
  type CrateTier,
  type LabyrinthUpgradeLevels,
  type ShrineLevels,
} from "../features/labyrinthSimulator";
import {
  createLabSearch,
  type LabSearchOptions,
  type LabSearchPlan,
  type LabyrinthOptProgress,
  type WeaponScore,
} from "./labyrinthOptimizer";

export interface LabOptInput extends LabSearchOptions {
  coffeeCrate: CrateTier;
  foodCrate: CrateTier;
  labUpgrades: LabyrinthUpgradeLevels;
  shrineLevels: ShrineLevels;
  wisdomBuffBonus: number;
}

export type LabOptRequest =
  | { type: "init"; gameJson: string; module: WebAssembly.Module | null }
  | { type: "start"; input: LabOptInput; plan: boolean }
  | { type: "weapon"; monsterIndex: number; weaponIndex: number }
  | { type: "release" };

export type LabOptResponse =
  | { type: "progress"; progress: LabyrinthOptProgress }
  | { type: "plan"; plan: LabSearchPlan }
  | { type: "score"; score: WeaponScore }
  | { type: "error"; message: string };

let game: GameData;
let module: WebAssembly.Module | null;
let search: ReturnType<typeof createLabSearch> | undefined;

function send(response: LabOptResponse) {
  self.postMessage(response);
}

self.onmessage = ({ data }: MessageEvent<LabOptRequest>) => {
  try {
    switch (data.type) {
      case "init":
        game = JSON.parse(data.gameJson);
        module = data.module;
        break;
      case "start": {
        const input = data.input;
        const buffs = [
          ...buildCrateBuffs(input.coffeeCrate, input.foodCrate),
          ...buildLabyrinthUpgradeBuffs(input.labUpgrades),
          ...buildShrineBuffs(input.shrineLevels, game),
        ];
        const fight = createLabFight(
          module,
          game,
          buffs,
          input.wisdomBuffBonus,
        );
        search = createLabSearch(
          input,
          game,
          buffs,
          input.wisdomBuffBonus,
          fight,
        );
        if (data.plan) {
          const plan = search.plan((progress) =>
            send({ type: "progress", progress }),
          );
          send({ type: "plan", plan });
        }
        break;
      }
      case "weapon":
        if (!search) throw new Error("No active Labyrinth search");
        send({
          type: "score",
          score: search.searchWeapon(data.monsterIndex, data.weaponIndex),
        });
        break;
      case "release":
        search = undefined;
        break;
    }
  } catch (error) {
    send({
      type: "error",
      message:
        error instanceof Error
          ? error.message
          : "Labyrinth optimization failed",
    });
  }
};
