import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import PublishedAdminContent from "../PublishedAdminContent";
import { ChevronDown, ChevronRight, Heart, Star, UserRound, Package, PackageCheck, Home, LayoutGrid, ShoppingBag, ShoppingCart, Laptop, Shirt, Lamp, Watch, Store, Settings, Moon,
  Recycle, ArrowRight, MapPin, X, Smartphone, Menu, Search, Plus, Bike, Music, BookOpen, Camera, Tv, Sofa, Backpack, Gamepad2, Headphones
 } from "lucide-react";
import { budgetPreviews, flashDealProgress, isClosedOrder, orderStage, sampleDiscovery } from "./marketplaceData";
import { FlashDeals, PromotionalCarousel, ShopByBudget } from "./MarketplacePromotions";
import MarketplaceSearch from "./MarketplaceSearch";
import ReferenceShoppingHome from "./ReferenceShoppingHome";
import { ShoppingCartPage } from "./ShoppingCheckout";
import OrderManagement from "./OrderManagement";
import ProductDetails from "./ProductDetails";
import { sampleProductDetails } from "./productDetailData";
import { cartLines, detailsRoute, itemKey, itemIds, productOffer, validQuantity } from "./productDetailUtils";
import { ProductListing, StoreProductListing } from "./ProductListing";
import { collectionNames, discountPercent, productRoute, readProductParams } from "./productDiscovery";
import { StoreDirectory, StoreProfile } from "./StoreProfiles";
import { getDirectory, subscribeStores, toggleFollow } from "./storeDirectory";
import { recordStoreActivity } from "./merchantInsights";
import useSuperstoreSocial from "./useSuperstoreSocial";
import useShoppingState from "./useShoppingState";
import { FollowingFeed, StoreAnnouncementEditor } from "./SocialShopping";
import SellerDashboard from "./SellerDashboard";
import MerchantRegistrationLocal from "./MerchantRegistrationLocal";
import MarketplaceAdmin from "./MarketplaceAdmin";
import Indibot from "./Indibot";
import marketplaceRequest from "../../config/marketplaceApi";
import "./Shopping.css";
import "./Marketplace.css";
import { ResalePhoto, ResaleModeration } from "./ResaleFoundation";
import { resaleFields } from "./resaleUtils";



const money = new Intl.NumberFormat("en-IN", {
  style: "currency", currency: "INR", maximumFractionDigits: 0,
});

const storageKey = "indipay-marketplace-demo-v1";
const recentKey = "indipay-marketplace-recent-v1";
const searchesKey = "indipay-marketplace-searches-v1";
const recentLimit = 8;
const initialShop = { cart: {}, saved: [], excluded: {}, details: {} };




function readShop(viewer) {
  try {
    const savedShop = JSON.parse(
      localStorage.getItem(storageKey + ":" + viewer) ??
      (
        viewer === "guest"
          ? localStorage.getItem(storageKey)
          : null
      )
    );

    const record = value => value && typeof value === "object" && !Array.isArray(value) ? value : {};
    return {
      cart: record(savedShop?.cart),
      saved: Array.isArray(savedShop?.saved) ? savedShop.saved.filter(id => typeof id === "string") : [],
      excluded: record(savedShop?.excluded),
      details: record(savedShop?.details),
    };
  } catch {
    return initialShop;
  }
}

function readHistory(key) {
  try {
    const items = JSON.parse(localStorage.getItem(key));
    return Array.isArray(items) ? [...new Set(items.filter((item) => typeof item === "string" && item.trim()))].slice(0, recentLimit) : [];
  } catch {
    return [];
  }
}

function ProductCard({ product, saved, canAdd, ownProduct, onSave, onAdd, onManage, onDetails, onStore, sold }) {
  const savings = product.original - product.price;
  return (
    <article className="mp-card">
      <div className="mp-photo">
        <span aria-hidden="true">{product.icon}</span>
        <button className="mp-photo-open" type="button" aria-label={`View ${product.name}`} onClick={onDetails} />
        {product.image && <img key={product.image} src={product.image} alt={product.name} loading="lazy" decoding="async" onError={(event) => { event.currentTarget.hidden = true; }} />}
        {savings > 0 && <span className="mp-discount">{discountPercent(product)}% off</span>}
        <button type="button" aria-pressed={saved} aria-label={`Wishlist for ${product.name}`} onClick={onSave}>
          <Heart size={17} fill={saved ? "currentColor" : "none"} />
        </button>
      </div>
      <div className="mp-card-body">
        <h3><button type="button" className="mp-product-link" onClick={onDetails}>{product.name}</button></h3>
        {ownProduct && <span className="mp-your-product">Your product</span>}
        <p>{onStore ? <button type="button" className="mp-card-store" onClick={onStore}>{product.seller}</button> : product.seller}{product.demo && " · Demo"}</p>
        <span className="mp-rating"><Star size={14} aria-hidden="true" /> {Number.isFinite(product.rating) ? `${product.rating.toFixed(1)} / 5` : "Not rated yet"}</span>
        <div className="mp-price">
          <strong>{money.format(product.price)}</strong>
          {savings > 0 && <del>{money.format(product.original)}</del>}
        </div>
        {sold !== undefined
          ? <div className="mp-deal-progress">
            <progress max={100} value={sold} aria-label={`Sample stock sold for ${product.name}`} />
            <span>{sold}% sold</span>
          </div>
          : savings > 0 && <span className="mp-savings">Save {money.format(savings)}</span>}
        {ownProduct
          ? <><p className="mp-own-product-message">You cannot buy your own product.</p><button type="button" className="mp-add mp-manage-product" onClick={onManage}>Manage product</button></>
          : <button type="button" className="mp-add" disabled={!canAdd} onClick={onAdd}>
            {product.sample ? "Catalog preview" : product.variantOptions?.length
              ? canAdd ? "Choose options" : "Out of stock"
              : product.stock === 0 ? "Out of stock" : canAdd ? "Add to cart" : "Stock limit reached"}
          </button>}
      </div>
    </article>
  );
}

const resaleIllustrations = {
  "sample-resale-01": Smartphone, "sample-resale-02": Laptop,
  "sample-resale-03": Camera, "sample-resale-04": Bike,
  "sample-resale-05": Lamp, "sample-resale-06": Headphones,
  "sample-resale-07": Tv, "sample-resale-08": Watch,
  "sample-resale-09": Sofa, "sample-resale-10": Backpack,
  "sample-resale-11": Music, "sample-resale-12": Gamepad2,
};

function ResaleProductCard({ product, onDetails, saved, onSave }) {
  const Illustration = resaleIllustrations[product.id] ?? Package;
  return (
    <article className="mp-card mp-resale-card">
      <div className="mp-photo">
        <button className="mp-photo-open" type="button" aria-label={`View ${product.name}`} onClick={onDetails} />
        <span className="mp-resale-illustration" aria-hidden="true"><Illustration size={64} strokeWidth={1.25} /></span>
        <ResalePhoto listing={product} alt={product.name} fallback={false} />
        <span className="mp-resale-condition">{product.condition || "Condition not provided"}</span>
        <button type="button" aria-label={`Save ${product.name}`} aria-pressed={saved} onClick={onSave}>
          <Heart size={20} fill={saved ? "currentColor" : "none"} />
        </button>
      </div>
      <div className="mp-card-body">
        <div className="mp-price"><strong>{money.format(product.price)}</strong></div>
        <h3><button type="button" className="mp-product-link" onClick={onDetails}>{product.name}</button></h3>
        <div className="mp-resale-location"><MapPin size={13} /><span>{product.location || "Location not provided"}</span></div>
        <p className="mp-resale-seller">{product.sample ? "Sample listing" : product.seller || "Individual seller"}</p>
      </div>
    </article>
  );
}

