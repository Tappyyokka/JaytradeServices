import { useEffect, useRef, useState } from "react";
import marketplaceRequest from "../../config/marketplaceApi";

export default function useSuperstoreSocial(customerId) {
  const [result, setResult] = useState(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const pending = useRef(false);

  useEffect(() => {
    if (!customerId) return;
    let active = true;
    async function load() {
      try {
        const data = await marketplaceRequest("/social");
        if (active) setResult({ customerId, data });
      } catch (failure) {
        if (active) setError(failure.message);
      }
    }
    void load();
    return () => { active = false; };
  }, [customerId]);

  async function change(path, method, body) {
    if (!customerId || pending.current) return false;
    pending.current = true;
    setBusy(true);
    setError("");
    try {
      const response = path ? await marketplaceRequest(path, method, body) : true;
      setResult({ customerId, data: await marketplaceRequest("/social") });
      return response;
    } catch (failure) { setError(failure.message); return false; }
    finally { pending.current = false; setBusy(false); }
  }

  return { data: result?.customerId === customerId ? result?.data : null, error, busy, change, refresh: () => change() };
}
