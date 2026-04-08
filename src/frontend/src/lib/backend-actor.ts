import { useInternetIdentity } from "@caffeineai/core-infrastructure";
import { useRef } from "react";
import envJson from "../../env.json";
import { type Backend, createActor } from "../backend";

const env = (import.meta as unknown as { env: Record<string, string> }).env;
const USE_MOCK = env.VITE_USE_MOCK === "true";

/**
 * Resolves the backend canister ID using the following priority:
 * 1. env.json backend_canister_id  (populated at deployment time by the platform)
 * 2. import.meta.env.CANISTER_ID_BACKEND  (set via vite-plugin-environment)
 * 3. import.meta.env.VITE_CANISTER_ID_BACKEND  (legacy fallback)
 * Throws a clear error if no valid canister ID is found.
 */
function isValidCanisterId(value: string | undefined | null): value is string {
  return (
    typeof value === "string" &&
    value.length > 0 &&
    value !== "undefined" &&
    value !== "null"
  );
}

function resolveCanisterId(): string {
  // 1. env.json (populated at deployment time by the platform)
  const fromEnvJson = (envJson as Record<string, string>).backend_canister_id;
  if (isValidCanisterId(fromEnvJson)) return fromEnvJson;

  // 2. Platform runtime injection via window.__caffeine__ (primary runtime mechanism)
  const caffeine = (window as unknown as Record<string, Record<string, string>>)
    .__caffeine__;
  if (isValidCanisterId(caffeine?.backendCanisterId))
    return caffeine.backendCanisterId;
  if (isValidCanisterId(caffeine?.CANISTER_ID_BACKEND))
    return caffeine.CANISTER_ID_BACKEND;

  // 3. Alternative runtime injection via window.__env__
  const winEnv = (window as unknown as Record<string, Record<string, string>>)
    .__env__;
  if (isValidCanisterId(winEnv?.CANISTER_ID_BACKEND))
    return winEnv.CANISTER_ID_BACKEND;
  if (isValidCanisterId(winEnv?.backend_canister_id))
    return winEnv.backend_canister_id;

  // 4. Build-time env vars (work when vite-plugin-environment is properly configured)
  const fromImportMeta = env.CANISTER_ID_BACKEND;
  if (isValidCanisterId(fromImportMeta)) return fromImportMeta;

  const fromVitePrefix = env.VITE_CANISTER_ID_BACKEND;
  if (isValidCanisterId(fromVitePrefix)) return fromVitePrefix;

  throw new Error(
    "Backend canister ID could not be resolved. " +
      "Expected window.__caffeine__.backendCanisterId or window.__env__.CANISTER_ID_BACKEND " +
      "to be set at runtime by the platform.",
  );
}

// No-op file handlers (no object storage in use)
async function uploadFile(): Promise<Uint8Array> {
  throw new Error("File upload not supported");
}
// eslint-disable-next-line @typescript-eslint/no-explicit-any
async function downloadFile(): Promise<any> {
  throw new Error("File download not supported");
}

async function getMockBackend(): Promise<Backend> {
  const { mockBackend } = await import("../mocks/backend");
  return mockBackend as unknown as Backend;
}

let _anonymousActor: Backend | null = null;

export function getAnonymousActor(): Backend {
  if (USE_MOCK) {
    if (!_anonymousActor) {
      // Return a proxy that lazily resolves mock methods
      let mockResolved: Backend | null = null;
      getMockBackend().then((m) => {
        mockResolved = m;
      });
      _anonymousActor = new Proxy({} as Backend, {
        get(_target, prop) {
          if (mockResolved) {
            const fn = (mockResolved as unknown as Record<string, unknown>)[
              prop as string
            ];
            if (typeof fn === "function") return fn.bind(mockResolved);
          }
          // eslint-disable-next-line @typescript-eslint/no-explicit-any
          return (...args: any[]) =>
            getMockBackend().then((m) => {
              const fn = (m as unknown as Record<string, unknown>)[
                prop as string
              ];
              if (typeof fn === "function")
                return (fn as (...a: unknown[]) => unknown).apply(m, args);
            });
        },
      });
    }
    return _anonymousActor;
  }
  if (!_anonymousActor) {
    const canisterId = resolveCanisterId();
    _anonymousActor = createActor(canisterId, uploadFile, downloadFile);
  }
  return _anonymousActor;
}

export function useActor(): { actor: Backend | null; isFetching: boolean } {
  const { identity, loginStatus } = useInternetIdentity();
  const actorRef = useRef<Backend | null>(null);
  const prevIdentityRef = useRef<typeof identity>(undefined);

  const isFetching = loginStatus === "logging-in";

  if (USE_MOCK) {
    if (!actorRef.current) {
      actorRef.current = getAnonymousActor();
    }
    return { actor: actorRef.current, isFetching: false };
  }

  if (identity !== prevIdentityRef.current) {
    prevIdentityRef.current = identity;
    const canisterId = resolveCanisterId();
    if (identity) {
      actorRef.current = createActor(canisterId, uploadFile, downloadFile, {
        agentOptions: { identity },
      });
    } else {
      actorRef.current = getAnonymousActor();
    }
  }

  if (!actorRef.current) {
    actorRef.current = getAnonymousActor();
  }

  return { actor: actorRef.current, isFetching };
}
