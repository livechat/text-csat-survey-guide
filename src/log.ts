export type Log = (msg: string, fields?: Record<string, unknown>) => void;

// One JSON line per event, so `docker compose logs` output can be filtered with jq.
export const log: Log = (msg, fields = {}) => {
  console.log(JSON.stringify({ time: new Date().toISOString(), msg, ...fields }));
};
