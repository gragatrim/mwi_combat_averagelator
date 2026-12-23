// =============================================================================
// LabWhatIfPanel - Hypothetical patch gear & talismans configuration for Lab
// =============================================================================
// Allows testing new patch equipment before owning it:
//   1. Explorer's skilling gear (Gloves, Boots, Hat, Watch — base or refined ★)
//   2. Combat gear overrides (Gemini Gloves, Orion's Shield, or any combat item)
//   3. Belt & Talismans (Talisman/Dragon/Orion's Belt + combat & skilling lines)

import { useState, useMemo } from "react";
import type {
  GameData,
  TalismanItemConfig,
  TalismanLineConfig,
  TalismanTypeHrid,
} from "../../engine/types";
import {
  getBeltItems,
  getBeltInfo,
  getTalismanModifiers,
  getTalismanLineRawValue,
  getEnhancementMultiplier,
  isUnmodeledTalismanModifier,
  formatTalismanValue,
  VIRTUAL_COMBAT_STYLE_ACCURACY,
  VIRTUAL_COMBAT_STYLE_DAMAGE,
  VIRTUAL_SKILL_CHALLENGE_SUCCESS,
  VIRTUAL_SKILL_SPEED,
  VIRTUAL_SKILL_EFFICIENCY,
} from "../../engine/talisman";
import {
  EMPTY_LAB_WHAT_IF,
  EXPLORERS_SLOT_SPECS,
  countActiveWhatIf,
  labTalismanPreset,
  type LabWhatIfState,
  type CombatGearOverrideEntry,
  type CombatStyleFilter,
} from "../../features/labWhatIf";
import { getEquipmentOptionsForSlot } from "../player/ItemSearchSelect";
import CombatTalismanHelp from "../player/CombatTalismanHelp";

interface LabWhatIfPanelProps {
  gameData: GameData;
  state: LabWhatIfState;
  onChange: (next: LabWhatIfState) => void;
  disabled?: boolean;
}

const COMBAT_OVERRIDE_SLOTS: { slotHrid: string; label: string }[] = [
  { slotHrid: "/equipment_types/hands", label: "Hands" },
  { slotHrid: "/equipment_types/off_hand", label: "Off Hand" },
  { slotHrid: "/equipment_types/main_hand", label: "Main Hand" },
  { slotHrid: "/equipment_types/two_hand", label: "Two Hand" },
  { slotHrid: "/equipment_types/head", label: "Head" },
  { slotHrid: "/equipment_types/body", label: "Body" },
  { slotHrid: "/equipment_types/legs", label: "Legs" },
  { slotHrid: "/equipment_types/feet", label: "Feet" },
  { slotHrid: "/equipment_types/back", label: "Back" },
  { slotHrid: "/equipment_types/pouch", label: "Pouch" },
];

const GRADES = [1, 2, 3, 4, 5, 6] as const;

interface ModifierOption {
  hrid: string;
  label: string;
  group: string;
  isPercent: boolean;
  gradeValues: number[];
  unmodeled: boolean;
}

function buildCombatModifierOptions(gameData: GameData): ModifierOption[] {
  const mods = getTalismanModifiers(gameData, "/talisman_types/combat");
  const modMap = gameData.talismanModifierDetailMap ?? {};
  const options: ModifierOption[] = [];

  // Dynamic active-style options at top for multi-style labyrinth loadouts
  const sampleAcc = modMap["/talisman_modifiers/magic_accuracy"];
  const sampleDmg = modMap["/talisman_modifiers/magic_damage"];
  if (sampleDmg) {
    options.push({
      hrid: VIRTUAL_COMBAT_STYLE_DAMAGE,
      label: "[Active Style] Damage (auto)",
      group: "Dynamic",
      isPercent: sampleDmg.isPercent,
      gradeValues: sampleDmg.gradeValues,
      unmodeled: false,
    });
  }
  if (sampleAcc) {
    options.push({
      hrid: VIRTUAL_COMBAT_STYLE_ACCURACY,
      label: "[Active Style] Accuracy (auto)",
      group: "Dynamic",
      isPercent: sampleAcc.isPercent,
      gradeValues: sampleAcc.gradeValues,
      unmodeled: false,
    });
  }

  for (const m of mods) {
    const rawGroup = m.groupHrid.split("/").pop() ?? "other";
    const groupLabel = rawGroup.charAt(0).toUpperCase() + rawGroup.slice(1);
    const unmodeled = isUnmodeledTalismanModifier(m);
    options.push({
      hrid: m.hrid,
      label: unmodeled ? `${m.name} (unmodeled)` : m.name,
      group: groupLabel,
      isPercent: m.isPercent,
      gradeValues: m.gradeValues,
      unmodeled,
    });
  }
  return options;
}