function ResaleSellerForm({ initial, onSave, onCancel }) {
  const [form, setForm] = useState(
    initial ?? {
      name: "",
      category: "",
      brand: "",
      condition: "",
      price: "",
      location: "",
      description: "",
      negotiable: false,
      images: [],
    }
  );

  const [formError, setFormError] = useState("");
  const [reading, setReading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [draftId] = useState(() => crypto.randomUUID());

  function update(field, value) {
    if (saving) return;
    setForm((previous) => ({
      ...previous,
      [field]: value,
    }));
  }

  async function uploadImages(event) {
    const files = Array.from(event.target.files || []);
    event.target.value = "";
    setFormError("");

    if (reading || saving) return;
    if (form.images.length + files.length > 5) {
      setFormError("You can upload a maximum of 5 images.");
      return;
    }

    const allowedTypes = [
      "image/jpeg",
      "image/png",
    ];

    if (
      files.some(
        (file) =>
          !allowedTypes.includes(file.type) ||
          file.size > 3 * 1024 * 1024
      )
    ) {
      setFormError(
        "Use JPG or PNG images under 3 MB each."
      );
      return;
    }

    setReading(true);

    try {
      const images = await Promise.all(
        files.map(
          (file) =>
            new Promise((resolve, reject) => {
              const reader = new FileReader();

              reader.onload = () => resolve(reader.result);
              reader.onerror = reject;

              reader.readAsDataURL(file);
            })
        )
      );

      const combined = [...form.images, ...images];
      const bytes = combined.reduce((sum, image) => { const encoded = image.split(",")[1] || ""; return sum + Math.floor(encoded.length * 3 / 4) - (encoded.endsWith("==") ? 2 : encoded.endsWith("=") ? 1 : 0); }, 0);
      if (bytes > 6 * 1024 * 1024) { setFormError("Combined photos must be 6 MB or smaller."); return; }
      setForm((previous) => ({ ...previous, images: combined }));

    } catch {
      setFormError("Could not read the selected images.");
    } finally {
      setReading(false);
    }
  }

  function removeImage(index) {
    setForm((previous) => ({
      ...previous,
      images: previous.images.filter(
        (_, imageIndex) => imageIndex !== index
      ),
    }));
  }

  async function submit(event) {
    event.preventDefault();
    setFormError("");

    if (reading || saving) return;

    const price = Number(form.price);

    if (
      !form.name.trim() ||
      !form.category ||
      !form.condition ||
      !form.location.trim() ||
      !form.description.trim()
    ) {
      setFormError("Please complete all required fields.");
      return;
    }

    if (
      !Number.isSafeInteger(price) ||
      price < 1 ||
      price > 10000000
    ) {
      setFormError("Enter a valid asking price in whole rupees.");
      return;
    }

    if (!form.images.length) {
      setFormError("Please add at least one product photo.");
      return;
    }

    setSaving(true);
    try {
      await onSave({ ...form, price }, draftId);
    } catch (failure) {
      setFormError(failure.message || "Could not save listing.");
    } finally { setSaving(false); }
  }

  return (
    <section className="mp-resale-seller-page">

      <div className="mp-resale-form-heading">
        <h1>
          {initial ? "Edit Your Listing" : "Sell an Item"}
        </h1>

        <p>
          Give your unused products a second life.
        </p>
      </div>

      <form
        className="mp-resale-form"
        onSubmit={submit}
      >

        {/* Product photographs */}

        <section className="mp-resale-form-section">

          <h2>Product Photos</h2>

          <p>
            Upload up to 5 clear photographs of your item.
            The first photograph will be your cover image.
          </p>

          <div className="mp-resale-upload-grid">

            {form.images.map((image, index) => (
              <div
                key={index}
                className="mp-resale-upload-preview"
              >

                <img
                  src={image}
                  alt={`Product preview ${index + 1}`}
                />

                <button
                  type="button"
                  aria-label={`Remove photo ${index + 1}`}
                  onClick={() => removeImage(index)}
                  disabled={reading || saving}
                >
                  <X size={16} />
                </button>

                {index === 0 && (
                  <span>Cover</span>
                )}

              </div>
            ))}

            {form.images.length < 5 && (

              <label className="mp-resale-upload-box">

                <Package size={28} />

                <strong>
                  {reading ? "Loading..." : "Add Photos"}
                </strong>

                <small>JPG, PNG · 6 MB total</small>

                <input
                  type="file"
                  accept="image/jpeg,image/png"
                  multiple
                  disabled={reading || saving}
                  onChange={uploadImages}
                />

              </label>

            )}

          </div>

        </section>

        {/* Product information */}

        <section className="mp-resale-form-section">

          <h2>Product Information</h2>

          <label>
            Product Name *

            <input
              required
              maxLength={100}
              placeholder="e.g. iPhone 13 - 128GB"
              value={form.name}
              onChange={(event) =>
                update("name", event.target.value)
              }
            />

          </label>

          <div className="mp-resale-form-grid">

            <label>
              Category *

              <select
                required
                value={form.category}
                onChange={(event) =>
                  update("category", event.target.value)
                }
              >
                <option value="">Select category</option>
                <option>Electronics</option>
                <option>Fashion</option>
                <option>Home &amp; Living</option>
                <option>Accessories</option>
                <option>Sports</option>
                <option>Musical Instruments</option>
                <option>Books</option>
                <option>Other</option>
              </select>

            </label>

            <label>
              Brand

              <input
                maxLength={60}
                placeholder="e.g. Apple"
                value={form.brand}
                onChange={(event) =>
                  update("brand", event.target.value)
                }
              />

            </label>

          </div>

          <label>
            Product Condition *

            <select
              required
              value={form.condition}
              onChange={(event) =>
                update("condition", event.target.value)
              }
            >
              <option value="">Select condition</option>
              <option>Like New</option>
              <option>Excellent</option>
              <option>Good</option>
              <option>Fair</option>
              <option>Needs Repair</option>
            </select>

          </label>

          <label>
            Description *

            <textarea
              required
              rows={5}
              maxLength={1500}
              placeholder="Describe your product, its age, condition, included accessories and any defects."
              value={form.description}
              onChange={(event) =>
                update("description", event.target.value)
              }
            />

            <small>
              {form.description.length}/1500
            </small>

          </label>

        </section>

        {/* Pricing */}

        <section className="mp-resale-form-section">

          <h2>Pricing</h2>

          <label>
            Asking Price (₹) *

            <input
              type="number"
              required
              min="1"
              max="10000000"
              step="1"
              placeholder="Enter selling price"
              value={form.price}
              onChange={(event) =>
                update("price", event.target.value)
              }
            />

          </label>

          <label className="mp-resale-checkbox">

            <input
              type="checkbox"
              checked={form.negotiable}
              onChange={(event) =>
                update("negotiable", event.target.checked)
              }
            />

            <span>Price is negotiable</span>

          </label>

        </section>

        {/* Location */}

        <section className="mp-resale-form-section">

          <h2>Location</h2>

          <label>
            City / District *

            <input
              required
              maxLength={100}
              placeholder="e.g. Kozhikode, Kerala"
              value={form.location}
              onChange={(event) =>
                update("location", event.target.value)
              }
            />

          </label>

          <small>
            Do not include your private home address.
          </small>

        </section>

        {formError && (
          <p
            className="mp-resale-form-error"
            role="alert"
          >
            {formError}
          </p>
        )}

        <div className="mp-resale-form-actions">

          <button
            type="button"
            onClick={onCancel}
            disabled={saving}
          >
            Cancel
          </button>

          <button
            type="submit"
            disabled={reading || saving}
          >
            {saving ? "Saving…" : initial ? "Save Changes" : "Save Draft"}
          </button>

        </div>

        <p className="mp-resale-form-note">
          Local testing only. Submit your saved draft for moderation. Editing a published listing returns it to draft. Checkout is unavailable.
        </p>

      </form>

    </section>
  );
}

function ResaleSellerDashboard({
  listings,
  onCreate,
  onEdit,
  onRemove,
  onPreview, onAction, busy, error, loading, onRetry,
}) {
  return (
    <section className="mp-resale-seller-page">

      <div className="mp-resale-dashboard-heading">

        <div>
          <h1>My Listings</h1>
          <p>Manage your pre-owned products.</p>
        </div>

        <button
          type="button"
          className="mp-resale-primary"
          onClick={onCreate}
        >
          + Sell an Item
        </button>

      </div>

      <div className="mp-resale-stats">

        <div>
          <span>Total Listings</span>
          <strong>{listings.length}</strong>
        </div>

        <div>
          <span>Drafts</span>
          <strong>{listings.filter(item => item.status === "DRAFT").length}</strong>
        </div>

        <div>
          <span>Published</span>
          <strong>{listings.filter(item => item.status === "PUBLISHED").length}</strong>
        </div>

      </div>

      {error && <p role="alert">{error} <button type="button" onClick={onRetry}>Retry</button></p>}
      {loading && <p role="status">Loading your listings…</p>}
      {!loading && !error && !listings.length ? (

        <div className="mp-resale-empty">

          <Package size={55} strokeWidth={1.3} />

          <h2>No listings yet</h2>

          <p>
            Start selling by creating your first listing.
          </p>

          <button
            type="button"
            className="mp-resale-primary"
            onClick={onCreate}
          >
            Create Your First Listing
          </button>

        </div>

      ) : (

        <div className="mp-resale-dashboard-list">

          {listings.map((listing) => (

            <article
              key={listing.id}
              className="mp-resale-dashboard-card"
            >

              <ResalePhoto listing={listing} scope="mine" alt={listing.name} />

              <div className="mp-resale-dashboard-info">

                <span className="mp-resale-draft">
                  {listing.status.replaceAll("_", " ")}
                </span>
                {listing.status === "REJECTED" && listing.lastDecision?.reason && <p>Review: {listing.lastDecision.reason}</p>}

                <h3>{listing.name}</h3>

                <strong>
                  {money.format(listing.price)}
                </strong>

                <p>
                  {listing.condition} · {listing.location}
                </p>

                {listing.negotiable && (
                  <small>Price negotiable</small>
                )}

                <div className="mp-resale-dashboard-actions">

                  <button
                    type="button"
                    onClick={() => onPreview(listing)}
                  >
                    Preview
                  </button>

                  <button
                    type="button"
                    disabled={busy || !["DRAFT", "REJECTED", "PUBLISHED"].includes(listing.status)}
                    onClick={() => onEdit(listing)}
                  >
                    Edit
                  </button>

                  {["DRAFT", "REJECTED"].includes(listing.status) && <button type="button" disabled={busy} onClick={() => onAction(listing, "submit")}>Submit for approval</button>}
                  {listing.status === "PUBLISHED" && <button type="button" disabled={busy} onClick={() => onAction(listing, "sold")}>Mark sold</button>}
                  <button type="button" disabled={busy} onClick={() => onRemove(listing)}>Archive</button>

                </div>

              </div>

            </article>

          ))}

        </div>

      )}

      <p className="mp-resale-form-note">
Listings are saved in the local database. Only approved listings appear in the catalogue; purchasing remains unavailable.
      </p>

    </section>
  );
}
function marketplaceTab(fallback) {
  const fragment = window.location.hash.slice(1);

  if (
    ["wallet", "checkout", "seller", "admin", "my-store"]
      .some(
        (tab) =>
          fragment === tab ||
          fragment.startsWith(tab + "?")
      )
  ) {
    return "shop";
  }

  if (
    ["products", "details", "orders"].some(
      (tab) =>
        fragment === tab ||
        fragment.startsWith(tab + "?")
    )
  ) {
    return fragment;
  }

  if (
    /^store\/[a-zA-Z0-9_-]+$/.test(fragment) ||
    [
      "shop",
      "stores",
      "following",
      "cart",
      "wishlist",
      "categories",
      "settings",
      "flash-deals",
      "resale",
      ...(import.meta.env.DEV ? ["merchant-registration"] : []),
    ].includes(fragment)
  ) {
    return fragment;
  }

  return fallback === "my-store" ? "shop" : fallback;
}

// Reset all private view state on a login, logout or account/role change.
export default function Marketplace(props) {
  return <MarketplaceContent key={JSON.stringify([props.customer?.id ?? null, props.customer?.role ?? null])} {...props} />;
}

function MarketplaceContent({
  initialTab = "shop",
  customer,
  identity,
  walletState,
  darkMode,
  onThemeChange,
  onBack,
  onLogin,
  onOpenMerchantPlans,
}) {
  const profileMenu = useRef(null);

  useEffect(() => {
    function closeOutside(event) {
      const menu = profileMenu.current;
      if (menu?.open && !menu.contains(event.target)) menu.open = false;
    }

    document.addEventListener("pointerdown", closeOutside);
    return () => document.removeEventListener("pointerdown", closeOutside);
  }, []);
  const [recentIds, setRecentIds] = useState(() => readHistory(recentKey));
  const [searchHistory, setSearchHistory] = useState(() => readHistory(searchesKey));
  const [notice, setNotice] = useState("");
  const [resaleFilters, setResaleFilters] = useState({});
  const [selectedResale, setSelectedResale] = useState(null);
const [resaleWishlistOnly, setResaleWishlistOnly] = useState(false);

const [resaleView, setResaleView] = useState("browse");

const [resaleOwnerData, setResaleOwnerData] = useState(null);
const [resaleOwnerError, setResaleOwnerError] = useState(null);
const [resaleBusy, setResaleBusy] = useState(false);
const [resaleRevision, setResaleRevision] = useState(0);
const [resalePage, setResalePage] = useState(1);
const [resaleCatalogue, setResaleCatalogue] = useState(null);
const [resaleCatalogueError, setResaleCatalogueError] = useState(null);
const [resalePhotoIndex, setResalePhotoIndex] = useState(0);
const [editingResale, setEditingResale] = useState(null);
const resaleOwnerId = customer?.role === "CUSTOMER" ? customer.id : null;
const resaleOwnListings = resaleOwnerData?.owner === resaleOwnerId && resaleOwnerData?.revision === resaleRevision ? resaleOwnerData.listings : [];
const resaleOwnerMessage = resaleOwnerError?.owner === resaleOwnerId && resaleOwnerError?.revision === resaleRevision ? resaleOwnerError.message : "";
const resaleOwnerLoading = Boolean(resaleOwnerId && !resaleOwnerMessage && (resaleOwnerData?.owner !== resaleOwnerId || resaleOwnerData?.revision !== resaleRevision));
function reloadResale() { setResalePage(1); setResaleRevision(v => v + 1); if (resaleOwnerId) void shopping.refresh(); }
function selectResale(product) { setResalePhotoIndex(0); setSelectedResale(product); }
function openResaleSeller() {
  if (!resaleOwnerId) { onLogin(); return; }
  setEditingResale(null); setSelectedResale(null); setResaleView("listings"); reloadResale(); window.scrollTo(0, 0);
}
function createResaleListing() {
  if (!resaleOwnerId) { onLogin(); return; }
  setEditingResale(null); setSelectedResale(null); setResaleView("sell"); window.scrollTo(0, 0);
}
async function editResaleListing(listing) {
  if (!resaleOwnerId || resaleBusy) return;
  setResaleBusy(true);
  try {
    const result = await marketplaceRequest(`/resale/mine/${listing.id}`);
    setEditingResale({ ...result.listing, ownerKey: resaleOwnerId }); setSelectedResale(null); setResaleView("sell"); window.scrollTo(0, 0);
  } catch (failure) { setResaleOwnerError({ owner: resaleOwnerId, revision: resaleRevision, message: failure.message }); }
  finally { setResaleBusy(false); }
}
async function saveResaleListing(values, draftId) {
  if (!resaleOwnerId) throw new Error("Sign in to save a listing.");
  const editing = editingResale?.ownerKey === resaleOwnerId ? editingResale : null;
  await marketplaceRequest(editing ? `/resale/mine/${editing.id}` : "/resale/mine", editing ? "PUT" : "POST", { ...resaleFields(values), ...(editing ? { version: editing.version } : { id: draftId }) });
  setEditingResale(null); setResaleView("listings"); reloadResale(); window.scrollTo(0, 0);
}
async function changeResaleListing(listing, action) {
  if (!resaleOwnerId || resaleBusy) return;
  if (["archive", "sold"].includes(action) && !window.confirm(action === "archive" ? "Archive this listing?" : "Mark this item sold? This does not record a payment.")) return;
  setResaleBusy(true);
  try { await marketplaceRequest(`/resale/mine/${listing.id}/${action}`, "POST", { version: listing.version }); setSelectedResale(null); reloadResale(); }
  catch (failure) { setResaleOwnerError({ owner: resaleOwnerId, revision: resaleRevision, message: failure.message }); }
  finally { setResaleBusy(false); }
}
function removeResaleListing(listing) { return changeResaleListing(listing, "archive"); }

function canPersistResale() {
  if (!customer) { onLogin?.(); return false; }
  if (!resaleOwnerId || !import.meta.env.DEV) { setNotice("Resale shopping lists require a local customer account."); return false; }
  return true;
}
function toggleResaleSaved(id) {
  if (!canPersistResale()) return false;
  return shopping.change("/resale/wishlist", { listingId: id, value: !resaleSaved.includes(id) });
}
function toggleResaleCart(id) {
  if (!canPersistResale()) return false;
  return shopping.change("/resale/cart", { listingId: id, value: !resaleCartIds.includes(id) });
}
  
  const [indibotOpen, setIndibotOpen] = useState(false);
  const [activeRoute, setActiveRoute] = useState(() => marketplaceTab(initialTab));
  const activeTab = activeRoute.split("?", 1)[0];
  const isResale = activeTab === "resale";
  useEffect(() => {
    if (!isResale || !import.meta.env.DEV) return;
    let active = true;
    marketplaceRequest(`/resale/catalog?page=${resalePage}`).then(result => {
      if (active) { setResaleCatalogueError(null); setResaleCatalogue(previous => ({ revision: resaleRevision, page: resalePage, hasMore: result.hasMore, listings: resalePage > 1 && previous?.revision === resaleRevision ? [...new Map([...previous.listings, ...result.listings].map(item => [item.id, item])).values()] : result.listings })); }
    }).catch(failure => { if (active) setResaleCatalogueError({ revision: resaleRevision, page: resalePage, message: failure.message }); });
    return () => { active = false; };
  }, [isResale, resalePage, resaleRevision]);
  useEffect(() => {
    if (!isResale || !import.meta.env.DEV || !resaleOwnerId || resaleView !== "listings") return;
    let active = true;
    marketplaceRequest("/resale/mine").then(result => { if (active) { setResaleOwnerError(null); setResaleOwnerData({ owner: resaleOwnerId, revision: resaleRevision, listings: result.listings }); } })
      .catch(failure => { if (active) setResaleOwnerError({ owner: resaleOwnerId, revision: resaleRevision, message: failure.message }); });
    return () => { active = false; };
  }, [isResale, resaleOwnerId, resaleView, resaleRevision]);
  const routeParams = new URLSearchParams(activeRoute.split("?")[1]);
  const requestedId = routeParams.get("id");
  const requestedVariant = routeParams.get("variant");
  const requestedQuantity = Number(routeParams.get("quantity") ?? 1);
  
  useEffect(() => {
    const restore = () => {
      setActiveRoute(marketplaceTab(initialTab));
      setNotice("");
    };
    window.addEventListener("popstate", restore);
    window.addEventListener("hashchange", restore);
    return () => { window.removeEventListener("popstate", restore); window.removeEventListener("hashchange", restore); };
  }, [initialTab]);
  const directory = useSyncExternalStore(subscribeStores, getDirectory);
  const viewer = customer ? "customer-" + customer.id : "guest";
  const [localShop, setShop] = useState(() => readShop(viewer));
  const serverMode = Boolean(customer && import.meta.env.DEV);
  const shopping = useShoppingState(serverMode && customer.role === "CUSTOMER" ? customer.id : null);
  const social = useSuperstoreSocial(customer?.id);
  const sampleIds = new Set([...directory.products.map(item => item.id), ...budgetPreviews.map(item => item.id)]);
  const serverSaved = new Set(shopping.data?.superstore.savedProductIds ?? (!serverMode ? social.data?.products.filter(item => item.saved).map(item => item.productKey) : []) ?? []);
  const browserCart = Object.fromEntries(Object.entries(localShop.cart ?? {}).filter(([key]) => !serverMode || sampleIds.has(itemIds(key)[0])));
  const persistedCart = Object.fromEntries((shopping.data?.superstore.cart ?? []).map(item => [itemKey(item.productId, item.variantId), item.quantity]));
  const shop = { ...localShop, cart: { ...browserCart, ...persistedCart }, details: Object.fromEntries(Object.entries(localShop.details ?? {}).filter(([key]) => !serverMode || sampleIds.has(itemIds(key)[0]))) };
  const localSaved = (Array.isArray(localShop.saved) ? localShop.saved : []).filter(id => !serverMode || sampleIds.has(id));
  const saved = new Set([...localSaved, ...serverSaved]);
  const resaleState = shopping.data?.resale.items ?? [];
  const resaleSaved = resaleState.filter(item => item.saved).map(item => item.listingId);
  const resaleCartIds = resaleState.filter(item => item.inCart).map(item => item.listingId);
  const liked = new Set(social.data?.products.filter((item) => item.liked).map((item) => item.productKey));
  const follows = new Set([...(directory.follows[viewer] ?? []).filter((id) => !id.startsWith("live-") || !customer),
    ...(social.data?.following ?? []).map((id) => "live-" + id)]);
  const [followerCounts, setFollowerCounts] = useState({});
  const [remote, setRemote] = useState(null);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState("");
  const [returnTab, setReturnTab] = useState("shop");
  const liveProducts = (remote?.catalog ?? []).map((product) => ({
    ...product, storeId: "live-" + product.sellerId, seller: product.store.name, verified: Boolean(remote?.localMerchantCatalogue), section: "Featured", icon: "📦",
    variantOptions: product.variants ?? [],
    stock: product.hasVariants ? Math.max(0, ...(product.variants ?? []).map((variant) => variant.stock)) : product.stock,
  }));
  const liveStores = new Map((remote?.stores ?? []).map(({ userId, profile, ...store }) => {
    const id = "live-" + userId;
    return [id, { ...profile, ...store, id, category: profile?.category || "Other" }];
  }));
  for (const product of liveProducts) {
    if (!liveStores.has(product.storeId)) liveStores.set(product.storeId, {
      id: product.storeId, name: product.seller, username: product.storeId, category: product.category, cover: product.image,
    });
  }
  const stores = [...directory.stores, ...liveStores.values()];
  const storesById = new Map(stores.map((store) => [store.id, store]));
  const products = [...liveProducts, ...directory.products.filter((product) => !product.deletedAt && product.active !== false).map((product) => {
    const sample = sampleProductDetails.get(product.id);
    const options = product.variantOptions ?? sample?.variantOptions ?? [];
    const availableStock = options.length ? Math.max(...options.map((option) => option.stock ?? product.stock)) : product.stock;
    return {
      ...sampleDiscovery.get(product.id), ...sample, ...product,
      images: product.images?.length === 1 && product.images[0] === sample?.images?.[0] ? sample.images : product.images,
      demo: true, sellerId: product.storeId, seller: storesById.get(product.storeId)?.name,
      verified: storesById.get(product.storeId)?.status === "approved",
      inventoryStock: product.stock, stock: product.available === false ? 0 : availableStock,
    };
  })];
  const sampleStore = storesById.get("sample-hill-roast");
  const catalogProducts = [...products, ...budgetPreviews.map((product) => ({
    ...product, storeId: sampleStore?.id, seller: sampleStore?.name ?? product.seller,
    brand: "Hill Roast", keywords: ["coffee", "beans"], verified: sampleStore?.status === "approved",
  }))];
  const resaleProducts = resaleCatalogue?.revision === resaleRevision ? resaleCatalogue.listings : [];
  const resaleBrowseError = resaleCatalogueError?.revision === resaleRevision && resaleCatalogueError?.page === resalePage ? resaleCatalogueError.message : "";
  const resaleBrowseLoading = !resaleBrowseError && (resaleCatalogue?.revision !== resaleRevision || resaleCatalogue?.page !== resalePage);

  const savedResaleListings = shopping.data?.resale.listings ?? [];
  const savedResaleIds = new Set(savedResaleListings.map(item => item.id));
  const resaleCartProducts = savedResaleListings.filter(product => resaleCartIds.includes(product.id));
  const resaleWishlistProducts = savedResaleListings.filter(product => resaleSaved.includes(product.id));
  const unavailableResaleCart = resaleCartIds.filter(id => !savedResaleIds.has(id));
  const unavailableResaleSaved = resaleSaved.filter(id => !savedResaleIds.has(id));

  const selected = activeTab === "details" ? catalogProducts.find((product) => product.id === requestedId) : null;
  const viewedId = selected?.id;
  const selectedStore = storesById.get(selected?.storeId);
  const selectedStoreProducts = selectedStore ? catalogProducts.filter((product) => product.storeId === selectedStore.id) : [];
  
  const showMerchantDashboard = activeTab === "seller" || (activeTab === "my-store" && identity.canManageLive);
  const currentStore = stores.find((store) => "store/" + store.id === activeTab);
  const storeProducts = currentStore ? catalogProducts.filter((product) => product.storeId === currentStore.id) : [];
  const activityStoreId = currentStore?.id ?? selectedStore?.id;
  const lastActivity = useRef("");
  useEffect(() => {
    const key = activityStoreId ? activityStoreId + ":" + (viewedId ?? "") : "";
    if (key && key !== lastActivity.current) recordStoreActivity(activityStoreId, viewedId);
    lastActivity.current = key;
  }, [activityStoreId, viewedId]);
  const {
  account,
  refresh: refreshAccount,
  error: accountError,
  loading: accountLoading,
} = walletState;
  const orders = account?.orders ?? [];
  const followerCount = (store) => !store ? 0 : store.id.startsWith("live-")
    ? followerCounts[store.id] ?? store.followers ?? 0
    : (store.followers ?? 0) + Object.values(directory.follows).filter((ids) => ids.includes(store.id)).length;
  const visibleOrders = requestedId ? orders.filter((order) => order.id === requestedId || order.checkoutDetails?.checkoutId === requestedId) : orders;


  async function refreshCatalog() {
    setRefreshing(true);
    try {
      setRemote(await loadRemote());
      setError("");
    } catch (failure) {
      setRemote({ catalog: [], stores: [] });
      setError(failure.message);
    } finally {
      setRefreshing(false);
    }
  }

  async function loadRemote() {
    const [catalog] = await Promise.all([marketplaceRequest("/catalog"), refreshAccount()]);
    return { catalog: catalog.products, stores: catalog.stores, localMerchantCatalogue: catalog.localMerchantCatalogue };
  }

  useEffect(() => {
    let cancelled = false;
    marketplaceRequest("/catalog")
      .then((catalog) => {
        if (cancelled) return;
        setRemote({ catalog: catalog.products, stores: catalog.stores, localMerchantCatalogue: catalog.localMerchantCatalogue });
        setError("");
      })
      .catch((failure) => {
        if (cancelled) return;
        setRemote({ catalog: [] });
        setError(failure.message);
      });
    return () => { cancelled = true; };
  }, [activeRoute]);

  async function sellerAction(path, method, body) {
    await marketplaceRequest(path, method, body);
    setRemote(await loadRemote());
  }

  async function orderAction() {
  throw new Error(
    "Order modifications are temporarily unavailable."
  );
}
  const lines = cartLines(shop.cart, products, shop.details);
  const selectedLines = lines.filter((line) => !shop.excluded[line.key]);
  const cartCount = lines.reduce((sum, line) => sum + line.quantity, 0);

  useEffect(() => {
    try {
      localStorage.setItem(storageKey + ":" + viewer, JSON.stringify(localShop));
      
    } catch {
      // Shopping remains usable when browser storage is unavailable.
    }
  }, [localShop, viewer]);

  useEffect(() => {
    try {
      localStorage.setItem(recentKey, JSON.stringify(recentIds));
    } catch {
      // Recently viewed items are still available during this visit.
    }
  }, [recentIds]);

  useEffect(() => {
    if (!viewedId) return;
    const frame = requestAnimationFrame(() => {
      setRecentIds((previous) => previous[0] === viewedId ? previous
        : [viewedId, ...previous.filter((id) => id !== viewedId)].slice(0, recentLimit));
      document.querySelector("[data-product-heading]")?.focus({ preventScroll: true });
    });
    return () => cancelAnimationFrame(frame);
  }, [viewedId]);

  useEffect(() => {
    try {
      localStorage.setItem(searchesKey, JSON.stringify(searchHistory));
    } catch {
      // Search history is still available during this visit.
    }
  }, [searchHistory]);

  async function changeQuantity(offer, delta, announce = false) {
    if (delta > 0 && !validQuantity(delta, offer, shop.cart[offer.key] ?? 0)) return;
    if (remote?.localMerchantCatalogue && !sampleIds.has(offer.id) && !customer) { onLogin(); return; }
    if (serverMode && !sampleIds.has(offer.id)) {
      if (customer.role !== "CUSTOMER") { setNotice("A customer account is required to save real products."); return; }
      const expectedQuantity = shop.cart[offer.key] ?? 0;
      const quantity = expectedQuantity + delta;
      if (quantity < 1 || quantity > 100) return;
      const changed = await shopping.change("/superstore/cart", { productId: offer.id, variantId: offer.variantId ?? null, quantity, expectedQuantity });
      if (changed && announce) setNotice("Added to cart");
      return;
    }
    setShop((previous) => {
      const cart = { ...previous.cart };
      const details = { ...previous.details };
      const quantity = (cart[offer.key] ?? 0) + delta;
      if (delta > 0 && !validQuantity(quantity, offer)) return previous;
      if (quantity <= 0) return previous;
      cart[offer.key] = quantity;
      details[offer.key] ??= { storeId: offer.storeId, sellerId: offer.sellerId, seller: offer.seller, name: offer.name, price: offer.price };
      return { ...previous, cart, details };
    });
    if (announce) setNotice("Added to cart");
  }

  function selectLines(items, selected) {
    setShop((previous) => {
      const excluded = { ...previous.excluded };
      for (const { key } of items) {
        if (selected) delete excluded[key];
        else excluded[key] = true;
      }
      return { ...previous, excluded };
    });
  }

  async function removeLine(line, save) {
    if (serverMode && !sampleIds.has(line.id)) {
      if (customer.role !== "CUSTOMER") return;
      const body = { productId: line.id, variantId: line.variantId ?? null, expectedQuantity: line.quantity };
      return shopping.change(save ? "/superstore/cart/move-to-wishlist" : "/superstore/cart", save ? body : { ...body, quantity: 0 });
    }
    if (save && !saved.has(line.id) && !await toggleSaved(line.id)) return;
    setShop((previous) => {
      const cart = { ...previous.cart };
      const excluded = { ...previous.excluded };
      const details = { ...previous.details };
      delete cart[line.key];
      delete excluded[line.key];
      delete details[line.key];
      return { ...previous, cart, excluded, details };
    });
  }



  async function toggleSaved(id) {
    const value = !saved.has(id);
    if (remote?.localMerchantCatalogue && !sampleIds.has(id) && !customer) { onLogin(); return false; }
    if (!serverMode && customer && serverSaved.has(id)) { setNotice("Server wishlist updates are unavailable in preview mode."); return false; }
    if (serverMode && (!sampleIds.has(id) || serverSaved.has(id))) {
      if (customer.role !== "CUSTOMER") { setNotice("A customer account is required to save real products."); return false; }
      const changed = await shopping.change("/superstore/wishlist", { productId: id, value });
      if (!changed) return false;
      if (!sampleIds.has(id)) return true;
    }
    setShop(previous => ({ ...previous, saved: value ? [...new Set([...previous.saved, id])] : previous.saved.filter(item => item !== id) }));
    return true;
  }

  async function follow(store) {
    if (!store.id.startsWith("live-")) {
      try { toggleFollow(viewer, store.id); } catch (error) { setNotice(error.message); }
      return;
    }
    if (!customer) { onLogin(); return; }
    if (remote?.localMerchantCatalogue) { setNotice("Store following is not enabled yet."); return; }
    const following = !follows.has(store.id);
    const result = await social.change("/social/stores/" + encodeURIComponent(store.userId ?? store.id.slice(5)) + "/follow", "PUT", { following });
    if (result) setFollowerCounts((current) => ({ ...current, [store.id]: result.followers }));
  }

  function renderProduct(product, sold) {
    const ownProduct = Boolean(customer?.id && product.sellerId === customer.id);
    const offer = productOffer(product);
    const options = product.variantOptions ?? [];
    const canAdd = options.length
      ? options.some((variant) => productOffer(product, variant.id).stock > 0)
      : validQuantity(1, offer, shop.cart[offer.key] ?? 0);
    return (
      <ProductCard
        key={product.id}
        product={product}
        sold={sold}
        saved={saved.has(product.id)}
        ownProduct={ownProduct}
        canAdd={canAdd}
        onSave={() => toggleSaved(product.id)}
        onAdd={() => options.length ? openProduct(product) : changeQuantity(offer, 1, true)}
        onManage={() => openTab("merchant-registration")}
        onDetails={() => openProduct(product)}
        onStore={product.storeId ? () => openTab("store/" + product.storeId) : undefined}
      />
    );
  }
  const showCatalog =
  !isResale &&
  (activeTab === "shop" || activeTab === "categories");

  useEffect(() => {
    if (activeTab === "categories") {
      document.getElementById("marketplace-categories")?.focus();
    }
    if (activeTab === "products" || activeTab === "flash-deals") {
      document.querySelector("[data-listing-heading]")?.focus();
    }
  }, [activeTab]);

  function closeProfile(restoreFocus = false) {
    const menu = profileMenu.current;
    if (!menu?.open) return;
    menu.open = false;
    if (restoreFocus) menu.querySelector("summary")?.focus();
  }

  function openTab(tab) {
    if (
  ["wallet", "checkout", "seller", "admin", "my-store"]
    .includes(tab.split("?")[0])
) {
  setNotice("This feature is currently unavailable.");
  return;
}
    
    setNotice("");
    const hash = tab === "shop" ? "" : "#" + tab;
    if (window.location.hash !== hash) window.history.pushState(null, "", window.location.pathname + window.location.search + hash);
    setActiveRoute(tab);
    window.scrollTo(0, 0);
    if (tab === "categories" && activeTab === tab) {
      document.getElementById("marketplace-categories")?.focus();
    }
  }

  function openProduct(product) {
    setReturnTab(activeTab === "details" ? returnTab : activeRoute);
    openTab(detailsRoute(product.id));
  }


  const recent = recentIds.map((id) => catalogProducts.find((product) => product.id === id)).filter(Boolean);
  const recommendations = selected ? [
    { label: "More from This Store", items: selectedStoreProducts.filter((product) => product.id !== viewedId).slice(0, 4) },
    { label: "Similar Products", items: catalogProducts.filter((product) => product.id !== viewedId && product.category === selected.category).slice(0, 4) },
    { label: "Recently Viewed Products", items: recent.filter((product) => product.id !== viewedId).slice(0, 4) },
  ] : [];
  const collections = {
    trending: products.filter(({ section }) => section === "Trending"),
    new: products.filter(({ section }) => section === "Featured"),
    recommended: products.filter(({ section }) => section === "Recommended"),
    recent,
    flash: products.filter((product) => product.demo && flashDealProgress.has(product.id) && product.stock > 0 && product.original > product.price),
  };
  const flashDeals = collections.flash.map((product) => ({ product, sold: flashDealProgress.get(product.id) }));
  const listingPage = activeTab === "products" || activeTab === "flash-deals";
  const listingParams = activeTab === "flash-deals" ? { collection: "flash" } : readProductParams(activeRoute.slice("products?".length));
  const listingProducts = listingParams.collection ? collections[listingParams.collection] : catalogProducts;
  const listingStore = storesById.get(listingParams.scope);
  const openListing = (params) => openTab(productRoute(params));
  const openStore = (id) => openTab("store/" + id);
  const openShop = () => openTab("shop");

  function rememberSearch(value) {
    const term = value.trim();
    if (term) setSearchHistory((previous) => [term, ...previous.filter((item) => item.toLowerCase() !== term.toLowerCase())].slice(0, recentLimit));
  }

  const searchProps = {
    history: searchHistory,
    onClearHistory: () => setSearchHistory([]),
    onSearch: rememberSearch,
    onProduct: (product, term) => { rememberSearch(term); openProduct(product); },
    onStore: (id, term) => { rememberSearch(term); openStore(id); },
  };
  const listingProps = {
    stores, searchProps, money, onLogin,
   balance: null,
    signedIn: Boolean(customer),
    loading: !remote || refreshing,
    error,
    onRetry: refreshCatalog,
  };
  const merchantPlan = identity.planName;
const showMyStore = false;
const canBecomeMerchant = false;
  const profileLinks = [
    { label: "Indipay Home", Icon: Home, tab: "home" },
    { label: "My Cart", Icon: ShoppingCart, tab: "cart", count: cartCount },
    { label: "My Wishlist", Icon: Heart, tab: "wishlist", count: saved.size },
    { label: "Following Stores", Icon: Store, tab: "following" },
    { label: "My Orders", Icon: Package, tab: "orders" },
    
    
  ];

  const merchantWorkspace = activeTab === "merchant-registration" && import.meta.env.DEV && !isResale;
  return (
    <div className={`indipay-marketplace mp-premium mp-editorial-v2 mp-market-v3 mp-reference-v4${isResale ? " mp-resale-mode" : ""}${selected ? " mp-product-route" : ""}${merchantWorkspace ? " mp-merchant-workspace" : ""}`}>
      <header className={merchantWorkspace ? "mp-header mmd-account-bar" : "mp-header"}>
        <div className="mp-wrap mp-toolbar">
          <details className="mp-profile-menu" ref={profileMenu} onKeyDown={(event) => {
            if (event.key === "Escape" && event.currentTarget.open) {
              event.preventDefault();
              closeProfile(true);
            }
          }}>
            <summary className="mp-profile-trigger" aria-label={isResale ? "Resale profile" : "Superstore profile"}>
              <span className="mp-profile-avatar"><UserRound size={19} aria-hidden="true" /></span>
              <ChevronDown className="mp-profile-chevron" size={13} aria-hidden="true" />
            </summary>
            <div className="mp-profile-panel">
              <div className="mp-profile-identity">
                <span className="mp-profile-avatar"><UserRound size={19} aria-hidden="true" /></span>
                <div>
                  <strong>{customer?.name || (customer ? "Indipay customer" : "Guest")}</strong>
                  <small>{identity.label}</small>
                  {!customer && <button type="button" className="mp-profile-signin" onClick={() => { closeProfile(); onLogin(); }}>Sign in</button>}
                </div>
              </div>
              <hr />
              {(showMyStore || canBecomeMerchant) && <button type="button" className="mp-profile-link store-menu-link" onClick={() => {
                if (showMyStore) openTab("my-store");
                else { closeProfile(); onOpenMerchantPlans(); }
              }}>
                {account?.store?.profile?.logo ? <img src={account.store.profile.logo} alt="" /> : <Store size={19} />}
                <span><strong>{showMyStore ? "My Store" : "Become a Merchant"}</strong>
                  <small>{showMyStore ? [identity.storeName, merchantPlan && merchantPlan + " plan"].filter(Boolean).join(" · ") || "Merchant management"
                    : "Explore merchant plans"}</small></span><ChevronRight size={15} />
              </button>}
              {!isResale && import.meta.env.DEV && ["CUSTOMER","ADMIN"].includes(customer?.role) && <button type="button" className="mp-profile-link store-menu-link" onClick={() => { closeProfile(true); openTab("merchant-registration"); }}><Store size={19}/><span>{customer.role === "ADMIN" ? "Merchant reviews" : "My merchant account"}</span><ChevronRight size={15}/></button>}
              {isResale && <button className="mp-profile-link" type="button" onClick={() => { closeProfile(true); openShop(); }}><ShoppingBag size={18} /><span>Switch to Superstore</span></button>}
              {isResale && import.meta.env.DEV && customer?.role === "ADMIN" && <button className="mp-profile-link" type="button" onClick={() => { closeProfile(true); setSelectedResale(null); setResaleView("moderation"); }}><PackageCheck size={18}/><span>Resale moderation</span></button>}
              {profileLinks.filter((link) => !isResale || link.tab === "home").map(({ label, Icon, tab, count }) => (
                <button key={label} className="mp-profile-link" type="button" aria-current={tab === activeTab ? "page" : undefined} onClick={() => {
                  if (tab === "home") {
  closeProfile();
  onBack();
} else {
  closeProfile(true);
  openTab(tab);
}
                }}>
                  <Icon size={17} aria-hidden="true" />
                  <span>{label}</span>
                  {count !== undefined && <span className="mp-profile-count">{count}</span>}
                </button>
              ))}
              <hr />
              <button className="mp-profile-link" type="button" aria-current={activeTab === "settings" ? "page" : undefined} onClick={() => { closeProfile(true); openTab("settings"); }}>
                <Settings size={17} aria-hidden="true" /><span>Settings</span>
              </button>
            </div>
          </details>
          {merchantWorkspace ? <div className="mmd-shell-title">Merchant workspace</div> : <>
          <div className="mp-brand">
            <span className="mp-brand-title">{isResale ? "Resale" : "Superstore"}</span>
            <small>by Indipay</small>
          </div>
          {isResale && <button className="mp-resale-header-sell" type="button" disabled={!import.meta.env.DEV} onClick={createResaleListing}><Plus size={19} /> Sell</button>}
          {isResale && resaleView === "browse" && <form className="mp-resale-header-search" onSubmit={(event) => {
            event.preventDefault();
            const q = String(new FormData(event.currentTarget).get("resale-query") ?? "").trim();
            setResaleFilters((previous) => ({ ...previous, q: q || undefined }));
          }}><Search size={20} /><input key={resaleFilters.q ?? ""} name="resale-query" defaultValue={resaleFilters.q ?? ""} placeholder="Find mobiles, laptops, furniture…" aria-label="Search resale listings"/><button type="submit" aria-label="Search"><Search size={20}/></button></form>}
          {!isResale && (
            <div className="mp-market-header-search">
              <MarketplaceSearch {...searchProps} products={catalogProducts} stores={stores} onSearch={(q) => {
                rememberSearch(q);
                openListing({ q });
              }} />
            </div>
          )}
          {!isResale && <button type="button" className="mp-market-orders" onClick={() => openTab("orders")}><small>Your account</small><strong>Orders</strong></button>}
{!isResale && (
          <button
  type="button"
  className="mp-header-cart"
  onClick={() => openTab("cart")}
  aria-label={`Shopping cart, ${cartCount} items`}
>
  <ShoppingCart size={23} />

  {cartCount > 0 && (
    <span className="mp-header-cart-count">
      {cartCount}
    </span>
  )}
</button>
)}
          </>}
        </div>
        {!isResale && !merchantWorkspace && <nav className="mp-market-nav" aria-label="Shop departments">
          <div className="mp-wrap">
            <button type="button" onClick={() => openListing({})}><Menu size={16} /> All</button>
            <button type="button" onClick={() => openListing({ collection: "flash" })}>Deals</button>
            {["Electronics", "Fashion"].map((item) => <button type="button" key={item} onClick={() => openListing({ category: item })}>{item}</button>)}
            <button type="button" onClick={() => openTab("stores")}>Stores</button>
            <button type="button" onClick={() => openTab("resale")} className="mp-reference-resale-link">Resale</button>
          </div>
        </nav>}
      </header>
      <main className="mp-wrap mp-main">
        {!merchantWorkspace && !isResale && error && activeTab !== "wallet" && !listingPage && !currentStore &&<p className="mp-catalog-alert" role="alert">{error} <button type="button" disabled={refreshing} onClick={refreshCatalog}>Refresh Superstore</button></p>}
        {activeTab === "merchant-registration" && import.meta.env.DEV && <MerchantRegistrationLocal customer={customer} onLogin={onLogin} onBack={() => openTab("shop")} onOrders={() => openTab("orders")} />}
        {activeTab === "admin" && account?.role === "ADMIN" && <MarketplaceAdmin request={marketplaceRequest} onChange={async () => setRemote(await loadRemote())} money={money} />}
        {activeTab === "stores" && <StoreDirectory stores={stores} products={catalogProducts} discovery onVisit={openStore} />}
        {!merchantWorkspace && !isResale && social.error && <p role="alert">{social.error}</p>}
        {!merchantWorkspace && shopping.error && <p className="mp-catalog-alert" role="alert">{shopping.error} {shopping.stale
          ? <button type="button" disabled={shopping.busy} onClick={shopping.refresh}>Refresh shopping lists</button>
          : <button type="button" onClick={shopping.clearError}>Dismiss</button>}</p>}
        {!merchantWorkspace && shopping.loading && <p role="status">Loading saved shopping lists…</p>}
        {activeTab === "following" && <FollowingFeed stores={stores} products={catalogProducts} follows={follows}
          feed={[...(social.data?.feed ?? []), ...(directory.posts ?? []).filter((post) => follows.has(post.storeId))]}
          onRefresh={social.refresh}
          liked={liked} saved={saved} onSave={toggleSaved} onLike={(id) => customer
            ? social.change("/social/products/" + encodeURIComponent(id) + "/state", "PUT", { field: "liked", value: !liked.has(id) })
            : onLogin()} onStore={openStore} onProduct={openProduct} busy={social.busy} money={money} signedIn={Boolean(customer)} onLogin={onLogin} />}
        {activeTab.startsWith("store/") && (currentStore ?
          <StoreProfile key={currentStore.id} store={currentStore}
            products={storeProducts} following={follows.has(currentStore.id)} followers={followerCount(currentStore)} followBusy={social.busy}
            onFollow={currentStore.id === "live-" + customer?.id ? undefined : () => follow(currentStore)}
            productListing={<StoreProductListing {...listingProps} products={storeProducts}
              storeId={currentStore.id} renderProduct={renderProduct} />}
            onSeeProducts={() => openListing({ scope: currentStore.id })} />
          : <section className="mp-panel"><h1>Store unavailable</h1>
            <p>This store is unavailable in this browser.</p>
            <button type="button" onClick={() => openTab("stores")}>Explore stores</button></section>)}
        {activeTab === "settings" && (
          <section className="mp-panel mp-settings" aria-labelledby="mp-settings-title">
            <h1 id="mp-settings-title">Settings</h1>
            {customer && social.data && <label className="mp-settings-row">
              <span>Notifications for new products, announcements and offers from followed stores</span>
              <input type="checkbox" checked={social.data.storeUpdates} disabled={social.busy} onChange={(event) =>
                social.change("/social/preferences", "PUT", { storeUpdates: event.target.checked })} />
            </label>}
            <div className="mp-settings-row">
              <Moon size={20} aria-hidden="true" />
              <div><strong>Dark mode</strong><p>Applies across Indipay.</p></div>
              <button type="button" role="switch" aria-label="Dark mode" aria-checked={darkMode} onClick={() => onThemeChange(!darkMode)}>
                {darkMode ? "On" : "Off"}
              </button>
            </div>
            
          </section>
        )}
        
        {showMerchantDashboard && (
          identity.canManageLive && account
            ? <SellerDashboard shop={{
              store: { ...account.store?.profile, ...account.store },
              listings: (account.store?.products ?? []).map((item) => ({ ...item, variantOptions: item.variants })),
              orders: account.sellerOrders ?? [],
            }} storeId={"live-" + customer.id} subscriptionStatus={identity.subscriptionStatus} canPublish={identity.canPublish}
              followers={followerCount(storesById.get("live-" + customer.id))}
              onPublic={() => openStore("live-" + customer.id)} onPlans={onOpenMerchantPlans}
              action={sellerAction} orderAction={orderAction} selectedOrder={requestedId} money={money}
              onProduct={(item) => openTab(detailsRoute(item.id) + "&reviews=1")}
              renderAnnouncements={(listings) => <StoreAnnouncementEditor listings={listings}
                publish={(fields) => marketplaceRequest("/social/posts", "POST", fields)} />} />
            : <section className="mp-panel"><h1>Merchant Dashboard</h1>
              <p>{accountLoading ? "Loading merchant access…" : identity.canManageLive ? "Merchant information is unavailable." : "An approved Superstore seller account is required."}</p>
              {identity.canManageLive && !account && !accountLoading && <button type="button" onClick={refreshAccount}>Try again</button>}
              {!customer && !accountLoading && <button type="button" onClick={() => onLogin("merchant")}>Sign in to Indipay</button>}
            </section>
        )}
        {activeTab === "my-store" && !showMerchantDashboard && (
          <section className="mp-panel"><h1>My Store</h1>
            {accountLoading ? <p role="status">Checking merchant access…</p> : <>
              <p>{!customer ? "Sign in with your Indipay account to manage a store." : "Register a store and activate a subscription to publish products."}</p>
              {!customer && <button type="button" onClick={() => onLogin("merchant")}>Sign in to Indipay</button>}
              {canBecomeMerchant && <button type="button" onClick={onOpenMerchantPlans}>Become a Merchant</button>}
            </>}
          </section>
        )}
        {activeTab === "details" && (selected ? (
          <ProductDetails key={activeRoute} product={selected} initialVariant={requestedVariant}
            initialQuantity={Number.isSafeInteger(requestedQuantity) && requestedQuantity > 0 ? requestedQuantity : 1}
            money={money}
            saved={saved.has(selected.id)} cart={shop.cart} cartCount={cartCount}
            store={selectedStore} storeProducts={selectedStoreProducts}
            following={follows.has(selected.storeId)}
            onFollow={selectedStore?.id === "live-" + customer?.id ? undefined : () => selectedStore && follow(selectedStore)} onStore={() => openStore(selected.storeId)}
            reviewAccess={{ signedIn: Boolean(customer), onLogin, canReply: identity.canPublish && selected.sellerId === customer?.id,
              alreadyReviewed: social.data?.reviewed.includes(selected.id),
              canReview: orders.some((order) => !isClosedOrder(order) && orderStage(order) === 6 && order.lines.some((line) => line.id === selected.id)),
              focus: routeParams.has("reviews") }}
            onBack={() => openTab(returnTab)} onCart={() => openTab("cart")} onSave={() => toggleSaved(selected.id)}
            ownProduct={Boolean(customer?.id && selected.sellerId === customer.id)} onManageProduct={() => openTab("merchant-registration")}
            onAdd={(offer, quantity) => changeQuantity(offer, quantity, true)}
            
            recommendations={recommendations} renderProduct={renderProduct} />
        ) : (
          <section className="mp-panel">
            <h1>{!remote || refreshing ? "Loading product…" : "Product unavailable"}</h1>
            {!remote || refreshing ? <p role="status">Checking the Superstore catalog.</p>
              : <p>This product may have been removed or may belong to a store saved in another browser.</p>}
            <button type="button" onClick={() => openTab(returnTab)}>Browse products</button>
          </section>
        ))}
        {activeTab === "wishlist" && (
          <section className="mp-panel">
            <h1>Your wishlist</h1>
            <p>{serverMode && customer.role === "CUSTOMER" ? "Server listings are saved to your local development account. Sample items remain browser previews." : "Preview items are stored in this browser. Sign in to a local customer account for persistent server listings."}</p>
            {serverMode && customer.role === "CUSTOMER" && <button type="button" disabled={shopping.busy} onClick={shopping.refresh}>Refresh wishlist</button>}
            {catalogProducts.some(({ id }) => saved.has(id)) ? <div className="mp-grid">{catalogProducts.filter(({ id }) => saved.has(id)).map((product) => renderProduct(product))}</div> : <p>Save a product using its heart icon.</p>}
            {[...saved].filter((id) => remote && !catalogProducts.some((item) => item.id === id)).map((id) =>
              <p key={id}>Unavailable saved product <button type="button" onClick={() => toggleSaved(id)}>Remove</button></p>)}
          </section>
        )}
        {activeTab === "cart" && <>
          {serverMode && customer.role === "CUSTOMER" && <button type="button" disabled={shopping.busy} onClick={shopping.refresh}>Refresh cart</button>}
          <ShoppingCartPage lines={lines} selected={selectedLines} excluded={shop.excluded}
            loading={!remote || refreshing || shopping.loading} onSelect={selectLines} onQuantity={changeQuantity} onRemove={removeLine}
            onProduct={openProduct} onBrowse={openShop} />
        </>}
        
        {activeTab === "orders" && (
          <section className="mp-panel">
            <h1>{requestedId ? "Related order" : "Your orders"}</h1>
            {requestedId && <button type="button" onClick={() => openTab("orders")}>View all orders</button>}
            {accountError && <p role="alert">{accountError} <button type="button" onClick={refreshAccount}>Retry</button></p>}
            <OrderManagement key={requestedId || "all"} orders={visibleOrders} money={money}
              products={new Map(products.map((product) => [product.id, product]))} action={orderAction}
              empty={accountLoading ? "Loading orders…" : customer ? "No orders to display." : "Sign in to view your orders."} />
          </section>
        )}
        {listingPage && (
          <ProductListing {...listingProps} products={listingProducts} params={listingParams} onChange={openListing}
            onBack={listingStore ? () => openStore(listingStore.id) : openShop} backLabel={listingStore?.name}
            onClearRecent={listingParams.collection === "recent" && recentIds.length ? () => setRecentIds([]) : undefined}
            renderProduct={(product) => renderProduct(product, listingParams.collection === "flash" ? flashDealProgress.get(product.id) : undefined)} />
        )}

        {isResale && (
  <>

    {resaleView === "browse" && (
      <>

        <div className="mp-resale-intro">
          <div><h1>Explore second-hand finds</h1><p>Buy smart. Sell what you no longer need.</p></div>
          <span><MapPin size={15} /> All locations</span>
        </div>
    {/* Resale categories */}

    <nav
      className="mp-categories"
      aria-label="Resale categories"
    >
      {[
        ["All Products", ShoppingBag, ""],
        ["Mobiles", Smartphone, "iphone"],
        ["Electronics", Laptop, "Electronics"],
        ["Fashion", Shirt, "Fashion"],
        ["Home & Living", Lamp, "Home & Living"],
        ["Accessories", Watch, "Accessories"],
        ["Sports", Bike, "Sports"],
        ["Music", Music, "Musical Instruments"],
        ["Books", BookOpen, "Books"],
      ].map(([label, Icon, value]) => (

        <button
          key={label}
          type="button"
          aria-pressed={!resaleWishlistOnly && (label === "All Products" ? !resaleFilters.category && !resaleFilters.q : label === "Mobiles" ? resaleFilters.q === value : resaleFilters.category === value)}
          onClick={() => {
            setResaleWishlistOnly(false);

            setResaleFilters(
              label === "All Products"
                ? {}
                : label === "Mobiles"
                  ? { q: value }
                  : { category: value }
            );
          }}
        >
          <span className="mp-category-icon">
            <Icon strokeWidth={1.6} />
          </span>

          <span>{label}</span>
        </button>

      ))}
    </nav>

    {/* Resale product listing */}

    <section
      id="resale-products"
      className="mp-resale-products"
    >

      <h1>
        {resaleWishlistOnly
          ? "Your Saved Products"
          : "Fresh recommendations"}
      </h1>

      {import.meta.env.DEV && (
        <p className="mp-resale-preview-note">
          Local catalogue — approved listings only. Purchasing is disabled.
        </p>
      )}

      <ProductListing
        {...listingProps}

        stores={[]}
        resale
        hideSearch

        searchProps={{
          ...searchProps,
          onSearch: () => {},
          onProduct: selectResale,
          onStore: () => {},
        }}

        loading={import.meta.env.DEV && (resaleWishlistOnly ? shopping.loading : resaleBrowseLoading)}
        error={import.meta.env.DEV ? (resaleWishlistOnly ? shopping.error : resaleBrowseError) : "Resale is not enabled for production."}
        onRetry={resaleWishlistOnly ? shopping.refresh : reloadResale}

        products={resaleWishlistOnly ? resaleWishlistProducts : resaleProducts}

        params={resaleFilters}
        onChange={setResaleFilters}

        renderProduct={(product) => (
          <ResaleProductCard
            key={product.id}
            product={product}
            saved={resaleSaved.includes(product.id)}
            onSave={() => toggleResaleSaved(product.id)}
            onDetails={() => selectResale(product)}
          />
        )}

        inline
      />
      {resaleWishlistOnly && !resaleOwnerId && <p>Sign in with a customer account to view saved listings.</p>}
      {resaleWishlistOnly && unavailableResaleSaved.map(id => <p key={id}>Unavailable saved listing <button type="button" disabled={shopping.busy} onClick={() => toggleResaleSaved(id)}>Remove</button></p>)}
      {import.meta.env.DEV && !resaleWishlistOnly && resaleCatalogue?.revision === resaleRevision && resaleCatalogue.hasMore && <button className="mp-resale-primary" type="button" disabled={resaleBrowseLoading} onClick={() => setResalePage(p => p + 1)}>Load more listings</button>}
      {import.meta.env.DEV && <button className="mp-resale-back" type="button" disabled={resaleWishlistOnly && shopping.busy} onClick={resaleWishlistOnly ? shopping.refresh : reloadResale}>Refresh listings</button>}
    </section>

    {/* Seller promotion */}

    <section className="mp-seller-promo">

      <Package size={36} />

      <div>

        <h2>Have something to sell?</h2>

        <p>
          Turn your unused products into
          someone else's next great find.
        </p>

        <button
  type="button"
  disabled={!import.meta.env.DEV}
  onClick={createResaleListing}
>
  {import.meta.env.DEV
    ? "Sell an Item"
    : "Sell an Item — Coming soon"}
</button>

      </div>

    </section>

          </>
    )}

    {resaleView !== "browse" && resaleView !== "cart" && (
      <div className="mp-resale-topbar">

        <button
          type="button"
          className="mp-resale-back"
          onClick={() => {
            setEditingResale(null);
            setSelectedResale(null);
            setResaleView("browse");
            window.scrollTo(0, 0);
          }}
        >
          Back to Resale
        </button>

        <button
          type="button"
          className="mp-resale-back"
          onClick={resaleView === "moderation" ? reloadResale : openResaleSeller}
        >
          {resaleView === "moderation" ? "Refresh catalogue" : "My Listings"}
        </button>

      </div>
    )}

    {import.meta.env.DEV &&
      resaleView === "sell" && resaleOwnerId && (

        <ResaleSellerForm
          key={`${resaleOwnerId}:${editingResale?.ownerKey === resaleOwnerId ? editingResale.id : "new-listing"}`}
          initial={editingResale?.ownerKey === resaleOwnerId ? editingResale : null}
          onSave={saveResaleListing}
          onCancel={openResaleSeller}
        />

    )}

    {import.meta.env.DEV &&
      resaleView === "listings" && resaleOwnerId && (

        <ResaleSellerDashboard
          listings={resaleOwnListings}
          onCreate={createResaleListing}
          onEdit={editResaleListing}
          onRemove={removeResaleListing}
          onPreview={listing => selectResale({ ...listing, ownerPreview: true, ownerKey: resaleOwnerId })}
          onAction={changeResaleListing}
          busy={resaleBusy}
          error={resaleOwnerMessage}
          loading={resaleOwnerLoading}
          onRetry={reloadResale}
        />

    )}

    {import.meta.env.DEV && resaleView === "moderation" && customer?.role === "ADMIN" && <ResaleModeration key={customer.id} money={money} onChanged={reloadResale} />}
    {resaleView === "cart" && (
      <section className="mp-resale-cart-page">
        <h1>Resale Cart</h1>
        <p>Preview only — purchasing is currently unavailable.</p>
        {!resaleOwnerId && <p>Sign in with a customer account to view your saved cart.</p>}
        {resaleOwnerId && <button type="button" disabled={shopping.busy} onClick={shopping.refresh}>Refresh cart</button>}
        {unavailableResaleCart.map(id => <p key={id}>Unavailable cart listing <button type="button" disabled={shopping.busy} onClick={() => toggleResaleCart(id)}>Remove</button></p>)}
        {resaleCartProducts.length === 0 ? (
          <div className="mp-resale-empty"><ShoppingCart size={36} /><h2>Your cart is empty</h2><button type="button" className="mp-resale-primary" onClick={() => { setResaleView("browse"); setResaleWishlistOnly(false); setResaleFilters({}); }}>Explore products</button></div>
        ) : (
          <>
            <div className="mp-resale-cart-list">
              {resaleCartProducts.map((product) => (
                <article key={product.id} className="mp-resale-cart-item">
                  <button type="button" className="mp-resale-cart-photo" onClick={() => selectResale(product)} aria-label={`View ${product.name}`}>
                    <ResalePhoto listing={product} />
                  </button>
                  <div><button type="button" className="mp-product-link" onClick={() => selectResale(product)}>{product.name}</button><strong>{money.format(product.price)}</strong><small>{product.sample ? "Sample listing" : product.location || "Individual seller"}</small></div>
                  <button type="button" className="mp-resale-cart-remove" aria-label={`Remove ${product.name}`} disabled={shopping.busy} onClick={() => toggleResaleCart(product.id)}><X size={20} /></button>
                </article>
              ))}
            </div>
            <div className="mp-resale-cart-summary"><span>{resaleCartProducts.length} saved for purchase preview</span><button type="button" disabled>Checkout unavailable</button></div>
          </>
        )}
      </section>
    )}

    {/* Resale product details */}

    {selectedResale && (!selectedResale.ownerPreview || selectedResale.ownerKey === resaleOwnerId) && (

      <div
        className="mp-resale-overlay"
        onClick={() => setSelectedResale(null)}
      >

        <section
          className="mp-resale-modal"
          role="dialog"
          aria-modal="true"
          aria-label={selectedResale.name}
          onClick={(event) => event.stopPropagation()}
        >

          <button
            type="button"
            className="mp-resale-close"
            aria-label="Close product details"
            onClick={() => setSelectedResale(null)}
          >
            <X size={22} />
          </button>

          <div className="mp-resale-modal-image">
            <ResalePhoto listing={selectedResale} scope={selectedResale.ownerPreview ? "mine" : "catalog"} position={resalePhotoIndex} alt={selectedResale.name} />
          </div>
          {selectedResale.photoCount > 1 && <div className="mp-s6-photo-picker">{Array.from({ length: selectedResale.photoCount }, (_, index) => <button type="button" key={index} aria-pressed={resalePhotoIndex === index} onClick={() => setResalePhotoIndex(index)}>Photo {index + 1}</button>)}</div>}

          <h2>{selectedResale.name}</h2>

          <strong className="mp-resale-modal-price">
            {money.format(selectedResale.price)}
          </strong>

          <div className="mp-resale-detail-row">
            <span>Condition</span>
            <strong>
              {selectedResale.condition || "Not provided"}
            </strong>
          </div>

          <div className="mp-resale-detail-row">
            <span>Location</span>
            <strong>
              {selectedResale.location || "Not provided"}
            </strong>
          </div>

          <div className="mp-resale-detail-row">
            <span>Seller</span>
            <strong>
              {selectedResale.seller || "Not provided"}
            </strong>
          </div>

          <h3>About this product</h3>

          <p>{selectedResale.description}</p>

          {!selectedResale.ownerPreview && <button
            type="button"
            className="mp-resale-save-button"
            onClick={() =>
              toggleResaleSaved(selectedResale.id)
            }
          >
            <Heart
              size={18}
              fill={
                resaleSaved.includes(selectedResale.id)
                  ? "currentColor"
                  : "none"
              }
            />

            {resaleSaved.includes(selectedResale.id)
              ? "Saved to Wishlist"
              : "Save to Wishlist"}
          </button>}

          {import.meta.env.DEV && !selectedResale.ownerPreview && (
            <button type="button" className="mp-resale-save-button" aria-pressed={resaleCartIds.includes(selectedResale.id)} disabled={shopping.busy} onClick={() => toggleResaleCart(selectedResale.id)}>
              <ShoppingCart size={18} />{resaleCartIds.includes(selectedResale.id) ? "Remove from preview cart" : "Add to preview cart"}
            </button>
          )}

          <button
            type="button"
            className="mp-resale-contact-button"
            disabled
          >
            Contact Seller — Coming soon
          </button>

          <small>
            {selectedResale.sample
              ? "This is a fictional sample listing."
              : "Purchasing is currently unavailable."}
          </small>

        </section>

      </div>

    )}

  </>
)}
        {!isResale && showCatalog && (
          <>
            <h1 className="mp-visually-hidden">Indipay Superstore</h1>
            <ReferenceShoppingHome products={catalogProducts} onBrowse={openListing}
              onProduct={openProduct} onDeals={() => openListing({})} />
              {/* RESALE SUPERSTORE BANNER */}

<section className="mp-resale-banner">

  <div className="mp-resale-banner-content">

    <span className="mp-resale-eyebrow">
      INDIPAY RESALE
    </span>

    <h2>Great finds. Second lives.</h2>

    <p>
      Explore pre-owned products.
    </p>

    <button
      type="button"
      onClick={() => openTab("resale")}
    >
      Explore Resale
      <ArrowRight size={18} />
    </button>

  </div>

  <div className="mp-reference-resale-art"><Recycle size={40} aria-hidden="true" /></div>

</section>
            <PublishedAdminContent channel="superstore" />
            <PublishedAdminContent channel="offers" />
            <PromotionalCarousel onExplore={(category) => openListing({ category })} />
            <FlashDeals products={flashDeals} renderProduct={renderProduct} onViewAll={() => openListing({ collection: "flash" })} />
            <StoreDirectory stores={stores} products={catalogProducts} onVisit={openStore} onDiscover={() => openTab("stores")} />
            <ShopByBudget money={money} onSelect={(budget) => openListing({ budget })} />
            {["trending", "new", "recommended", "recent"].map((id) => {
              const items = collections[id];
              if (!items.length && id !== "recent") return null;
              return (
                <section key={id} className="mp-section">
                  <header className="mp-discovery-section-heading">
                    <h2>{collectionNames[id]}</h2>
                    {id === "recent" && recentIds.length > 0 && <button className="mp-promotion-button" type="button" onClick={() => setRecentIds([])}>Clear history</button>}
                    {items.length > 0 && <button className="mp-promotion-button" type="button" onClick={() => openListing({
                      collection: id, sort: id === "new" ? "newest" : undefined,
                    })}>View All <ChevronRight size={16} aria-hidden="true" /></button>}
                  </header>
                  {items.length > 0 ? <div className="mp-grid">{items.map((product) => renderProduct(product))}</div> : <p>Products you open will appear here.</p>}
                </section>
              );
            })}
            {(canBecomeMerchant || showMyStore) && (
              <section className="mp-seller-promo">
                <Store size={36} aria-hidden="true" />
                <div>
                  <h2>{showMyStore ? "My Store" : "Become a Merchant"}</h2>
                  <p>{showMyStore ? [identity.storeName, merchantPlan && merchantPlan + " plan"].filter(Boolean).join(" · ") || "Manage your Superstore listings and orders."
                    : "Choose a merchant plan and link a storefront to your Indipay account."}</p>
                  <div>
                    <button type="button" onClick={showMyStore ? () => openTab("my-store") : onOpenMerchantPlans}>{showMyStore ? "Open My Store" : "Explore Merchant Plans"}</button>
                  </div>
                </div>
              </section>
            )}
          </>
        )}
      </main>
      {notice && <div className="mp-notice"><span role="status">{notice}</span><button type="button" onClick={() => openTab("cart")}>View cart</button><button type="button" onClick={() => setNotice("")}>Dismiss</button></div>}
      <nav
  className="mp-bottom-nav"
  aria-label={
    isResale
      ? "Resale navigation"
      : "Superstore navigation"
  }
>

  {isResale ? (
   

    <>
  <button
    type="button"
    aria-current={
      resaleView === "browse" && !resaleWishlistOnly
        ? "page"
        : undefined
    }
    onClick={() => {
      setSelectedResale(null);
      setEditingResale(null);
      setResaleView("browse");
      setResaleWishlistOnly(false);
      setResaleFilters({});
      window.scrollTo(0, 0);
    }}
  >
    <Home size={20} />
    <span>Home</span>
  </button>

  <button type="button" aria-current={resaleView === "cart" ? "page" : undefined} onClick={() => { setSelectedResale(null); setEditingResale(null); setResaleView("cart"); window.scrollTo(0, 0); }}>
    <span className="mp-resale-cart-icon"><ShoppingCart size={20} />{resaleCartIds.length > 0 && <span className="mp-resale-cart-count">{resaleCartIds.length}</span>}</span>
    <span>Cart</span>
  </button>

  <button
    type="button"
    disabled={!import.meta.env.DEV}
    aria-current={
      resaleView === "sell" ? "page" : undefined
    }
    onClick={createResaleListing}
  >
    <span className="mp-resale-sell-icon"><Plus size={24} /></span>
    <span>Sell</span>
  </button>

  <button
    type="button"
    disabled={!import.meta.env.DEV}
    aria-current={
      resaleView === "listings" ? "page" : undefined
    }
    onClick={openResaleSeller}
  >
    <LayoutGrid size={20} />
    <span>My Listings</span>
  </button>

  <button
    type="button"
    aria-current={
      resaleView === "browse" && resaleWishlistOnly
        ? "page"
        : undefined
    }
    onClick={() => {
      setSelectedResale(null);
      setEditingResale(null);
      setResaleView("browse");
      setResaleWishlistOnly(true);
      setResaleFilters({});
      window.scrollTo(0, 0);
    }}
  >
    <Heart size={20} />
    <span>Wishlist</span>
  </button>
</>
  ) : (

    [
      ["shop", Home, "Home"],
      ["categories", LayoutGrid, "Categories"],
      ["orders", PackageCheck, "Orders"],
      ["wishlist", Heart, "Wishlist"],
    ].map(([tab, Icon, label]) => (

      <button
        type="button"
        key={tab}
        aria-current={
          activeTab === tab ? "page" : undefined
        }
        onClick={() => openTab(tab)}
      >
        <Icon size={20} aria-hidden="true" />
        <span>{label}</span>
      </button>

    ))

  )}

</nav>
      {!isResale && (
  <Indibot
    catalog={catalogProducts}
    onOpenProduct={openProduct}
    onOpenTab={openTab}
    open={indibotOpen}
    onOpenChange={setIndibotOpen}
  />
)}
    </div>
  );
}
