import type { XpBonusSettings } from "../../hooks/useLabyrinth";

interface Props {
  settings: XpBonusSettings;
  onChange: (settings: XpBonusSettings) => void;
}

export default function LabXpSettings({ settings, onChange }: Props) {
  const input =
    "bg-gray-900 border border-gray-600 rounded px-2 py-1 text-gray-200";
  return (
    <div className="bg-gray-800 rounded-lg border border-gray-700 p-4 space-y-2 text-xs text-gray-300">
      <h2 className="text-sm font-semibold uppercase tracking-wider">
        Labyrinth XP bonuses
      </h2>
      <label className="flex items-center justify-between">
        Community XP
        <select
          className={input}
          value={settings.communityBuffLevel}
          onChange={(e) =>
            onChange({
              ...settings,
              communityBuffLevel: Number(e.target.value),
            })
          }
        >
          <option value={0}>Off</option>
          {Array.from({ length: 20 }, (_, i) => (
            <option key={i} value={i + 1}>
              Lv {i + 1}
            </option>
          ))}
        </select>
      </label>
      <label className="flex items-center justify-between">
        MooPass (+5%)
        <input
          type="checkbox"
          checked={settings.mooPass}
          onChange={(e) => onChange({ ...settings, mooPass: e.target.checked })}
        />
      </label>
      <label className="flex items-center justify-between">
        Other XP (%)
        <input
          type="number"
          min={0}
          step={0.5}
          className={input + " w-16"}
          value={settings.additionalXpPercent}
          onChange={(e) =>
            onChange({
              ...settings,
              additionalXpPercent: Math.max(0, Number(e.target.value)),
            })
          }
        />
      </label>
      <p className="text-gray-400">
        XP bonuses have no effect on clear levels.
      </p>
    </div>
  );
}
