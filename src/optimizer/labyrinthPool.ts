import type { GameData } from "../engine/types";
import { getLabyrinthMonsters } from "../features/labyrinthSimulator";
import { loadDuelModule } from "../engine/labyrinth/loadDuel";
import {
  collectLabResults,
  collectWeaponPool,
  labWeaponJobs,
  type LabyrinthOptProgress,
  type LabyrinthOptResult,
} from "./labyrinthOptimizer";
import type {
  LabOptInput,
  LabOptRequest,
  LabOptResponse,
} from "./labyrinthOptimizer.worker";

function send(worker: Worker, message: LabOptRequest) {
  worker.postMessage(message);
}

/** Keep compiled code and parsed game data warm between clicks. A new search
 * always gets a fresh snapshot of the character and its own simulation caches. */
export class LabyrinthPool {
  private workers: Worker[] = [];
  private reject?: (error: Error) => void;
  private idleTimer?: ReturnType<typeof setTimeout>;

  constructor(private game: GameData) {}

  get running() {
    return this.reject !== undefined;
  }

  cancel(
    error: Error = new DOMException("Optimization cancelled", "AbortError"),
  ) {
    clearTimeout(this.idleTimer);
    for (const worker of this.workers) worker.terminate();
    this.workers = [];
    this.reject?.(error);
    this.reject = undefined;
  }

  private init(module: WebAssembly.Module | null, input: LabOptInput) {
    const monsters = input.singleMonsterHrid
      ? 1
      : getLabyrinthMonsters(this.game).length;
    const jobs =
      input.bestGearMode === "owned"
        ? monsters * collectWeaponPool(input.charData.gearPool).length
        : Infinity;
    const count = Math.max(
      1,
      Math.min(jobs, 12, (navigator.hardwareConcurrency || 4) - 1),
    );
    if (this.workers.length >= count) return this.workers.slice(0, count);
    // Structured cloning every nested game object on the UI thread is costly.
    // Send the JSON once and parse it in parallel on the workers.
    const gameJson = JSON.stringify(this.game);
    while (this.workers.length < count) {
      const worker = new Worker(
        new URL("./labyrinthOptimizer.worker.ts", import.meta.url),
        { type: "module" },
      );
      this.workers.push(worker);
      try {
        send(worker, { type: "init", gameJson, module });
      } catch (error) {
        if (!(error instanceof DOMException && error.name === "DataCloneError"))
          throw error;
        // Some browsers permit WebAssembly but cannot clone a compiled module.
        send(worker, { type: "init", gameJson, module: null });
      }
    }
    return this.workers;
  }

  run(
    input: LabOptInput,
    onProgress: (progress: LabyrinthOptProgress) => void,
  ) {
    if (this.reject) this.cancel();
    clearTimeout(this.idleTimer);
    return new Promise<LabyrinthOptResult>((resolve, reject) => {
      this.reject = reject;
      let jobs: ReturnType<typeof labWeaponJobs>;
      let results: ReturnType<typeof collectLabResults>;
      let pending = 0;
      let active: Worker[];

      const fail = (error: Error) => {
        if (this.reject === reject) this.cancel(error);
      };

      const dispatch = (worker: Worker) => {
        const next = jobs.next();
        if (next.done) return;
        pending++;
        send(worker, { type: "weapon", ...next.value });
      };

      const receive = (worker: Worker, data: LabOptResponse) => {
        if (this.reject !== reject) return;
        try {
          switch (data.type) {
            case "progress":
              onProgress(data.progress);
              return;
            case "error":
              fail(new Error(data.message));
              return;
            case "plan":
              results = collectLabResults(data.plan, onProgress);
              jobs = labWeaponJobs(data.plan);
              for (const w of active) dispatch(w);
              break;
            case "score":
              pending--;
              results.accept(data.score);
              dispatch(worker);
              break;
          }
          // The baseline pass may skip every monster, or the gear pool may
          // be empty. Both are valid results with zero weapon jobs.
          if (pending === 0) {
            const result = results.result();
            for (const w of active) {
              send(w, { type: "release" });
              w.onmessage = w.onerror = w.onmessageerror = null;
            }
            this.reject = undefined;
            this.idleTimer = setTimeout(() => this.cancel(), 60_000);
            resolve(result);
          }
        } catch (error) {
          fail(error instanceof Error ? error : new Error(String(error)));
        }
      };

      loadDuelModule()
        .then((module) => {
          if (this.reject !== reject) return;
          active = this.init(module, input);
          for (const [i, worker] of active.entries()) {
            worker.onmessage = ({ data }: MessageEvent<LabOptResponse>) =>
              receive(worker, data);
            worker.onerror = (event) =>
              fail(new Error(event.message || "Labyrinth worker failed"));
            worker.onmessageerror = () =>
              fail(new Error("Could not read Labyrinth worker response"));
            send(worker, { type: "start", input, plan: i === 0 });
          }
        })
        .catch(fail);
    });
  }
}
