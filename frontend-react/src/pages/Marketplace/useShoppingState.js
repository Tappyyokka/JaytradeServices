import { useCallback, useEffect, useRef, useState } from "react";
import marketplaceRequest from "../../config/marketplaceApi";
import { shoppingStateErrorPolicy } from "./shoppingStateErrorPolicy";

// Account-scoped shopping intent only. Never upload anonymous/local preview state.
export default function useShoppingState(customerId) {
  const lifecycle = useRef({ generation: 0, pending: false });
  const [result, setResult] = useState(null);
  const [errorState, setErrorState] = useState(null);
  const [busyOwner, setBusyOwner] = useState(null);
  const requestRef = useRef(null);
  const data = result?.owner === customerId ? result.data : null;
  const error = errorState?.owner === customerId ? errorState.message : "";
  const stale = errorState?.owner === customerId ? errorState.stale : true;
  const busy = busyOwner === customerId;

  const request = useCallback(async (path, body) => {
    if (!customerId || lifecycle.current.pending) return false;
    if (path && (!data || stale)) {
      setErrorState({ owner: customerId, message: "Refresh your shopping lists before making changes.", stale: true });
      return false;
    }
    const generation = lifecycle.current.generation;
    const current = () => generation === lifecycle.current.generation;
    lifecycle.current.pending = true;
    setBusyOwner(customerId); setErrorState({ owner: customerId, message: "", stale: false });
    try {
      if (path) await marketplaceRequest("/shopping-state" + path, "PUT", body);
      if (!current()) return false;
      const next = await marketplaceRequest("/shopping-state");
      if (!current()) return false;
      setResult({ owner: customerId, data: next });
      setErrorState({ owner: customerId, message: "", stale: false });
      return true;
    } catch (failure) {
      if (current()) {
        const policy = shoppingStateErrorPolicy(failure, { mutation: Boolean(path) });
        if (policy.reconcile) {
          try {
            const refreshed = await marketplaceRequest("/shopping-state");
            if (!current()) return false;
            setResult({ owner: customerId, data: refreshed });
            setErrorState({ owner: customerId, message: "Shopping lists were refreshed. Check the current quantity before trying the change again.", stale: false });
          } catch {
            if (!current()) return false;
            setErrorState({ owner: customerId, message: "We could not confirm that change or refresh your shopping lists. Refresh before trying again.", stale: true });
          }
        } else {
          setErrorState({ owner: customerId, message: policy.message, stale: policy.stale });
        }
      }
      return false;
    } finally {
      if (current()) { lifecycle.current.pending = false; setBusyOwner(null); }
    }
  }, [customerId, data, stale]);
  useEffect(() => { requestRef.current = request; }, [request]);

  useEffect(() => {
    const activeLifecycle = lifecycle.current;
    activeLifecycle.generation += 1;
    activeLifecycle.pending = false;
    const generation = activeLifecycle.generation;
    queueMicrotask(() => {
      if (customerId && activeLifecycle.generation === generation) void requestRef.current?.();
    });
    return () => { activeLifecycle.generation += 1; activeLifecycle.pending = false; };
  }, [customerId]);

  return { data, error, busy, stale, loading: Boolean(customerId && !data && !error),
    refresh: () => request(), change: (path, body) => request(path, body), clearError: () => setErrorState({ owner: customerId, message: "", stale: false }) };
}
