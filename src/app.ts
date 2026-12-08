import type { Config } from "./config.ts";
import type { State } from "./state.ts";
import type { CsatProperties } from "./text-api.ts";

// What the request handlers and the scheduler share.
export type App = {
  config: Config;
  state: State;
  // Writes the state to STATE_FILE. Call it after every change.
  save: () => void;
  // IDs of the three CSAT customer properties, looked up when the service starts.
  csatProperties: CsatProperties;
  log: Log;
};

export type Log = (event: string, fields?: Record<string, unknown>) => void;

// One JSON line per event, so the logs can be filtered with jq.
export const printLog: Log = (event, fields) => {
  console.log(JSON.stringify({ time: new Date().toISOString(), msg: event, ...fields }));
};
