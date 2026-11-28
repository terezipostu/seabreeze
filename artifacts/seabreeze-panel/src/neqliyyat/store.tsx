import { EMPTY_STATE, type Machine, type TransportState } from "./data";

type Store = {
  state: TransportState;
  // lookups
  project: (id: number | null | undefined) => string;
  counterparty: (id: number | null | undefined) => string;
  operator: (id: number | null | undefined) => string;
  machine: (id: number | null | undefined) => Machine | undefined;
};

function build(state: TransportState): Store {
  const byId = <T extends { id: number }>(rows: T[]) => new Map(rows.map((r) => [r.id, r]));
  const projects = byId(state.projects);
  const counterparties = byId(state.counterparties);
  const operators = byId(state.operators);
  const machines = byId(state.machines);
  return {
    state,
    project: (id) => (id ? projects.get(id)?.name ?? "—" : "—"),
    counterparty: (id) => (id ? counterparties.get(id)?.name ?? "—" : "—"),
    operator: (id) => (id ? operators.get(id)?.fullName ?? "—" : "—"),
    machine: (id) => (id ? machines.get(id) : undefined),
  };
}

const STORE = build(EMPTY_STATE);

/**
 * The records the Nəqliyyat screens read. The department has no data source
 * yet — nothing is stored in the browser and nothing can be entered here — so
 * this is always the empty state. Real accounting will replace this one
 * function with server data; the screens stay as they are.
 */
export function useTransport(): Store {
  return STORE;
}
