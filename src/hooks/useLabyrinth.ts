// =============================================================================
// useLabyrinth - React hook for running labyrinth max-level finder
// =============================================================================

import { useState, useCallback, useRef, useEffect } from "react";
import { loadDuelModule } from "../engine/labyrinth/loadDuel";
import { createLabFight } from "../engine/labyrinth/fight";
import type { GameData, PlayerConfig } from "../engine/types";

import {
  buildCrateBuffs,
  buildLabyrinthUpgradeBuffs,
  buildShrineBuffs,
  findAllLabyrinthLevels,
  type CrateTier,
  type LabyrinthResult,
  type LabyrinthProgress,
  type LabyrinthUpgradeLevels,
  type ShrineLevels,
} from "../features/labyrinthSimulator";

export interface XpBonusSettings {
  communityBuffLevel: number;
  mooPass: boolean;
  additionalXpPercent: number;
}

export function computeWisdomBuffBonus({
  communityBuffLevel,
  mooPass,
}: XpBonusSettings) {
  const community =
    communityBuffLevel > 0 ? 0.2 + 0.005 * (communityBuffLevel - 1) : 0;
  return community + (mooPass ? 0.05 : 0);
}

export interface UseLabyrinthReturn {
  results: LabyrinthResult[] | null;
  isRunning: boolean;
  error: string | null;
  progress: LabyrinthProgress | null;
  runLabyrinth: (
    playerConfig: PlayerConfig,
    coffeeCrate: CrateTier,
    foodCrate: CrateTier,
    xpBonuses: XpBonusSettings,
    gameData: GameData,
    monsterLoadoutMap?: Record<string, PlayerConfig>,
    successRate?: number,
    labUpgrades?: LabyrinthUpgradeLevels | null,
    shrineLevels?: ShrineLevels | null,
  ) => void;
  clearResults: () => void;
}

export function useLabyrinth(): UseLabyrinthReturn {
  const [results, setResults] = useState<LabyrinthResult[] | null>(null);
  const [isRunning, setIsRunning] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [progress, setProgress] = useState<LabyrinthProgress | null>(null);

  const generation = useRef(0);
  useEffect(
    () => () => {
      generation.current++;
    },
    [],
  );

  const runLabyrinth = useCallback(
    (
      playerConfig: PlayerConfig,
      coffeeCrate: CrateTier,
      foodCrate: CrateTier,
      xpBonuses: XpBonusSettings,
      gameData: GameData,
      monsterLoadoutMap?: Record<string, PlayerConfig>,
      successRate: number = 0.5,
      labUpgrades: LabyrinthUpgradeLevels | null = null,
      shrineLevels: ShrineLevels | null = null,
    ) => {
      const run = ++generation.current;
      setIsRunning(true);
      setError(null);
      setResults(null);
      setProgress(null);

      // Use setTimeout to allow UI to update before blocking sim
      setTimeout(async () => {
        try {
          const module = await loadDuelModule();
          if (run !== generation.current) return;
          // Build crate buffs + permanent labyrinth upgrade buffs + guild shrine
          // combat buffs. Seals are intentionally not applied — they have no
          // effect in labyrinth.
          const crateBuffs = [
            ...buildCrateBuffs(coffeeCrate, foodCrate),
            ...buildLabyrinthUpgradeBuffs(labUpgrades),
            ...buildShrineBuffs(shrineLevels, gameData),
          ];

          const wisdomBuffBonus = computeWisdomBuffBonus(xpBonuses);

          const labResults = findAllLabyrinthLevels(
            playerConfig,
            crateBuffs,
            wisdomBuffBonus,
            gameData,
            360,
            (p) => setProgress(p),
            monsterLoadoutMap,
            successRate,
            createLabFight(module, gameData, crateBuffs, wisdomBuffBonus),
          );

          setResults(labResults);
        } catch (e) {
          setError(
            e instanceof Error
              ? e.message
              : "Labyrinth simulation failed with an unknown error",
          );
        } finally {
          if (run === generation.current) {
            setIsRunning(false);
            setProgress(null);
          }
        }
      }, 10);
    },
    [],
  );

  const clearResults = useCallback(() => {
    generation.current++;
    setIsRunning(false);
    setResults(null);
    setError(null);
    setProgress(null);
  }, []);

  return { results, isRunning, error, progress, runLabyrinth, clearResults };
}
