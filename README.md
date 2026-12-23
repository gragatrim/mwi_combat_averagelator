# MWI Labyrinth Averagelator

Import a full Milky Way Idle character export to find the highest clearable level for each Labyrinth monster, try equipment and talismans, optimize loadouts, and analyze floors.

**Find Max Levels** uses the selected loadout assignments and buffs. **Loadout Optimizer** searches each weapon with the existing greedy gear and ability search. It can miss a global optimum. **Apply & Re-Run** uses the winning loadouts for the selected monsters and preserves the other assignments.

Character exports, shrine levels and hypothetical gear selections stay in browser storage. **Upload Game Data** replaces the bundled game definitions for the current session.

## Development

Run `npm ci`, then `npm run dev`. Run `npm run build` for a production build.

The browser loads the precompiled `src/engine/labyrinth/duel.wasm` asset. No native compiler is needed for a normal build. After editing `duel.c`, run `npm run build:lab-wasm` with Clang targeting wasm32 and wasm-ld installed. Include the regenerated asset with the source change. Keep the stat order, buff order and record sizes in `duelBridge.ts` synchronized with the C engine.

## Verification

Run `npx vitest run test_labyrinth_fast.test.ts` to compare the fast engine directly with the full simulator using bundled game data and synthetic characters. The full suite also uses local character exports and logs in `live_data/`.

The fast engine models one 120-second encounter. The full TypeScript simulator handles unsupported encounters and runs when WebAssembly is unavailable. Check both implementations when game data or combat formulas change.

Each worker searches a whole weapon at a time. Ties favor the starting loadout, then the original weapon order. Workers share compiled code and retain parsed game data for up to a minute between runs. Each search starts with fresh character data, buffs and simulation caches.
