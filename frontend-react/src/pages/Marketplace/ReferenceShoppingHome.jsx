import { Package } from "lucide-react";
import hero from "./assets/hero.webp";
import mobiles from "./assets/mobiles.webp";
import laptops from "./assets/laptops.webp";
import audio from "./assets/audio.webp";
import accessories from "./assets/accessories.webp";
import furniture from "./assets/furniture.webp";
import lighting from "./assets/lighting.webp";
import kitchen from "./assets/kitchen.webp";
import decor from "./assets/decor.webp";

const departments = [
  { title: "Upgrade your tech", category: "Electronics", tiles: [
    ["Mobiles", mobiles, "phone", "Electronics"], ["Laptops", laptops, "laptop", "Electronics"],
    ["Audio", audio, "audio", "Electronics"], ["Accessories", accessories, "", "Accessories"],
  ] },
  { title: "Refresh your home", category: "Home & Living", tiles: [
    ["Furniture", furniture, "furniture", "Home & Living"], ["Lighting", lighting, "lamp", "Home & Living"],
    ["Kitchen", kitchen, "kitchen", "Home & Living"], ["Decor", decor, "decor", "Home & Living"],
  ] },
];
const money = new Intl.NumberFormat("en-IN", { style: "currency", currency: "INR", maximumFractionDigits: 2 });

// Category photographs are illustrative. Product cards use actual catalogue records.
export default function ReferenceShoppingHome({ products, onBrowse, onProduct, onDeals, preview = false }) {
  const featured = products.filter((product) => product.listingType !== "RESALE" && Number.isFinite(product.price) && product.image);
  const live = featured.filter(product => !product.demo && !product.sample);
  const deals = [...live, ...featured.filter((product) => product.original > product.price), ...featured]
    .filter((product, index, all) => all.findIndex((item) => item.id === product.id) === index).slice(0, 3);
  return (
    <div className="mp-reference-home">
      <section className="mp-reference-hero" aria-label="Explore electronics">
        <div className="mp-reference-hero-copy">
          <span>EXPLORE ELECTRONICS</span>
          <h2>Upgrade your<br className="mp-reference-break" /> everyday essentials</h2>
          <p>Discover the collection</p>
          <button type="button" onClick={() => onBrowse({ category: "Electronics" })}>Shop now</button>
        </div>
        <img src={hero} alt="Illustrative smartphone and headphones" />
      </section>
      <section id="marketplace-categories" className="mp-reference-departments" aria-label="Product categories" tabIndex={-1}>
        {departments.map(({ title, category, tiles }) => (
          <article className="mp-reference-panel" key={title}>
            <h2>{title}</h2>
            <div className="mp-reference-tiles">
              {tiles.map(([label, image, q, tileCategory]) => (
                <button type="button" key={label} onClick={() => onBrowse({ category: tileCategory, q: q || undefined })}>
                  <img src={image} alt="" loading="lazy" />
                  <span>{label}</span>
                </button>
              ))}
            </div>
            <button type="button" className="mp-reference-link" onClick={() => onBrowse({ category })}>Explore {category === "Electronics" ? "electronics" : "home essentials"}</button>
          </article>
        ))}
      </section>
      <section className="mp-reference-deals" aria-label="Deals and discoveries">
        <div className="mp-reference-heading"><h2>Deals and discoveries</h2><button type="button" className="mp-reference-link" onClick={onDeals}>See all</button></div>
        {deals.length ? <div className="mp-reference-deal-grid">
          {deals.map((product) => (
            <article key={product.id} className="mp-reference-deal">
              <button type="button" className="mp-reference-deal-photo" onClick={() => onProduct(product)} aria-label={`View ${product.name}`}>
                <Package size={36} aria-hidden="true" />
                <img src={product.image} alt={product.name} loading="lazy" onError={(event) => { event.currentTarget.hidden = true; }} />
              </button>
              <h3>{product.name}</h3>
              <strong>{money.format(product.price)}</strong>
              {(product.demo || product.sample) && <small>Sample product</small>}
              <button type="button" className="mp-reference-deal-cta" onClick={() => onProduct(product)}>{preview ? "Preview product" : "View product"}</button>
            </article>
          ))}
        </div> : <p>No products available to display.</p>}
      </section>
    </div>
  );
}
