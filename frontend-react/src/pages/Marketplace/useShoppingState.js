import { useEffect, useRef, useState } from "react";
import marketplaceRequest from "../../config/marketplaceApi";

// Account-scoped shopping intent only. Never upload anonymous/local preview state.
export default function useShoppingState(customerId) {
  const lifecycle = useRef({ generation: 0, pending: false });
  const [result, setResult] = useState(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [stale, setStale] = useState(true);
  const data = result?.owner === customerId ? result.data : null;

  async function request(path, body) {
    if (!customerId || lifecycle.current.pending) return false;
    if (path && (!data || stale)) {
      setError("Refresh your shopping lists before making changes.");
      return false;
    }
    const generation = lifecycle.current.generation;
    const current = () => generation === lifecycle.current.generation;
    lifecycle.current.pending = true;
    setBusy(true); setError("");
    try {
      if (path) await marketplaceRequest("/shopping-state" + path, "PUT", body);
      if (!current()) return false;
      const next = await marketplaceRequest("/shopping-state");
      if (!current()) return false;
      setResult({ owner: customerId, data: next });
      setStale(false);
      return true;
    } catch (failure) {
      if (current()) {
        setError(failure.message || "Shopping lists could not be synchronized.");
        setStale(true);
      }
      return false;
    } finally {
      if (current()) { lifecycle.current.pending = false; setBusy(false); }
    }
  }

  useEffect(() => {
    lifecycle.current.generation += 1;
    lifecycle.current.pending = false;
    setResult(null); setError(""); setStale(true); setBusy(false);
    if (customerId) void request();
    return () => { lifecycle.current.generation += 1; lifecycle.current.pending = false; };
  }, [customerId]);

  return { data, error, busy, stale, loading: Boolean(customerId && !data && !error),
    refresh: () => request(), change: (path, body) => request(path, body) };
}