function buildSkillingModifierOptions(gameData: GameData): ModifierOption[] {
  const mods = getTalismanModifiers(gameData, "/talisman_types/skilling");
  const modMap = gameData.talismanModifierDetailMap ?? {};
  const options: ModifierOption[] = [];

  const sampleCs = modMap["/talisman_modifiers/milking_challenge_success"];
  const sampleSpd = modMap["/talisman_modifiers/milking_speed"];
  const sampleEff = modMap["/talisman_modifiers/milking_efficiency"];
  if (sampleCs) {
    options.push({
      hrid: VIRTUAL_SKILL_CHALLENGE_SUCCESS,
      label: "[Active Skill] Challenge Success (auto)",
      group: "Dynamic (All Skills)",
      isPercent: sampleCs.isPercent,
      gradeValues: sampleCs.gradeValues,
      unmodeled: false,
    });
  }
  if (sampleSpd) {
    options.push({
      hrid: VIRTUAL_SKILL_SPEED,
      label: "[Active Skill] Speed (auto)",
      group: "Dynamic (All Skills)",
      isPercent: sampleSpd.isPercent,
      gradeValues: sampleSpd.gradeValues,
      unmodeled: false,
    });
  }
  if (sampleEff) {
    options.push({
      hrid: VIRTUAL_SKILL_EFFICIENCY,
      label: "[Active Skill] Efficiency (auto, non-Enh)",
      group: "Dynamic (All Skills)",
      isPercent: sampleEff.isPercent,
      gradeValues: sampleEff.gradeValues,
      unmodeled: false,
    });
  }

  // Only prioritize lab-relevant groups first (Challenge Success, Speed, Efficiency)
  const relevantGroups = new Set([
    "/talisman_modifier_groups/speed",
    "/talisman_modifier_groups/efficiency",
    "/talisman_modifier_groups/other",
  ]);
  const sorted = [...mods].sort((a, b) => {
    const aRel =
      relevantGroups.has(a.groupHrid) && !a.hrid.includes("essence_find")
        ? 0
        : 1;
    const bRel =
      relevantGroups.has(b.groupHrid) && !b.hrid.includes("essence_find")
        ? 0
        : 1;
    if (aRel !== bRel) return aRel - bRel;
    const aUniv = a.scopeHrid === "/talisman_modifier_scopes/universal" ? 0 : 1;
    const bUniv = b.scopeHrid === "/talisman_modifier_scopes/universal" ? 0 : 1;
    if (aUniv !== bUniv) return aUniv - bUniv;
    return (a.sortIndex ?? 999) - (b.sortIndex ?? 999);
  });

  for (const m of sorted) {
    const unmodeled = isUnmodeledTalismanModifier(m);
    let groupLabel = "Other";
    if (m.hrid.includes("challenge_success")) groupLabel = "Challenge Success";
    else if (m.groupHrid === "/talisman_modifier_groups/speed") groupLabel = "Speed";
    else if (m.groupHrid === "/talisman_modifier_groups/efficiency") groupLabel = "Efficiency";
    else if (m.groupHrid === "/talisman_modifier_groups/special") groupLabel = "Special (no lab effect)";
    else groupLabel = "Loot / XP (no lab effect)";

    options.push({
      hrid: m.hrid,
      label: unmodeled ? `${m.name} (unmodeled)` : m.name,
      group: groupLabel,
      isPercent: m.isPercent,
      gradeValues: m.gradeValues,
      unmodeled,
    });
  }
  return options;
}

function groupOptions(options: ModifierOption[]): Array<[string, ModifierOption[]]> {
  const map = new Map<string, ModifierOption[]>();
  for (const opt of options) {
    const list = map.get(opt.group) ?? [];
    list.push(opt);
    map.set(opt.group, list);
  }
  return Array.from(map.entries());
}

