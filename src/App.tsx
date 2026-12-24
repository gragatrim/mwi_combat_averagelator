import { useState, useCallback } from "react";
import type { PlayerConfig } from "./engine/types";
import { useGameData } from "./hooks/useGameData";
import { useLabyrinth } from "./hooks/useLabyrinth";
import LabXpSettings from "./components/labyrinth/LabXpSettings";
import LabyrinthPanel from "./components/labyrinth/LabyrinthPanel";
import LabyrinthResults from "./components/labyrinth/LabyrinthResults";
import type { CrateTier, ShrineLevels } from "./features/labyrinthSimulator";
import type { LabyrinthUpgradeState } from "./data/fullCharacterData";
import { EMPTY_LAB_WHAT_IF, type LabWhatIfState } from "./features/labWhatIf";
import { loadLabWhatIf } from "./hooks/usePersistedCharData";
import Header from "./components/layout/Header";

function App() {
  const {
    gameData,
    isLoading,
    error: gameDataError,
    uploadCustomData,
  } = useGameData();
  const {
    results: labResults,
    isRunning: labRunning,
    error: labError,
    progress: labProgress,
    runLabyrinth,
    clearResults: clearLabResults,
  } = useLabyrinth();
  const [labLoadoutNameMap, setLabLoadoutNameMap] = useState<
    Record<string, string>
  >({});
  const [labDefaultLoadoutName, setLabDefaultLoadoutName] = useState("Default");
  const [labRawCharData, setLabRawCharData] = useState<Record<
    string,
    unknown
  > | null>(null);
  const [labWhatIf, setLabWhatIf] = useState<LabWhatIfState>(
    () => loadLabWhatIf() ?? EMPTY_LAB_WHAT_IF,
  );
  const [labUpgrades, setLabUpgrades] = useState<LabyrinthUpgradeState | null>(
    null,
  );
  const [targetClearRate, setTargetClearRate] = useState(0.5);
  const [labXpBonuses, setLabXpBonuses] = useState({
    communityBuffLevel: 0,
    mooPass: false,
    additionalXpPercent: 0,
  });

  const handleImport = useCallback(
    (data: Record<string, unknown> | null) => {
      setLabRawCharData(data);
      clearLabResults();
    },
    [clearLabResults],
  );

  const handleRunLabyrinth = useCallback(
    (
      defaultConfig: PlayerConfig,
      coffeeCrate: CrateTier,
      foodCrate: CrateTier,
      monsterLoadoutMap: Record<string, PlayerConfig>,
      loadoutNameMap: Record<string, string>,
      defaultLoadoutName: string,
      labUpgrades: LabyrinthUpgradeState | null,
      shrineLevels: ShrineLevels | null,
    ) => {
      if (!gameData) return;
      setLabLoadoutNameMap(loadoutNameMap);
      setLabDefaultLoadoutName(defaultLoadoutName);
      runLabyrinth(
        defaultConfig,
        coffeeCrate,
        foodCrate,
        labXpBonuses,
        gameData,
        monsterLoadoutMap,
        targetClearRate,
        labUpgrades,
        shrineLevels,
      );
    },
    [labXpBonuses, gameData, runLabyrinth, targetClearRate],
  );

  // --- Loading state ---
  if (isLoading) {
    return (
      <div className="min-h-screen bg-gray-950 flex items-center justify-center">
        <div className="text-center">
          <div className="inline-block w-8 h-8 border-2 border-blue-500 border-t-transparent rounded-full animate-spin mb-4" />
          <div className="text-gray-400 text-sm">Loading game data...</div>
        </div>
      </div>
    );
  }

  // --- Error state ---
  if (gameDataError || !gameData) {
    return (
      <div className="min-h-screen bg-gray-950 flex items-center justify-center px-4">
        <div className="bg-red-900/20 border border-red-800 rounded-lg p-6 max-w-lg text-center">
          <div className="text-red-400 text-lg font-semibold mb-2">
            Failed to Load Game Data
          </div>
          <div className="text-red-300 text-sm mb-4">
            {gameDataError || "Game data is unavailable."}
          </div>
          <div className="text-gray-500 text-xs">
            Make sure{" "}
            <code className="text-gray-400">init_client_data.json</code> is in
            the <code className="text-gray-400">public/</code> directory, or
            upload a custom file.
          </div>
          <label className="mt-4 inline-block bg-gray-800 hover:bg-gray-700 text-gray-300 text-sm px-4 py-2 rounded border border-gray-600 cursor-pointer transition-colors">
            Upload Game Data
            <input
              type="file"
              accept=".json"
              className="hidden"
              onChange={(e) => {
                const file = e.target.files?.[0];
                if (file) uploadCustomData(file);
              }}
            />
          </label>
        </div>
      </div>
    );
  }

  // --- Main app ---
  return (
    <div className="min-h-screen bg-gray-950 text-gray-200">
      <Header
        gameVersion={gameData.gameVersion}
        versionTimestamp={gameData.versionTimestamp}
        onUploadGameData={uploadCustomData}
      />

      <main className="max-w-7xl mx-auto px-4 sm:px-6 py-6">
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
          <div className="lg:col-span-4 space-y-4">
            <LabyrinthPanel
              gameData={gameData}
              onRun={handleRunLabyrinth}
              targetClearRate={targetClearRate}
              onTargetClearRateChange={(rate) => {
                if (rate === targetClearRate) return;
                setTargetClearRate(rate);
                clearLabResults();
              }}
              isRunning={labRunning}
              progress={labProgress}
              xpBonuses={labXpBonuses}
              onRawCharData={handleImport}
              whatIfState={labWhatIf}
              onWhatIfChange={setLabWhatIf}
              onLabUpgradesChange={setLabUpgrades}
            />

            <LabXpSettings settings={labXpBonuses} onChange={setLabXpBonuses} />
          </div>
          <div className="lg:col-span-8 space-y-4">
            {labError && (
              <div className="bg-red-900/20 border border-red-800 rounded-lg p-4">
                <div className="text-red-400 text-sm font-medium mb-1">
                  Labyrinth Error
                </div>
                <div className="text-red-300 text-xs">{labError}</div>
              </div>
            )}

            {labResults && labResults.length > 0 && (
              <LabyrinthResults
                results={labResults}
                targetClearRate={targetClearRate}
                loadoutNameMap={labLoadoutNameMap}
                defaultLoadoutName={labDefaultLoadoutName}
                rawCharData={labRawCharData}
                gameData={gameData}
                whatIfState={labWhatIf}
                labUpgrades={labUpgrades}
              />
            )}

            {!labResults && !labError && !labRunning && (
              <div className="bg-gray-900/50 border border-gray-800 rounded-lg p-12 text-center">
                <div className="text-gray-600 mb-2">
                  <svg
                    className="w-12 h-12 mx-auto"
                    fill="none"
                    viewBox="0 0 24 24"
                    stroke="currentColor"
                  >
                    <path
                      strokeLinecap="round"
                      strokeLinejoin="round"
                      strokeWidth={1}
                      d="M3.75 3v11.25A2.25 2.25 0 006 16.5h2.25M3.75 3h-1.5m1.5 0h16.5m0 0h1.5m-1.5 0v11.25A2.25 2.25 0 0118 16.5h-2.25m-7.5 0h7.5m-7.5 0l-1 3m8.5-3l1 3m0 0l.5 1.5m-.5-1.5h-9.5m0 0l-.5 1.5"
                    />
                  </svg>
                </div>
                <div className="text-gray-500 text-sm">
                  Labyrinth results will appear here
                </div>
                <div className="text-gray-600 text-xs mt-1">
                  Import your character, select crates, and click Find Max
                  Levels
                </div>
              </div>
            )}

            {labRunning && (
              <div className="bg-gray-900/50 border border-gray-800 rounded-lg p-12 text-center">
                <div className="inline-block w-8 h-8 border-2 border-blue-500 border-t-transparent rounded-full animate-spin mb-4" />
                <div className="text-gray-400 text-sm">
                  Finding max labyrinth levels...
                </div>
                {labProgress && (
                  <div className="text-gray-500 text-xs mt-2">
                    Testing level {labProgress.currentLevel}
                  </div>
                )}
              </div>
            )}
          </div>
        </div>
      </main>
    </div>
  );
}

export default App;
