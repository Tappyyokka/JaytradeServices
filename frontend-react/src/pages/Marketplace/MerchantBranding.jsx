import { useEffect, useState } from "react";
import { Store, ImagePlus } from "lucide-react";

const limits = { logo: 512 * 1024, banner: 2 * 1024 * 1024 };

function readImage(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result);
    reader.onerror = () => reject(new Error("Image could not be read."));
    reader.readAsDataURL(file);
  });
}

export default function MerchantBranding({ row, call, onSaved, disabled }) {
  const [loaded, setLoaded] = useState(null);
  const [draft, setDraft] = useState(null);
  const [draftVersion, setDraftVersion] = useState(null);
  const [editing, setEditing] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [reload, setReload] = useState(0);
  const requestKey = `${row.userId}:${row.version}:${reload}`;

  useEffect(() => {
    let active = true;
    call("/mine/branding")
      .then(data => {
        if (active) setLoaded({ userId: row.userId, requestKey, data });
      })
      .catch(failure => {
        if (active) setLoaded({ userId: row.userId, requestKey, error: failure.message });
      });
    return () => { active = false; };
  }, [call, requestKey, row.userId]);

  const sameAccount = loaded?.userId === row.userId;
  const data = sameAccount ? loaded.data : null;
  const loading = !sameAccount || loaded.requestKey !== requestKey;
  const loadError = sameAccount && loaded.requestKey === requestKey ? loaded.error : "";
  const shown = editing ? draft : data;

  async function select(kind, file) {
    if (!file) return;
    setError("");
    if (!["image/jpeg", "image/png"].includes(file.type) || file.size > limits[kind]) {
      setError(`Choose a JPEG or PNG within the ${kind === "logo" ? "512 KB" : "2 MB"} limit.`);
      return;
    }
    setBusy(true);
    try {
      const value = await readImage(file);
      setDraft(current => ({ ...current, [kind]: value }));
    } catch (failure) {
      setError(failure.message);
    } finally {
      setBusy(false);
    }
  }

  function toggleEditing() {
    if (!editing) {
      setDraft(data);
      setDraftVersion(data.version);
    }
    setEditing(value => !value);
    setError("");
  }

  async function save() {
    setBusy(true);
    setError("");
    try {
      const value = await call("/mine/branding", {
        version: draftVersion,
        logo: draft.logo,
        banner: draft.banner,
      });
      setLoaded({ userId: row.userId, requestKey, data: value });
      setDraft(value);
      setDraftVersion(value.version);
      setEditing(false);
      onSaved(value.version);
    } catch (failure) {
      setError(failure.message);
    } finally {
      setBusy(false);
    }
  }

  return <section className="mmd-branding" aria-label="Store branding">
    <div className="mmd-preview-heading"><h3>Store preview</h3><span>Private preview · Not published</span></div>
    <div className="mmd-preview">
      <div className="mmd-cover">{shown?.banner && <img src={shown.banner} alt="Store banner" />}</div>
      <div className="mmd-preview-info">
        <div className="mmd-preview-logo">{shown?.logo ? <img src={shown.logo} alt="Store logo" /> : <Store size={32} />}</div>
        <h2>{row.name}</h2><p>@{row.username}</p><p>{row.description}</p>
      </div>
    </div>
    {(error || loadError) && <p role="alert">{error || loadError}</p>}
    {loading
      ? <p role="status">Loading store branding…</p>
      : !data
        ? <button type="button" disabled={disabled || busy} onClick={() => setReload(value => value + 1)}>Reload branding</button>
        : <button type="button" disabled={disabled || busy} onClick={toggleEditing}>
          <ImagePlus size={17} />{editing ? "Cancel" : "Edit logo and banner"}
        </button>}
    {editing && draft && <div className="mmd-branding-editor">
      {["logo", "banner"].map(kind => <div key={kind}>
        <label>{kind === "logo" ? "Store logo (512 KB max)" : "Cover banner (2 MB max)"}
          <input type="file" accept="image/png,image/jpeg" disabled={disabled || busy} onChange={event => {
            const file = event.target.files?.[0];
            event.target.value = "";
            void select(kind, file);
          }} />
        </label>
        <button type="button" disabled={disabled || busy || !draft[kind]} onClick={() => setDraft(value => ({ ...value, [kind]: null }))}>
          Remove {kind}
        </button>
      </div>)}
      <button type="button" disabled={disabled || busy} onClick={save}>{busy ? "Working…" : "Save branding"}</button>
    </div>}
  </section>;
}