export default function LabWhatIfPanel({
  gameData,
  state,
  onChange,
  disabled = false,
}: LabWhatIfPanelProps) {
  const [expanded, setExpanded] = useState(false);
  const [talismanTab, setTalismanTab] = useState<TalismanTypeHrid>(
    "/talisman_types/combat"
  );

  const activeCount = countActiveWhatIf(state);

  const beltItems = useMemo(() => getBeltItems(gameData), [gameData]);
  const beltInfo = useMemo(
    () =>
      getBeltInfo(
        state.beltAndTalismans.beltHrid,
        state.beltAndTalismans.beltEnhancement,
        gameData
      ),
    [state.beltAndTalismans.beltHrid, state.beltAndTalismans.beltEnhancement, gameData]
  );

  const combatModOptions = useMemo(
    () => buildCombatModifierOptions(gameData),
    [gameData]
  );
  const skillingModOptions = useMemo(
    () => buildSkillingModifierOptions(gameData),
    [gameData]
  );
  const combatModGroups = useMemo(
    () => groupOptions(combatModOptions),
    [combatModOptions]
  );
  const skillingModGroups = useMemo(
    () => groupOptions(skillingModOptions),
    [skillingModOptions]
  );
  const combatModByHrid = useMemo(
    () => new Map(combatModOptions.map((o) => [o.hrid, o])),
    [combatModOptions]
  );
  const skillingModByHrid = useMemo(
    () => new Map(skillingModOptions.map((o) => [o.hrid, o])),
    [skillingModOptions]
  );

  const slotEquipOptions = useMemo(() => {
    const map: Record<string, { hrid: string; name: string }[]> = {};
    for (const s of COMBAT_OVERRIDE_SLOTS) {
      map[s.slotHrid] = getEquipmentOptionsForSlot(gameData, s.slotHrid);
    }
    return map;
  }, [gameData]);

  // Compute total double-progress bonus from currently selected Explorer's gear
  const totalExplorersDp = useMemo(() => {
    let dp = 0;
    for (const spec of EXPLORERS_SLOT_SPECS) {
      const sel = state.explorersGear[spec.key];
      if (!sel?.itemHrid) continue;
      const item = gameData.itemDetailMap[sel.itemHrid];
      const ed = item?.equipmentDetail;
      if (!ed) continue;
      const base = ed.noncombatStats?.skillingChallengeDoubleProgress ?? 0;
      const enh = ed.noncombatEnhancementBonuses?.skillingChallengeDoubleProgress ?? 0;
      const mult = getEnhancementMultiplier(gameData, sel.enhancementLevel);
      dp += base + enh * mult;
    }
    return dp;
  }, [state.explorersGear, gameData]);

  // --- Explorer's handlers ---
  const setExplorerSlot = (
    key: (typeof EXPLORERS_SLOT_SPECS)[number]["key"],
    itemHrid: string,
    enhancementLevel?: number
  ) => {
    onChange({
      ...state,
      explorersGear: {
        ...state.explorersGear,
        [key]: {
          itemHrid,
          enhancementLevel:
            enhancementLevel ?? state.explorersGear[key].enhancementLevel,
        },
      },
    });
  };

  const setAllExplorers = (variant: "none" | "base" | "refined", enh: number) => {
    const next = { ...state.explorersGear };
    for (const spec of EXPLORERS_SLOT_SPECS) {
      next[spec.key] = {
        itemHrid:
          variant === "none"
            ? ""
            : variant === "base"
              ? spec.baseHrid
              : spec.refinedHrid,
        enhancementLevel: enh,
      };
    }
    onChange({ ...state, explorersGear: next });
  };

  // --- Combat override handlers ---
  const addCombatOverride = (
    slotHrid: string,
    itemHrid: string,
    enhancementLevel: number,
    styleFilter: CombatStyleFilter
  ) => {
    const existingIdx = state.combatGearOverrides.findIndex(
      (o) => o.slotHrid === slotHrid && o.styleFilter === styleFilter
    );
    const entry: CombatGearOverrideEntry = {
      id: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
      slotHrid,
      itemHrid,
      enhancementLevel,
      styleFilter,
    };
    const nextList = [...state.combatGearOverrides];
    if (existingIdx >= 0) nextList[existingIdx] = { ...entry, id: nextList[existingIdx].id };
    else nextList.push(entry);
    onChange({ ...state, combatGearOverrides: nextList });
  };

  const updateCombatOverride = (
    id: string,
    patch: Partial<CombatGearOverrideEntry>
  ) => {
    onChange({
      ...state,
      combatGearOverrides: state.combatGearOverrides.map((o) =>
        o.id === id ? { ...o, ...patch } : o
      ),
    });
  };

  const removeCombatOverride = (id: string) => {
    onChange({
      ...state,
      combatGearOverrides: state.combatGearOverrides.filter((o) => o.id !== id),
    });
  };

  // --- Belt & Talisman handlers ---
  const setBelt = (beltHrid: string | null, beltEnhancement?: number) => {
    const enh = beltEnhancement ?? state.beltAndTalismans.beltEnhancement;
    const nextInfo = getBeltInfo(beltHrid, enh, gameData);
    const targetSlots = nextInfo?.slots ?? 0;

    // Preserve existing talismans and pad up to targetSlots for both types
    const existingCombat = state.beltAndTalismans.talismans.filter(
      (t) => t.typeHrid === "/talisman_types/combat"
    );
    const existingSkilling = state.beltAndTalismans.talismans.filter(
      (t) => t.typeHrid === "/talisman_types/skilling"
    );
    while (existingCombat.length < targetSlots) {
      existingCombat.push({ typeHrid: "/talisman_types/combat", lines: [] });
    }
    while (existingSkilling.length < targetSlots) {
      existingSkilling.push({ typeHrid: "/talisman_types/skilling", lines: [] });
    }

    onChange({
      ...state,
      beltAndTalismans: {
        beltHrid,
        beltEnhancement: enh,
        talismans: [...existingCombat, ...existingSkilling],
      },
    });
  };

  const activeTalismansOfType = useMemo(() => {
    const list = state.beltAndTalismans.talismans.filter(
      (t) => t.typeHrid === talismanTab
    );
    const slots = beltInfo?.slots ?? 0;
    const padded: TalismanItemConfig[] = [...list];
    while (padded.length < slots) {
      padded.push({ typeHrid: talismanTab, lines: [] });
    }
    return padded.slice(0, slots);
  }, [state.beltAndTalismans.talismans, talismanTab, beltInfo]);

  const updateTalismansForType = (
    typeHrid: TalismanTypeHrid,
    updatedOfType: TalismanItemConfig[]
  ) => {
    const others = state.beltAndTalismans.talismans.filter(
      (t) => t.typeHrid !== typeHrid
    );
    onChange({
      ...state,
      beltAndTalismans: {
        ...state.beltAndTalismans,
        talismans: [...others, ...updatedOfType],
      },
    });
  };

  const updateTalismanLine = (
    slotIdx: number,
    lineIdx: number,
    patch: Partial<TalismanLineConfig>
  ) => {
    const next = activeTalismansOfType.map((t, i) => {
      if (i !== slotIdx) return t;
      const nextLines = t.lines.map((l, j) =>
        j === lineIdx ? { ...l, ...patch } : l
      );
      return { ...t, lines: nextLines };
    });
    updateTalismansForType(talismanTab, next);
  };

  const currentModGroups =
    talismanTab === "/talisman_types/combat" ? combatModGroups : skillingModGroups;
  const currentModByHrid =
    talismanTab === "/talisman_types/combat" ? combatModByHrid : skillingModByHrid;
  const preset = labTalismanPreset(talismanTab).filter((hrid) => currentModByHrid.has(hrid));
  const hasUnavailableLines = activeTalismansOfType.some((t) =>
    t.lines.some((line) => !currentModByHrid.has(line.modifierHrid))
  );

  const addTalismanLine = (slotIdx: number) => {
    const maxLines = gameData.talismanInfo?.maxModifierCount ?? 4;
    const next = activeTalismansOfType.map((t, i) => {
      if (i !== slotIdx || t.lines.length >= maxLines) return t;
      const defaultHrid = [...preset, ...currentModByHrid.keys()].find(
        (hrid) => !t.lines.some((line) => line.modifierHrid === hrid)
      );
      if (!defaultHrid) return t;
      return {
        ...t,
        lines: [...t.lines, { modifierHrid: defaultHrid, grade: 6 }],
      };
    });
    updateTalismansForType(talismanTab, next);
  };

  const removeTalismanLine = (slotIdx: number, lineIdx: number) => {
    const next = activeTalismansOfType.map((t, i) => {
      if (i !== slotIdx) return t;
      return { ...t, lines: t.lines.filter((_, j) => j !== lineIdx) };
    });
    updateTalismansForType(talismanTab, next);
  };

  const fillTalismanPreset = (grade: number) => {
    const slots = beltInfo?.slots ?? 0;
    if (slots <= 0) return;
    const presetLines = preset.slice(0, gameData.talismanInfo?.maxModifierCount ?? 4);
    const filled: TalismanItemConfig[] = Array.from({ length: slots }, () => ({
      typeHrid: talismanTab,
      lines: presetLines.map((modifierHrid) => ({ modifierHrid, grade })),
    }));
    updateTalismansForType(talismanTab, filled);
  };

  const clearTalismansOfType = () => {
    const slots = beltInfo?.slots ?? 0;
    const empty: TalismanItemConfig[] = Array.from({ length: slots }, () => ({
      typeHrid: talismanTab,
      lines: [],
    }));
    updateTalismansForType(talismanTab, empty);
  };

  const hasNewCombatItems =
    Boolean(gameData.itemDetailMap["/items/gemini_gloves_refined"]) ||
    Boolean(gameData.itemDetailMap["/items/orions_shield_refined"]) ||
    Boolean(gameData.itemDetailMap["/items/taurus_slasher_refined"]);

  const powerMult = 1 + (beltInfo?.talismanPower ?? 0);

  return (
    <div className="bg-gray-800 rounded-lg border border-gray-700 overflow-hidden">
      <button
        type="button"
        onClick={() => setExpanded(!expanded)}
        className="w-full flex items-center justify-between px-4 py-3 text-left cursor-pointer hover:bg-gray-700/30 transition-colors"
      >
        <div className="flex items-center gap-2 min-w-0">
          <svg
            className={`w-3.5 h-3.5 shrink-0 transition-transform text-gray-400 ${
              expanded ? "rotate-90" : ""
            }`}
            fill="none"
            viewBox="0 0 24 24"
            stroke="currentColor"
          >
            <path
              strokeLinecap="round"
              strokeLinejoin="round"
              strokeWidth={2}
              d="M9 5l7 7-7 7"
            />
          </svg>
          <span className="text-sm font-semibold text-gray-200 uppercase tracking-wider truncate">
            Gear &amp; Talismans
          </span>
        </div>
        <div className="flex items-center gap-2 shrink-0">
          {activeCount > 0 && (
            <span className="text-[10px] bg-blue-900/50 text-blue-300 border border-blue-700/60 px-1.5 py-0.5 rounded">
              {activeCount} active
            </span>
          )}
        </div>
      </button>

      {expanded && (
        <div className="px-4 pb-4 space-y-4 border-t border-gray-700/60 pt-3">
          <div className="flex items-center justify-between gap-2">
            <div className="text-[10px] text-gray-400 leading-relaxed">
              Try gear changes on your imported loadouts. Skilling results update
              live. Run Find Max Levels again after changing combat gear.
            </div>
            {activeCount > 0 && (
              <button
                type="button"
                disabled={disabled}
                onClick={() => onChange(EMPTY_LAB_WHAT_IF)}
                className="text-[10px] text-red-400 hover:text-red-300 shrink-0 cursor-pointer disabled:opacity-50"
              >
                Reset all
              </button>
            )}
          </div>

          {/* ============================================================= */}
          {/* 1. Explorer's Skilling Gear                                   */}
          {/* ============================================================= */}
          <div className="space-y-2">
            <div className="flex items-center justify-between">
              <div className="text-[10px] font-semibold uppercase tracking-wider text-emerald-400">
                Explorer&apos;s Skilling Gear (Lab Rooms)
              </div>
              <div className="flex gap-1">
                <button
                  type="button"
                  disabled={disabled}
                  onClick={() => setAllExplorers("base", 10)}
                  className="text-[10px] px-1.5 py-0.5 rounded bg-gray-900 border border-gray-600 text-gray-300 hover:border-gray-400 cursor-pointer"
                >
                  All +10
                </button>
                <button
                  type="button"
                  disabled={disabled}
                  onClick={() => setAllExplorers("refined", 10)}
                  className="text-[10px] px-1.5 py-0.5 rounded bg-gray-900 border border-emerald-700/70 text-emerald-300 hover:border-emerald-500 cursor-pointer"
                >
                  All ★+10
                </button>
                <button
                  type="button"
                  disabled={disabled}
                  onClick={() => setAllExplorers("none", 10)}
                  className="text-[10px] px-1.5 py-0.5 rounded bg-gray-900 border border-gray-700 text-gray-500 hover:text-gray-300 cursor-pointer"
                >
                  Clear
                </button>
              </div>
            </div>

            <div className="space-y-1.5">
              {EXPLORERS_SLOT_SPECS.map((spec) => {
                const cur = state.explorersGear[spec.key];
                const hasItem = !!cur.itemHrid;
                return (
                  <div key={spec.key} className="space-y-0.5">
                    <div className="flex items-center gap-1.5">
                      <span
                        className="text-[11px] text-gray-300 w-12 shrink-0"
                        title={spec.skillsLabel}
                      >
                        {spec.label}
                      </span>
                      <select
                        value={cur.itemHrid}
                        disabled={disabled}
                        onChange={(e) => setExplorerSlot(spec.key, e.target.value)}
                        className="flex-1 min-w-0 bg-gray-900 text-gray-200 text-[11px] border border-gray-600 rounded px-1.5 py-1 focus:outline-none focus:border-blue-500"
                      >
                        <option value="">Current (imported)</option>
                        <option value={spec.baseHrid}>
                          {gameData.itemDetailMap[spec.baseHrid]?.name ?? `Explorer's ${spec.label}`}
                        </option>
                        <option value={spec.refinedHrid}>
                          {gameData.itemDetailMap[spec.refinedHrid]?.name ?? `Explorer's ${spec.label} ★`}
                        </option>
                      </select>
                      {hasItem && (
                        <div className="flex items-center gap-0.5 shrink-0">
                          <span className="text-[10px] text-gray-500">+</span>
                          <input
                            type="number"
                            min={0}
                            max={20}
                            step={1}
                            value={cur.enhancementLevel}
                            disabled={disabled}
                            aria-label={`Explorer's ${spec.label} enhancement level`}
                            onChange={(e) =>
                              setExplorerSlot(
                                spec.key,
                                cur.itemHrid,
                                Math.max(0, Math.min(20, Math.floor(Number(e.target.value) || 0)))
                              )
                            }
                            className="w-11 bg-gray-900 text-gray-200 text-[11px] text-center border border-gray-600 rounded px-1 py-0.5 focus:outline-none focus:border-blue-500"
                          />
                        </div>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
            {totalExplorersDp > 0 && (
              <div className="text-[10px] text-emerald-400/90">
                Explorer&apos;s set bonus: +{(totalExplorersDp * 100).toFixed(2)}% Double Progress across all 10 skilling rooms
              </div>
            )}
          </div>

          {/* ============================================================= */}
          {/* 2. Combat Gear Overrides                                      */}
          {/* ============================================================= */}
          <div className="space-y-2 border-t border-gray-700/60 pt-3">
            <div className="flex items-center justify-between gap-2">
              <div className="text-[10px] font-semibold uppercase tracking-wider text-blue-400">
                Combat Gear Overrides
              </div>
              <button
                type="button"
                disabled={disabled}
                onClick={() =>
                  addCombatOverride(
                    "/equipment_types/hands",
                    "/items/gemini_gloves_refined",
                    10,
                    "magic"
                  )
                }
                className="text-[10px] px-1.5 py-0.5 rounded bg-gray-900 border border-gray-600 text-gray-300 hover:border-blue-500 cursor-pointer"
              >
                + Add slot
              </button>
            </div>

            {hasNewCombatItems && (
              <div className="flex flex-wrap gap-1">
                {gameData.itemDetailMap["/items/gemini_gloves_refined"] && (
                  <button
                    type="button"
                    disabled={disabled}
                    onClick={() =>
                      addCombatOverride(
                        "/equipment_types/hands",
                        "/items/gemini_gloves_refined",
                        10,
                        "magic"
                      )
                    }
                    className="text-[10px] px-1.5 py-0.5 rounded bg-blue-950/60 border border-blue-800/70 text-blue-300 hover:bg-blue-900/50 cursor-pointer"
                  >
                    + Gemini Gloves ★+10 (Magic)
                  </button>
                )}
                {gameData.itemDetailMap["/items/orions_shield_refined"] && (
                  <button
                    type="button"
                    disabled={disabled}
                    onClick={() =>
                      addCombatOverride(
                        "/equipment_types/off_hand",
                        "/items/orions_shield_refined",
                        10,
                        "ranged"
                      )
                    }
                    className="text-[10px] px-1.5 py-0.5 rounded bg-blue-950/60 border border-blue-800/70 text-blue-300 hover:bg-blue-900/50 cursor-pointer"
                  >
                    + Orion&apos;s Shield ★+10 (Ranged)
                  </button>
                )}
                {gameData.itemDetailMap["/items/taurus_slasher_refined"] && (
                  <button
                    type="button"
                    disabled={disabled}
                    onClick={() =>
                      addCombatOverride(
                        "/equipment_types/two_hand",
                        "/items/taurus_slasher_refined",
                        10,
                        "melee"
                      )
                    }
                    className="text-[10px] px-1.5 py-0.5 rounded bg-blue-950/60 border border-blue-800/70 text-blue-300 hover:bg-blue-900/50 cursor-pointer"
                  >
                    + Taurus Slasher ★+10 (Melee)
                  </button>
                )}
              </div>
            )}

            {state.combatGearOverrides.length > 0 ? (
              <div className="space-y-1.5">
                {state.combatGearOverrides.map((ov) => {
                  const options = slotEquipOptions[ov.slotHrid] ?? [];
                  return (
                    <div
                      key={ov.id}
                      className="bg-gray-900/70 border border-gray-700 rounded p-1.5 space-y-1"
                    >
                      <div className="flex items-center gap-1">
                        <select
                          value={ov.slotHrid}
                          disabled={disabled}
                          onChange={(e) => {
                            const newSlot = e.target.value;
                            const firstOpt = slotEquipOptions[newSlot]?.[0]?.hrid ?? "";
                            updateCombatOverride(ov.id, {
                              slotHrid: newSlot,
                              itemHrid: firstOpt,
                            });
                          }}
                          className="w-20 bg-gray-950 text-gray-300 text-[10px] border border-gray-700 rounded px-1 py-0.5"
                        >
                          {COMBAT_OVERRIDE_SLOTS.map((s) => (
                            <option key={s.slotHrid} value={s.slotHrid}>
                              {s.label}
                            </option>
                          ))}
                        </select>
                        <select
                          value={ov.styleFilter}
                          disabled={disabled}
                          onChange={(e) =>
                            updateCombatOverride(ov.id, {
                              styleFilter: e.target.value as CombatStyleFilter,
                            })
                          }
                          className="w-16 bg-gray-950 text-gray-300 text-[10px] border border-gray-700 rounded px-1 py-0.5"
                          title="Apply only to combat loadouts using this weapon style"
                        >
                          <option value="all">All</option>
                          <option value="magic">Magic</option>
                          <option value="ranged">Ranged</option>
                          <option value="melee">Melee</option>
                        </select>
                        <div className="flex items-center gap-0.5 ml-auto">
                          <span className="text-[10px] text-gray-500">+</span>
                          <input
                            type="number"
                            min={0}
                            max={20}
                            step={1}
                            value={ov.enhancementLevel}
                            disabled={disabled}
                            onChange={(e) =>
                              updateCombatOverride(ov.id, {
                                enhancementLevel: Math.max(
                                  0,
                                  Math.min(20, Math.floor(Number(e.target.value) || 0))
                                ),
                              })
                            }
                            className="w-10 bg-gray-950 text-gray-200 text-[10px] text-center border border-gray-700 rounded px-1 py-0.5"
                          />
                        </div>
                        <button
                          type="button"
                          disabled={disabled}
                          onClick={() => removeCombatOverride(ov.id)}
                          className="text-gray-500 hover:text-red-400 text-xs px-1 cursor-pointer"
                          title="Remove override"
                        >
                          &times;
                        </button>
                      </div>
                      <select
                        value={ov.itemHrid}
                        disabled={disabled}
                        onChange={(e) =>
                          updateCombatOverride(ov.id, { itemHrid: e.target.value })
                        }
                        className="w-full bg-gray-950 text-gray-200 text-[11px] border border-gray-700 rounded px-1.5 py-1 focus:outline-none focus:border-blue-500"
                      >
                        <option value="">-- select item --</option>
                        {options.map((opt) => (
                          <option key={opt.hrid} value={opt.hrid}>
                            {opt.name}
                          </option>
                        ))}
                      </select>
                    </div>
                  );
                })}
              </div>
            ) : (
              <div className="text-[10px] text-gray-500">
                Using imported combat gear.
              </div>
            )}
          </div>

          {/* ============================================================= */}
          {/* 3. Belt & Talismans                                           */}
          {/* ============================================================= */}
          {beltItems.length > 0 && (
            <div className="space-y-2 border-t border-gray-700/60 pt-3">
              <div className="text-[10px] font-semibold uppercase tracking-wider text-purple-400">
                Belt &amp; Talismans
              </div>

              <div className="flex items-center gap-1.5">
                <select
                  value={state.beltAndTalismans.beltHrid ?? ""}
                  disabled={disabled}
                  onChange={(e) => setBelt(e.target.value || null)}
                  className="flex-1 min-w-0 bg-gray-900 text-gray-200 text-[11px] border border-gray-600 rounded px-2 py-1 focus:outline-none focus:border-blue-500"
                >
                  <option value="">Use imported belts and talismans</option>
                  {beltItems.map((b) => (
                    <option key={b.hrid} value={b.hrid}>
                      {b.name} ({b.slots} slot{b.slots !== 1 ? "s" : ""})
                    </option>
                  ))}
                </select>
                {beltInfo && (
                  <div className="flex items-center gap-0.5 shrink-0">
                    <span className="text-[10px] text-gray-500">+</span>
                    <input
                      type="number"
                      min={0}
                      max={20}
                      step={1}
                      value={state.beltAndTalismans.beltEnhancement}
                      disabled={disabled}
                      aria-label="Belt enhancement level"
                      onChange={(e) =>
                        setBelt(
                          state.beltAndTalismans.beltHrid,
                          Math.max(0, Math.min(20, Math.floor(Number(e.target.value) || 0)))
                        )
                      }
                      className="w-11 bg-gray-900 text-gray-200 text-[11px] text-center border border-gray-600 rounded px-1 py-0.5 focus:outline-none focus:border-blue-500"
                    />
                  </div>
                )}
              </div>

              {beltInfo && (
                <>
                  <div className="text-[10px] text-purple-300/90">
                    {beltInfo.slots} talisman slot{beltInfo.slots !== 1 ? "s" : ""} &middot;{" "}
                    +{(beltInfo.talismanPower * 100).toFixed(2)}% Talisman Power
                  </div>

                  {/* Combat vs Skilling talisman tab bar */}
                  <div className="flex items-center justify-between gap-1">
                    <div className="flex gap-1">
                      <button
                        type="button"
                        onClick={() => setTalismanTab("/talisman_types/combat")}
                        className={`text-[10px] px-2 py-1 rounded border cursor-pointer ${
                          talismanTab === "/talisman_types/combat"
                            ? "bg-purple-700/60 border-purple-500 text-white"
                            : "bg-gray-900 border-gray-700 text-gray-400 hover:text-gray-200"
                        }`}
                      >
                        Combat ({state.beltAndTalismans.talismans.filter((t) => t.typeHrid === "/talisman_types/combat").reduce((s, t) => s + t.lines.length, 0)})
                      </button>
                      <button
                        type="button"
                        onClick={() => setTalismanTab("/talisman_types/skilling")}
                        className={`text-[10px] px-2 py-1 rounded border cursor-pointer ${
                          talismanTab === "/talisman_types/skilling"
                            ? "bg-purple-700/60 border-purple-500 text-white"
                            : "bg-gray-900 border-gray-700 text-gray-400 hover:text-gray-200"
                        }`}
                      >
                        Skilling ({state.beltAndTalismans.talismans.filter((t) => t.typeHrid === "/talisman_types/skilling").reduce((s, t) => s + t.lines.length, 0)})
                      </button>
                    </div>
                    <div className="flex gap-1">
                      <button
                        type="button"
                        disabled={disabled}
                        onClick={() => fillTalismanPreset(6)}
                        className="text-[10px] px-1.5 py-0.5 rounded bg-gray-900 border border-purple-700/60 text-purple-300 hover:border-purple-500 cursor-pointer"
                        title="Fill all active belt slots with grade 6 lines"
                      >
                        Fill G6
                      </button>
                      <button
                        type="button"
                        disabled={disabled}
                        onClick={() => fillTalismanPreset(4)}
                        className="text-[10px] px-1.5 py-0.5 rounded bg-gray-900 border border-gray-600 text-gray-300 hover:border-gray-400 cursor-pointer"
                        title="Fill all active belt slots with grade 4 lines"
                      >
                        G4
                      </button>
                      <button
                        type="button"
                        disabled={disabled}
                        onClick={clearTalismansOfType}
                        className="text-[10px] px-1.5 py-0.5 rounded bg-gray-900 border border-gray-700 text-gray-500 hover:text-gray-300 cursor-pointer"
                      >
                        Clear
                      </button>
                    </div>
                  </div>

                  {talismanTab === "/talisman_types/combat" && <CombatTalismanHelp labyrinth />}
                  {hasUnavailableLines && (
                    <p className="text-xs text-amber-300">
                      This game data no longer includes some saved modifiers. Replace
                      or remove the unavailable lines. They give no bonus.
                    </p>
                  )}
                  {/* Per-slot talisman editors */}
                  <div className="space-y-2">
                    {activeTalismansOfType.map((talisman, slotIdx) => {
                      const maxLines = gameData.talismanInfo?.maxModifierCount ?? 4;
                      return (
                        <div
                          key={`${talismanTab}-${slotIdx}`}
                          className="bg-gray-900/70 border border-gray-700 rounded p-2 space-y-1.5"
                        >
                          <div className="flex items-center justify-between">
                            <span className="text-[10px] font-medium text-gray-400">
                              Talisman #{slotIdx + 1}
                            </span>
                            {talisman.lines.length < maxLines && (
                              <button
                                type="button"
                                disabled={disabled}
                                onClick={() => addTalismanLine(slotIdx)}
                                className="text-[10px] text-purple-300 hover:text-purple-200 cursor-pointer disabled:opacity-50"
                              >
                                + Add line
                              </button>
                            )}
                          </div>

                          {talisman.lines.length === 0 ? (
                            <div className="text-[10px] text-gray-600 italic">
                              Empty slot
                            </div>
                          ) : (
                            <div className="space-y-1">
                              {talisman.lines.map((line, lineIdx) => {
                                const opt = currentModByHrid.get(line.modifierHrid);
                                const rawVal = opt
                                  ? getTalismanLineRawValue(opt, line.grade)
                                  : 0;
                                const effVal = rawVal * powerMult;
                                return (
                                  <div
                                    key={lineIdx}
                                    className="flex items-center gap-1"
                                  >
                                    <select
                                      value={line.modifierHrid}
                                      disabled={disabled}
                                      onChange={(e) =>
                                        updateTalismanLine(slotIdx, lineIdx, {
                                          modifierHrid: e.target.value,
                                        })
                                      }
                                      className="flex-1 min-w-0 bg-gray-950 text-gray-200 text-[10px] border border-gray-700 rounded px-1 py-0.5 focus:outline-none focus:border-purple-500"
                                    >
                                      {!opt && (
                                        <option disabled value={line.modifierHrid}>
                                          Unavailable · {line.modifierHrid.split("/").pop()?.replaceAll("_", " ").trim()}
                                        </option>
                                      )}
                                      {currentModGroups.map(([groupName, groupOpts]) => (
                                        <optgroup key={groupName} label={groupName}>
                                          {groupOpts.map((o) => (
                                            <option key={o.hrid} value={o.hrid}>
                                              {o.label}
                                            </option>
                                          ))}
                                        </optgroup>
                                      ))}
                                    </select>
                                    <select
                                      value={line.grade}
                                      disabled={disabled}
                                      onChange={(e) =>
                                        updateTalismanLine(slotIdx, lineIdx, {
                                          grade: Number(e.target.value) || 1,
                                        })
                                      }
                                      className="w-11 bg-gray-950 text-gray-200 text-[10px] border border-gray-700 rounded px-1 py-0.5"
                                    >
                                      {GRADES.map((g) => (
                                        <option key={g} value={g}>
                                          G{g}
                                        </option>
                                      ))}
                                    </select>
                                    <span
                                      className={`text-[10px] w-12 text-right tabular-nums shrink-0 ${
                                        opt?.unmodeled
                                          ? "text-amber-400/70"
                                          : "text-purple-300"
                                      }`}
                                      title={
                                        opt?.unmodeled
                                          ? "Special passive modifier is not modeled in combat calculations"
                                          : "Effective value including belt Talisman Power"
                                      }
                                    >
                                      {opt
                                        ? formatTalismanValue(effVal, opt.isPercent)
                                        : "—"}
                                    </span>
                                    <button
                                      type="button"
                                      disabled={disabled}
                                      onClick={() => removeTalismanLine(slotIdx, lineIdx)}
                                      className="text-gray-500 hover:text-red-400 text-xs px-0.5 cursor-pointer"
                                      title="Remove line"
                                    >
                                      &times;
                                    </button>
                                  </div>
                                );
                              })}
                            </div>
                          )}
                        </div>
                      );
                    })}
                  </div>
                </>
              )}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
