import { useEffect, useState } from "react";
import { Package } from "lucide-react";
import marketplaceRequest from "../../config/marketplaceApi";
import "./ResaleFoundation.css";

export function ResalePhoto({ listing, scope = "catalog", position = 0, alt = "", fallback = true }) {
  const direct = listing.images?.[position];
  const path = !direct && listing.photoCount > position ? `/resale/${scope}/${listing.id}/photo/${position}` : "";
  const key = `${path}:${listing.version ?? 0}`;
  const [loaded, setLoaded] = useState(null);
  useEffect(() => {
    if (!path) return;
    let active = true;
    marketplaceRequest(path).then(result => { if (active) setLoaded({ key, image: result.image }); }).catch(() => { if (active) setLoaded({ key, image: null }); });
    return () => { active = false; };
  }, [path, key]);
  const image = direct || (loaded?.key === key ? loaded.image : null);
  return image ? <img src={image} alt={alt} loading="lazy" /> : fallback ? <Package size={32} aria-label="Photo unavailable" /> : null;
}
export function ResaleModeration({ money, onChanged }) {
  const [result, setResult] = useState(null);
  const [error, setError] = useState("");
  const [revision, setRevision] = useState(0);
  const [page, setPage] = useState(1);
  const [busy, setBusy] = useState(false);
  const [selected, setSelected] = useState(null);
  const [reason, setReason] = useState("");
  useEffect(() => {
    let active = true;
    marketplaceRequest(`/resale/moderation?page=${page}`).then(data => { if (active) { setResult({ data, page, revision }); setError(""); } }).catch(failure => { if (active) setError(failure.message); });
    return () => { active = false; };
  }, [page, revision]);
  const current = result?.page === page && result?.revision === revision ? result.data : null;
  async function decide(action) {
    if (busy || !selected || reason.trim().length < 3) return;
    setBusy(true); setError("");
    try {
      await marketplaceRequest(`/resale/moderation/${selected.id}/${action}`, "POST", { version: selected.version, reason: reason.trim() });
      setSelected(null); setReason(""); setPage(1); setRevision(v => v + 1); onChanged();
    } catch (failure) { setError(failure.message); } finally { setBusy(false); }
  }
  return <section className="mp-resale-seller-page mp-s6-moderation">
    <h1>Resale moderation</h1><p>Local testing only. Review every image and the listing content before publishing. Checkout is unavailable.</p>
    {error && <p role="alert">{error}</p>}
    <button type="button" className="mp-resale-primary" disabled={busy} onClick={() => { setSelected(null); setReason(""); setError(""); setRevision(v => v + 1); }}>Refresh queue</button>
    {!current && !error && <p role="status">Loading moderation queue…</p>}
    {current?.listings.length === 0 && <p>No pending listings.</p>}
    {current?.listings.map(item => <article className="mp-s6-review" key={item.id}>
      <h2>{item.name}</h2><strong>{money.format(item.price)}</strong><p>{item.category} · {item.condition} · {item.location}</p><p>{item.description}</p><p>{item.brand || "No brand"} · {item.negotiable ? "Negotiable" : "Fixed asking price"}</p>
      <div className="mp-s6-review-photos">{Array.from({ length: item.photoCount }, (_, index) => <div key={index}><ResalePhoto listing={item} scope="moderation" position={index} alt={`Listing photo ${index + 1}`} /></div>)}</div>
      {selected?.id === item.id ? <div className="mp-s6-review-actions"><label>Review remarks<textarea maxLength={1000} value={reason} disabled={busy} onChange={e => setReason(e.target.value)} /></label><button type="button" disabled={busy || reason.trim().length < 3} onClick={() => decide("approve")}>Approve & publish</button><button type="button" disabled={busy || reason.trim().length < 3} onClick={() => decide("reject")}>Reject</button><button type="button" disabled={busy} onClick={() => { setSelected(null); setReason(""); }}>Cancel</button></div> : <button type="button" className="mp-resale-primary" disabled={busy} onClick={() => { setSelected(item); setReason(""); }}>Review decision</button>}
    </article>)}
    <div className="mp-s6-review-actions"><button type="button" disabled={page === 1 || busy} onClick={() => { setSelected(null); setPage(p => p - 1); }}>Previous</button><button type="button" disabled={!current?.hasMore || busy} onClick={() => { setSelected(null); setPage(p => p + 1); }}>Next</button></div>
  </section>;
}
