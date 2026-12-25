type Require = (id: string) => unknown;

/** A module of the Node that runs in Illustrator's panels, or null in a browser. */
export function nodeModule<Module>(id: string): Module | null {
  if (typeof window === "undefined") return null;
  const host = window as unknown as { cep_node?: { require?: Require }; require?: Require };
  const load = host.cep_node?.require ?? host.require;
  if (!load) return null;
  try {
    return load(id) as Module;
  } catch {
    return null;
  }
}
