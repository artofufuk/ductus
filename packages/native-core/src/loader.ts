/** Loading the wasm module, and turning the native path on and off. */
import { decodeBase64 } from "./base64.js";
import { NATIVE_ABI_VERSION, type WasmExports } from "./exports.js";
import { WASM_BASE64, WASM_BYTE_LENGTH } from "./wasm-binary.generated.js";

export type NativeCoreState = "idle" | "loading" | "ready" | "failed" | "disabled";

/** The part of the WebAssembly API used here; its types come with the DOM library, which Node lacks. */
interface WasmApi {
  Module: new (bytes: Uint8Array) => object;
  Instance: new (module: object, imports: object) => { exports: unknown };
  compile(bytes: Uint8Array): Promise<object>;
  instantiate(module: object, imports: object): Promise<{ exports: unknown }>;
}

let state: NativeCoreState = "idle";
let lastError: string | undefined;
let loaded: WasmExports | null = null;
let enabledOverride: boolean | undefined;
let pending: Promise<boolean> | null = null;

function isEnabled(): boolean {
  const { process } = globalThis as { process?: { env?: Record<string, string | undefined> } };
  return enabledOverride ?? !["0", "off", "false"].includes(process?.env?.DUCTUS_NATIVE ?? "");
}

function wasmApi(): WasmApi {
  const api = (globalThis as { WebAssembly?: WasmApi }).WebAssembly;
  if (typeof api?.Module !== "function") throw new Error("WebAssembly is not available");
  return api;
}

function moduleBytes(): Uint8Array {
  const bytes = decodeBase64(WASM_BASE64);
  if (bytes.length !== WASM_BYTE_LENGTH) {
    throw new Error(`embedded wasm is ${bytes.length} bytes, expected ${WASM_BYTE_LENGTH}`);
  }
  return bytes;
}

function adopt(instance: { exports: unknown }): WasmExports {
  const exports = instance.exports as WasmExports;
  const version = exports.dt_abi_version();
  if (version !== NATIVE_ABI_VERSION) {
    throw new Error(`native core ABI ${version} does not match bindings ABI ${NATIVE_ABI_VERSION}`);
  }
  loaded = exports;
  state = "ready";
  lastError = undefined;
  return exports;
}

function fail(error: unknown): void {
  loaded = null;
  state = "failed";
  lastError = error instanceof Error ? error.message : String(error);
}

async function load(): Promise<boolean> {
  try {
    const api = wasmApi();
    const instance = await api.instantiate(await api.compile(moduleBytes()), {});
    if (!isEnabled()) {
      state = "disabled";
      return false;
    }
    adopt(instance);
    return true;
  } catch (error) {
    fail(error);
    return false;
  } finally {
    pending = null;
  }
}

/**
 * Loads the module asynchronously. Use this where synchronous compilation is
 * not allowed (Chromium refuses it on the main thread for modules over 4 KB).
 * Resolves to whether the native core is ready.
 */
export async function initNativeCore(): Promise<boolean> {
  if (!isEnabled()) {
    state = "disabled";
    return false;
  }
  if (state === "ready") return true;
  if (!pending) {
    state = "loading";
    pending = load();
  }
  return pending;
}

/**
 * The loaded module, or null. The first call loads it synchronously where the
 * host allows that (Node, workers) and otherwise starts an asynchronous load
 * and returns null until it completes.
 */
function core(): WasmExports | null {
  if (!isEnabled()) {
    state = "disabled";
    return null;
  }
  if (state === "ready") return loaded;
  if (state !== "idle") return null;
  try {
    const api = wasmApi();
    return adopt(new api.Instance(new api.Module(moduleBytes()), {}));
  } catch {
    // Refused on the main thread of a browser, or no WebAssembly at all, which the load below reports.
    void initNativeCore();
    return null;
  }
}

/** Runs `body` with the module, when it is loaded; disables the native path only on a WebAssembly trap. */
export function withCore<T>(body: (core: WasmExports) => T | null): T | null {
  const module = core();
  if (!module) return null;
  try {
    return body(module);
  } catch (error) {
    const api = (globalThis as { WebAssembly?: { RuntimeError?: new (...args: never[]) => Error } }).WebAssembly;
    if (api?.RuntimeError && error instanceof api.RuntimeError) fail(error);
    return null;
  }
}

/**
 * Loads the module now where the host allows synchronous compilation (Node,
 * workers) and otherwise starts loading it in the background. Packages that
 * use the native core call this when they are imported, so the Illustrator
 * panel, where Chromium refuses synchronous compilation on the main thread,
 * has the module ready before the first compile. Never throws or rejects.
 */
export function preloadNativeCore(): void {
  if (state === "idle") core();
}

/** Current loader state and the last error, if any. */
export function nativeCoreStatus(): { state: NativeCoreState; error?: string } {
  return lastError ? { state, error: lastError } : { state };
}

/** True when the native core is loaded (loading it synchronously if possible). */
export function nativeCoreAvailable(): boolean {
  return core() !== null;
}

/**
 * Turns the native path on or off for this process. `undefined` restores the
 * default (on unless the DUCTUS_NATIVE environment variable is 0/off/false).
 */
export function setNativeCoreEnabled(enabled: boolean | undefined): void {
  enabledOverride = enabled;
  if (!isEnabled()) state = "disabled";
  else if (state === "disabled" || state === "failed") state = loaded ? "ready" : "idle";
}
