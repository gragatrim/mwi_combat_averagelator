// =============================================================================
// usePersistedCharData — Persist raw character JSON to localStorage
// =============================================================================
// Keys used:
//   mwi-averagelator:lab-json      — raw text for labyrinth import
//   mwi-averagelator:shrine-levels — guild shrine combat-track levels for the lab
//   mwi-averagelator:lab-what-if   — hypothetical patch gear & talismans for the lab

import type { LabWhatIfState } from "../features/labWhatIf";

const LAB_KEY = "mwi-averagelator:lab-json";
const SHRINE_KEY = "mwi-averagelator:shrine-levels";
const LAB_WHAT_IF_KEY = "mwi-averagelator:lab-what-if";

export function saveLabJson(text: string): void {
  try {
    localStorage.setItem(LAB_KEY, text);
  } catch {
    // silently ignore
  }
}

export function loadLabJson(): string | null {
  try {
    const raw = localStorage.getItem(LAB_KEY);
    if (raw && raw.trim()) return raw;
    return null;
  } catch {
    return null;
  }
}

export function saveShrineLevels(levels: Record<string, number>): void {
  try {
    localStorage.setItem(SHRINE_KEY, JSON.stringify(levels));
  } catch {
    // silently ignore
  }
}

export function loadShrineLevels(): Record<string, number> | null {
  try {
    const raw = localStorage.getItem(SHRINE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (
      typeof parsed === "object" &&
      parsed !== null &&
      !Array.isArray(parsed) &&
      Object.values(parsed).every((v) => typeof v === "number")
    ) {
      return parsed as Record<string, number>;
    }
    return null;
  } catch {
    return null;
  }
}

export function saveLabWhatIf(state: LabWhatIfState): void {
  try {
    localStorage.setItem(LAB_WHAT_IF_KEY, JSON.stringify(state));
  } catch {
    // silently ignore
  }
}

export function loadLabWhatIf(): LabWhatIfState | null {
  try {
    const raw = localStorage.getItem(LAB_WHAT_IF_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (
      typeof parsed === "object" &&
      parsed !== null &&
      parsed.explorersGear &&
      Array.isArray(parsed.combatGearOverrides) &&
      parsed.beltAndTalismans &&
      Array.isArray(parsed.beltAndTalismans.talismans)
    ) {
      return parsed as LabWhatIfState;
    }
    return null;
  } catch {
    return null;
  }
}
