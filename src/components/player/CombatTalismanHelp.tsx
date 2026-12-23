export default function CombatTalismanHelp({ labyrinth = false }: { labyrinth?: boolean }) {
  return (
    <details className="text-[11px] text-gray-400 leading-relaxed">
      <summary className="cursor-pointer text-purple-300">
        Combat specials · Only the strongest copy of each applies
      </summary>
      <ul className="mt-1 space-y-1">
        <li><b>Smite</b> scales with enemy max HP and reaches full damage bonus at 10,000 HP.</li>
        <li><b>Overkill</b> saves excess damage from direct kills for the next hit as true damage.
          {labyrinth && " Single-enemy Lab fights end before you can use it."}</li>
        <li><b>Echo</b> can repeat a cast’s damage or healing at half strength, without its secondary effects.</li>
        <li><b>Shatter</b> adds armor and resistance penetration on critical hits.</li>
        <li><b>Fortify</b> raises armor and resistances for 5 seconds when attacked, up to 3 stacks.</li>
        <li><b>Consistency</b> raises the minimum auto attack roll to a percentage of its maximum.</li>
      </ul>
    </details>
  );
}
