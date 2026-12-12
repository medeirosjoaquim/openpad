import type { LanguageLimits } from '../languages.ts';

export interface RawRun {
  /** Raw stdout of runners/run.sh (sectioned protocol). */
  stdout: string;
  /** stderr of the sandbox entrypoint itself (not the user's program). */
  stderr: string;
  oomKilled: boolean;
  killedByWatchdog: boolean;
}

export interface Backend {
  name: string;
  init(): Promise<void>;
  run(limits: LanguageLimits, payload: Buffer, hardTimeoutMs: number): Promise<RawRun>;
}
