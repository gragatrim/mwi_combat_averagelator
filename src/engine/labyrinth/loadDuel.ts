import url from "./duel.wasm?url";

let compiled: Promise<WebAssembly.Module | null> | undefined;

// Compile once on the main thread. Workers share the compiled code, each
// with its own memory. Using arrayBuffer also works on static hosts that
// serve wasm as application/octet-stream.
export function loadDuelModule() {
  return (compiled ??= fetch(url)
    .then((response) => {
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      return response.arrayBuffer();
    })
    .then((bytes) => WebAssembly.compile(bytes))
    .catch((error) => {
      console.warn(
        "Fast Labyrinth simulation unavailable. Using the full simulator.",
        error,
      );
      return null;
    }));
}
