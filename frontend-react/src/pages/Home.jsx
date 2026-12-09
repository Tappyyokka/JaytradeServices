import { useState, useEffect } from "react";
import PublishedAdminContent from "./PublishedAdminContent";
import CustomerPanel from "../components/common/CustomerPanel";
import indipayLogo from "../assets/images/logo-transparent2.png";
import jaytradeLogo from "../assets/images/Jaytrade-logo.jpg";
import {
  ArrowRight, ArrowUpRight, Bell, BriefcaseBusiness, Check, ChevronRight, ChevronLeft, ClipboardList,
  Copy, CreditCard, Eye, EyeOff, FileText, Gift, Headset, Home as HomeIcon, Info,
  LogOut, Menu, MessageCircle, Moon, Palmtree, Receipt, Search,
  Shield, ShoppingBag, Sun, TrendingUp, UserRound, Users, Wallet, X,
} from "lucide-react";
import { formatPaise } from "../wallet/walletData";
import "./Home.css";
import "./HomePolish.css";





const comingSoon = [
  { title: "Insurance", icon: Shield },
  { title: "Bill Payments", icon: Receipt },
  { title: "Travel", icon: Palmtree },
  { title: "Investments", icon: TrendingUp },
];

function SectionHeading({ id, title, subtitle, action, onAction }) {
  return (
    <div className="home-overview-heading">
      <div><h2 id={id}>{title}</h2>{subtitle && <p>{subtitle}</p>}</div>
      {action && <button type="button" className="home-overview-button quiet" onClick={onAction}>
        {action} <ArrowRight size={16} aria-hidden="true" />
      </button>}
    </div>
  );
}

function ServiceIcon({ id }) {
  return (
    <svg viewBox="0 0 48 48" fill="none" aria-hidden="true" focusable="false">
      {id === "financial" && (<> <path d="M5 17 24 6l19 11v3H5Z" fill="#F28C28"/><path d="M8 22h32v3H8zM10 37h28v4H10z" fill="var(--service-icon-ink)"/><rect x="11" y="27" width="5" height="9" rx="1" fill="var(--service-icon-ink)"/><rect x="21.5" y="27" width="5" height="9" rx="1" fill="var(--service-icon-ink)"/><rect x="32" y="27" width="5" height="9" rx="1" fill="var(--service-icon-ink)"/> </>)}
      {id === "legal" && (<> <rect x="8" y="5" width="29" height="37" rx="5" fill="var(--service-icon-ink)"/><path d="M15 15h15M15 22h11M15 29h8" stroke="#fff" strokeWidth="2.5" strokeLinecap="round"/><circle cx="34" cy="33" r="11" fill="#F28C28"/><path d="m29 33 3 3 6-7" stroke="#fff" strokeWidth="2.5" fill="none" strokeLinecap="round" strokeLinejoin="round"/> </>)}
      {id === "jobs" && (<> <rect x="17" y="5" width="14" height="11" rx="3" fill="none" stroke="#F28C28" strokeWidth="3.5"/><rect x="5" y="15" width="38" height="27" rx="5" fill="var(--service-icon-ink)"/><path d="M6 24q18 10 36 0" fill="none" stroke="#8293ad" strokeWidth="1.5"/><rect x="19" y="25" width="10" height="7" rx="2" fill="#F28C28"/> </>)}
      {id === "media" && (<> <rect x="5" y="9" width="38" height="30" rx="9" fill="var(--service-icon-ink)"/><path d="m19 16 13 8-13 8Z" fill="#F28C28" stroke="#F28C28" strokeWidth="2" strokeLinejoin="round"/> </>)}
      {id === "investment" && (<> <rect x="7" y="28" width="8" height="13" rx="2" fill="var(--service-icon-ink)"/><rect x="20" y="19" width="8" height="22" rx="2" fill="var(--service-icon-ink)"/><rect x="33" y="8" width="8" height="33" rx="2" fill="#F28C28"/> </>)}
      {id === "business" && (<> <rect x="10" y="19" width="28" height="23" rx="3" fill="var(--service-icon-ink)"/><path d="M9 7h30l5 13c-3 5-7 5-10 0-3 5-7 5-10 0-3 5-7 5-10 0-3 5-7 5-10 0Z" fill="#F28C28"/><rect x="20" y="29" width="9" height="13" rx="1" fill="#fff"/> </>)}

      {/* Insurance */}
{id === "insurance" && (
  <>
    <path
      d="M24 4 42 11v13c0 10-8 17-18 21C14 41 6 34 6 24V11Z"
      fill="var(--service-icon-ink)"
    />
    <circle cx="24" cy="23" r="11" fill="#F28C28" />
    <path
      d="m18 23 4 4 8-9"
      stroke="#fff"
      strokeWidth="3"
      strokeLinecap="round"
      strokeLinejoin="round"
    />
  </>
)}

{/* Real Estate */}
{id === "real-estate" && (
  <>
    <rect
      x="9" y="20" width="30" height="23" rx="3"
      fill="var(--service-icon-ink)"
    />
    <path
      d="M3 21 24 4 45 21Z"
      fill="#F28C28"
      strokeLinejoin="round"
    />
    <rect x="20" y="29" width="9" height="14" rx="2" fill="#FFF3E6" />
    <rect x="12" y="25" width="6" height="7" rx="1" fill="#FFF3E6" />
  </>
)}

{/* Matrimony */}
{id === "matrimony" && (
  <>
    <path
      d="M24 40 7 23C-4 10 13 0 24 13c11-13 28-3 17 10Z"
      fill="var(--service-icon-ink)"
    />
    <path
      d="M24 31 14 21c-6-7 4-13 10-6 6-7 16-1 10 6Z"
      fill="#F28C28"
    />
  </>
)}

{/* Superstore */}
{id === "superstore" && (
  <>
    <path
      d="M15 16V12a9 9 0 0 1 18 0v4"
      stroke="#F28C28"
      strokeWidth="4"
      strokeLinecap="round"
    />
    <path
      d="M7 15h34l3 25a4 4 0 0 1-4 4H8a4 4 0 0 1-4-4Z"
      fill="var(--service-icon-ink)"
    />
    <path
      d="M17 24a7 7 0 0 0 14 0"
      stroke="#F28C28"
      strokeWidth="3"
      strokeLinecap="round"
    />
  </>
)}

{/* Health & Wellness */}
{id === "health" && (
  <>
    <path
      d="M24 43 7 26C-6 12 12-1 24 13c12-14 30-1 17 13Z"
      fill="var(--service-icon-ink)"
    />
    <path
      d="M7 24h10l4-9 6 18 5-9h9"
      stroke="#F28C28"
      strokeWidth="3.5"
      strokeLinecap="round"
      strokeLinejoin="round"
    />
  </>
)}

{/* Resale Market */}
{id === "resale" && (
  <>
    <rect
      x="13" y="13" width="22" height="22" rx="4"
      fill="var(--service-icon-ink)"
    />
    <path
      d="M19 13h10v9H19Z"
      fill="#F28C28"
    />
    <path
      d="M5 22A19 19 0 0 1 29 5M43 26A19 19 0 0 1 19 43"
      stroke="#F28C28"
      strokeWidth="3"
      strokeLinecap="round"
    />
    <path d="m25 1 9 5-9 7Z" fill="#F28C28" />
    <path d="m23 35-9 7 9 5Z" fill="#F28C28" />
  </>
)}

{/* Education */}
{id === "education" && (
  <>
    <path
      d="M11 22v13c8 8 18 8 26 0V22"
      fill="var(--service-icon-ink)"
    />
    <path
      d="M2 17 24 5 46 17 24 29Z"
      fill="var(--service-icon-ink)"
    />
    <path
      d="M24 17 41 24v12"
      stroke="#F28C28"
      strokeWidth="3"
      strokeLinecap="round"
    />
    <circle cx="41" cy="38" r="4" fill="#F28C28" />
  </>
)}

{/* Donations */}
{id === "donations" && (
  <>
    <path
      d="M29 25 17 14C10 5 22-2 29 8c7-10 19-3 12 6Z"
      fill="#F28C28"
    />
    <rect
      x="3" y="29" width="8" height="15" rx="2"
      fill="var(--service-icon-ink)"
    />
    <path
      d="M13 30 22 25h9c5 0 5 6 0 6h-7l13-8c6-3 9 3 4 7L25 43l-12-3Z"
      fill="var(--service-icon-ink)"
    />
  </>
)}
    </svg>
  );
}

function FeaturedServices({ actions }) {
  const categories = [
  { id: "financial", title: "Financial Services", description: "Loans & funding", onClick: actions.onOpenFinancialServices },
  { id: "legal", title: "Legal Services", description: "Tax & registration", onClick: actions.onOpenLegalServices ?? actions.onOpenServices },
  { id: "jobs", title: "Job Search", description: "Find your next role", onClick: actions.onOpenJaytradeJobs },
  { id: "media", title: "Media Services", description: "Build your brand", onClick: actions.onOpenTimes },
  { id: "investment", title: "Investment Opportunities", description: "Coming soon", onClick: null },
  { id: "business", title: "Business Opportunities", description: "Franchise & partner", onClick: actions.onOpenBusinessDevelopment },
  { id: "insurance", title: "Insurance", description: "Coming soon", onClick: null },
  { id: "real-estate", title: "Real Estate", description: "Coming soon", onClick: null },
  { id: "matrimony", title: "Matrimony", description: "Coming soon", onClick: null },
  { id: "superstore", title: "Superstore", description: "Explore Products", onClick: actions.onOpenMarketplace, },
  { id: "health", title: "Health & Wellness", description: "Coming soon", onClick: null },
  { id: "resale", title: "Resale Market", description: "Coming soon", onClick: null },
  { id: "education", title: "Education", description: "Coming soon", onClick: null },
  { id: "donations", title: "Donations", description: "Coming soon", onClick: null },
];
  return (
    <section className="home-category-section" id="services" aria-labelledby="home-services-title">
      <div className="refresh-section-heading">
        <div><h2 id="home-services-title">Explore Services</h2></div>
        <button type="button" className="refresh-view-all" onClick={actions.onOpenServices}>View all <ChevronRight size={16} aria-hidden="true" /></button>
      </div>
      <div className="refresh-service-grid">
        {categories.map(({ id, title, description, onClick }) => (
          <button key={id} type="button" className={`refresh-service-card refresh-service-${id}`} onClick={onClick ?? undefined} disabled={!onClick}>
            <span className="refresh-service-art"><ServiceIcon id={id} /></span>
            <span className="refresh-service-copy"><strong>{title}</strong>{!onClick && <small>{description}</small>}</span>
          </button>
        ))}
      </div>
    </section>
  );
}

function AccountWallet({ customer, wallet, accountId, accountCopyMessage, onCopyAccountId, actions }) {
  const [balanceVisible, setBalanceVisible] = useState(false);
  return (
    <section className="indipay-account-section home-overview-account" aria-label="My Indipay account">
      <article className="indipay-account-card account-card-1" role="link" tabIndex={0}
        aria-label="Open wallet" onClick={(event) => {
          if (!event.target.closest("button")) actions.onOpenWallet?.();
        }}
        onKeyDown={(event) => {
          if (event.target === event.currentTarget && ["Enter", " "].includes(event.key)) {
            event.preventDefault();
            actions.onOpenWallet?.();
          }
        }}>
        <div className="indipay-account-card-top">
          <span>MY INDIPAY ACCOUNT</span>
          <img src={jaytradeLogo} alt="Jaytrade logo" />
        </div>
        <h2>{customer?.name || "My Account"}</h2>
        <div className="indipay-account-id-row">
          <strong>{accountId || "Sign in to view"}</strong>
          {accountId && <button type="button" aria-label={accountCopyMessage || "Copy account ID"} onClick={onCopyAccountId}>
            {accountCopyMessage === "Account ID copied" ? <Check size={17} aria-hidden="true" /> : <Copy size={17} aria-hidden="true" />}
          </button>}
        </div>
        <p>Your personal Indipay Account ID</p>
        <div className="indipay-wallet-preview">
          <div>
            <span>Customer Money</span>
            <strong>{balanceVisible ? formatPaise(wallet?.availablePaise) : "₹ ••••••"}</strong>
          </div>
          <button type="button" aria-label={balanceVisible ? "Hide balance" : "Show balance"}
            onClick={() => setBalanceVisible((visible) => !visible)}>
            {balanceVisible ? <EyeOff size={17} aria-hidden="true" /> : <Eye size={17} aria-hidden="true" />}
            {balanceVisible ? "Hide" : "Show"}
          </button>
        </div>
        <div className="indipay-account-card-links">
          <button type="button" onClick={actions.onOpenWalletHistory ?? actions.onOpenWallet}>
            <FileText size={18} aria-hidden="true" /><span>Statements</span>
          </button>
          <button type="button" onClick={actions.onOpenApplicationStatus}>
            <ClipboardList size={18} aria-hidden="true" /><span>Applications</span>
          </button>
          <button type="button" onClick={actions.onOpenAnnouncements}>
            <Bell size={18} aria-hidden="true" /><span>Notifications</span>
          </button>
        </div>
      </article>
    </section>
  );
}

function RewardsWallet({ actions }) {
  return (
    <section className="home-overview-section" aria-labelledby="home-wallet-title">
      <SectionHeading id="home-wallet-title" title="Rewards & Wallet"
        subtitle="Manage your activity in one place." action="Add money" onAction={actions.onAddMoney} />
      <div className="home-overview-wallet-grid">
        <DashboardLink icon={Gift} title="Rewards" text="View your rewards" onClick={actions.onOpenRewards} />
        <DashboardLink icon={ClipboardList} title="My Applications" text="Check your application status" onClick={actions.onOpenApplicationStatus} />
        <DashboardLink icon={Users} title="Refer & Earn" text="Open your referral page" onClick={actions.onOpenRefer} />
      </div>
    </section>
  );
}

function DashboardLink({ icon: Icon, title, text, onClick }) {
  return (
    <button className="home-overview-dashboard-link" type="button" onClick={onClick}>
      <span className="home-overview-symbol"><Icon size={20} aria-hidden="true" /></span>
      <strong>{title}</strong><span>{text}</span>
      <ArrowUpRight size={17} aria-hidden="true" />
    </button>
  );
}

const homePromotionalBanners = [
  {
    id: "rewards",
    label: "INDIPAY REWARDS",
    title: "Earn more. Enjoy more.",
    description: "Discover your available rewards.",
    button: "Explore Rewards",
    icon: Gift,
    theme: "rewards",
    action: "onOpenRewards",
  },
  {
    id: "referral",
    label: "REFER & EARN",
    title: "Grow together.",
    description: "Invite your friends to Indipay.",
    button: "Refer Now",
    icon: Users,
    theme: "referral",
    action: "onOpenRefer",
  },
  {
    id: "business",
    label: "BUSINESS DEVELOPMENT",
    title: "Take your business further.",
    description: "Explore new business opportunities.",
    button: "Explore Now",
    icon: BriefcaseBusiness,
    theme: "business",
    action: "onOpenBusinessDevelopment",
  },
  {
    id: "superstore",
    type: "advertisement",
    title: "Indipay Super Store",
    image: `${import.meta.env.BASE_URL}images/banners/superstore.webp`,
    theme: "superstore",
    action: "onOpenMarketplace",
  },
  {
    id: "jaytrade-jobs",
    type: "advertisement",
    title: "Jay Trade Jobs",
    image: `${import.meta.env.BASE_URL}images/banners/jaytrade-jobs.webp`,
    theme: "jobs",
    action: "onOpenJaytradeJobs",
  },
];

function HomePromotionalCarousel({ actions }) {
  const [activeSlide, setActiveSlide] = useState(0);
  const [slideDirection, setSlideDirection] = useState("next");
  const [paused, setPaused] = useState(false);
  const [autoPlay, setAutoPlay] = useState(true);

  const totalSlides = homePromotionalBanners.length;

  useEffect(() => {
    if (paused || !autoPlay) return;

    const reduceMotion = window.matchMedia(
      "(prefers-reduced-motion: reduce)"
    ).matches;

    if (reduceMotion) return;

    const timer = setInterval(() => {
      setSlideDirection("next");
      setActiveSlide((current) =>
        (current + 1) % totalSlides
      );
    }, 5000);

    return () => clearInterval(timer);
  }, [paused, autoPlay, totalSlides, activeSlide]);

  function nextSlide() {
    setSlideDirection("next");
    setActiveSlide((current) =>
      (current + 1) % totalSlides
    );
  }

  function previousSlide() {
    setSlideDirection("previous");
    setActiveSlide((current) =>
      (current - 1 + totalSlides) % totalSlides
    );
  }

  function selectSlide(index) {
    if (index === activeSlide) return;
    setSlideDirection(index > activeSlide ? "next" : "previous");
    setActiveSlide(index);
  }

  const banner = homePromotionalBanners[activeSlide];
  const BannerIcon = banner.icon;

  return (
    <section
      className="home-promo-carousel"
      aria-label="Indipay promotions"
      onMouseEnter={() => setPaused(true)}
      onMouseLeave={() => setPaused(false)}
      onFocus={() => setPaused(true)}
      onBlur={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget)) {
          setPaused(false);
        }
      }}
    >
      <div className="home-promo-carousel-container">

        {banner.type === "advertisement" ? (

          <button
            key={banner.id}
            type="button"
            className={`home-promo-slide home-promo-ad ${banner.theme} slide-${slideDirection}`}
            aria-label={`Explore ${banner.title}`}
            onClick={() => actions[banner.action]?.()}
          >
            {banner.image ? (
              <img
                className="home-promo-ad-image"
                src={banner.image}
                alt={`${banner.title} advertisement`}
                draggable={false}
              />
            ) : (
              <div className="home-promo-ad-placeholder">
                <span>ADVERTISEMENT</span>
                <strong>{banner.title}</strong>
                <small>Banner image placeholder</small>
              </div>
            )}
          </button>

        ) : (

          <div
            key={banner.id}
            className={`home-promo-slide ${banner.theme} slide-${slideDirection}`}
          >
            <div className="home-promo-content">

              <span className="home-promo-eyebrow">
                {banner.label}
              </span>

              <h2>{banner.title}</h2>

              <p>{banner.description}</p>

              <button
                type="button"
                className="home-promo-action"
                onClick={() => actions[banner.action]?.()}
              >
                {banner.button}
                <ArrowRight size={16} />
              </button>

            </div>

            <div
              className="home-promo-illustration"
              aria-hidden="true"
            >
              <div className="home-promo-icon-circle">
                <BannerIcon size={58} strokeWidth={1.6} />
              </div>
            </div>
          </div>

        )}

      </div>

      <div className="home-promo-controls" role="group" aria-label="Banner controls">
        <button
          type="button"
          className="home-promo-arrow previous"
          aria-label="Previous banner"
          onClick={previousSlide}
        >
          <ChevronLeft size={19} />
        </button>

        <div
          className="home-promo-dots"
          role="group"
          aria-label="Choose a banner"
        >
          {homePromotionalBanners.map((item, index) => (
            <button
              key={item.id}
              type="button"
              className={`home-promo-dot ${
                activeSlide === index ? "active" : ""
              }`}
              aria-label={`Show banner ${index + 1}`}
              aria-pressed={activeSlide === index}
              onClick={() => selectSlide(index)}
            />
          ))}
        </div>

        <button
          type="button"
          className="home-promo-arrow next"
          aria-label="Next banner"
          onClick={nextSlide}
        >
          <ChevronRight size={19} />
        </button>
        <button type="button" className="refresh-carousel-pause" aria-label={autoPlay ? "Pause promotional banners" : "Play promotional banners"} onClick={() => setAutoPlay(value => !value)}>{autoPlay ? "Pause" : "Play"}</button>
      </div>

    </section>
  );
}

function Home({
  onBack,
  onOpenMarketplace,
  onOpenAboutUs,
  onOpenServices,
  customer,
  wallet,
  identity,
  onOpenMerchantPlans,
  onOpenMyStore,
  onOpenWalletHistory,
  onOpenFinancialServices,
  onOpenLegalServices,
  onLogout,
  onOpenAnnouncements,
  onOpenApplicationStatus,
  onSelectService,
  onSelectLegalService,
  onOpenJobs,
  onOpenJaytradeJobs,
  onOpenTimes,
  darkMode,
  setDarkMode,
  onAddMoney,
  onOpenRewards,
  onOpenWallet,
  onOpenBusinessDevelopment,
  onLogin,
  onRegister,
  onOpenRefer,
}) {
  const [menuOpen, setMenuOpen] = useState(false);
  const [profileOpen, setProfileOpen] = useState(false);
  const [searchQuery, setSearchQuery] = useState("");
  const [searchOpen, setSearchOpen] = useState(false);
  const [accountCopyMessage, setAccountCopyMessage] = useState("");
  const accountId = String(customer?.accountId ?? "").replace(/\D/g, "").replace(/(.{4})/g, "$1 ").trim();

  async function copyAccountId() {
    try {
      await navigator.clipboard.writeText(accountId);
      setAccountCopyMessage("Account ID copied");
    } catch {
      setAccountCopyMessage("Could not copy account ID");
    }
  }

  const actions = {
  onOpenServices,
  onSelectService,
  onSelectLegalService,
  onOpenJobs,
  onOpenJaytradeJobs,
  onOpenMarketplace,
  onOpenTimes,
  onOpenBusinessDevelopment,
  onAddMoney,
  onOpenFinancialServices,
  onOpenLegalServices,
  onOpenWallet,
  onOpenWalletHistory,
  onOpenRewards,
  onOpenApplicationStatus,
  onOpenRefer,
  onOpenAnnouncements,
};

  return (
    <div
      className={`indipay-home indipay-app-home indipay-home-redesign indipay-home-refresh${darkMode ? " dark-mode" : ""}`}
      id="home"
      data-theme={darkMode ? "dark" : "light"}
    >
      <header className="indipay-app-header home-header-compact">

  {/* Hamburger menu */}
  <button
    className="indipay-app-menu"
    type="button"
    aria-label="Open menu"
    aria-expanded={menuOpen}
    onClick={() => {
      setSearchOpen(false);
      setMenuOpen((open) => !open);
    }}
  >
    {menuOpen ? <X size={24} /> : <Menu size={25} />}
  </button>

  {/* Indipay logo */}
  <div className="home-header-brand">
    <img src={indipayLogo} alt="Indipay" />
  </div>

  {/* Search */}
  <button
    className={`indipay-header-icon home-search-toggle ${
      searchOpen ? "active" : ""
    }`}
    type="button"
    aria-label={searchOpen ? "Close search" : "Open search"}
    aria-expanded={searchOpen}
    aria-controls="home-header-search"
    onClick={() => setSearchOpen((open) => !open)}
  >
    {searchOpen ? <X size={22} /> : <Search size={22} />}
  </button>

  {/* Notifications */}
  <button
    className="indipay-header-icon"
    type="button"
    aria-label="Notifications"
    onClick={onOpenAnnouncements}
  >
    <Bell size={21} />
  </button>

  {/* Theme toggle */}
  <button
    className="indipay-header-icon indipay-theme-toggle"
    type="button"
    aria-label={
      darkMode ? "Switch to light mode" : "Switch to dark mode"
    }
    aria-pressed={darkMode}
    onClick={() => setDarkMode((current) => !current)}
  >
    {darkMode ? <Sun size={21} /> : <Moon size={21} />}
  </button>

  {/* Profile */}
  <button
    className="indipay-header-icon"
    type="button"
    aria-label={customer ? "My Profile" : "Login"}
    onClick={() => {
      if (customer) {
        setProfileOpen(true);
      } else {
        onLogin?.();
      }
    }}
  >
    {customer ? <UserRound size={22} /> : <LogOut size={22} />}
  </button>

  {/* Expandable search bar */}
  {searchOpen && (
    <div
      id="home-header-search"
      className="home-expanded-search"
    >
      <Search size={20} />

      <input
        type="search"
        autoFocus
        value={searchQuery}
        onChange={(event) => setSearchQuery(event.target.value)}
        placeholder="Search loans, services, help"
        aria-label="Search loans, services and help"
        onKeyDown={(event) => {
          if (event.key === "Enter") {
            setSearchOpen(false);
            onOpenServices?.();
            window.scrollTo(0, 0);
          }

          if (event.key === "Escape") {
            setSearchOpen(false);
          }
        }}
      />
    </div>
  )}

</header>

      {menuOpen && (
  <div
    className="indipay-drawer-backdrop"
    onClick={() => setMenuOpen(false)}
  >
    <CustomerPanel
      className="indipay-app-drawer home-menu-drawer"
      label="Indipay menu"
      onClose={() => setMenuOpen(false)}
    >

      {/* Drawer heading */}
      <div className="home-menu-heading">
        <span>{customer ? "MY ACCOUNT" : "INDIPAY MENU"}</span>

        <button
          type="button"
          aria-label="Close menu"
          onClick={() => setMenuOpen(false)}
        >
          <X size={21} />
        </button>
      </div>

      {/* Profile card */}
      <button
        type="button"
        className="home-menu-profile"
        onClick={() => {
          setMenuOpen(false);

          if (customer) {
            setProfileOpen(true);
          } else {
            onLogin?.();
          }
        }}
      >
        <span className="home-menu-avatar">
          <UserRound size={25} />
        </span>

        <span className="home-menu-profile-info">
          <strong>
            {customer ? customer.name : "Welcome to Indipay"}
          </strong>

          <small>
            {customer ? "View my profile" : "Sign in to your account"}
          </small>
        </span>

        <ChevronRight size={18} />
      </button>

      {/* Explore */}
      <div className="home-menu-section-label">
        Explore
      </div>

      <button
        type="button"
        className="home-menu-active"
        aria-current="page"
        onClick={() => {
          setMenuOpen(false);
          onBack?.();
        }}
      >
        <HomeIcon size={20} />
        Home
      </button>

      <button
        type="button"
        onClick={() => {
          setMenuOpen(false);
          onOpenServices?.();
        }}
      >
        <Wallet size={20} />
        All Services
      </button>

      <button
        type="button"
        onClick={() => {
          setMenuOpen(false);
          onOpenMarketplace?.();
        }}
      >
        <ShoppingBag size={20} />
        Superstore
      </button>

      <button
        type="button"
        onClick={() => {
          setMenuOpen(false);
          onOpenJaytradeJobs?.();
        }}
      >
        <BriefcaseBusiness size={20} />
        JayTrade Jobs
      </button>

      <div className="home-menu-divider" />

      {/* Account */}
      <div className="home-menu-section-label">
        Account
      </div>

      <button
        type="button"
        onClick={() => {
          setMenuOpen(false);
          onOpenWallet?.();
        }}
      >
        <CreditCard size={20} />
        My Wallet
      </button>

      <button
        type="button"
        onClick={() => {
          setMenuOpen(false);
          onOpenApplicationStatus?.();
        }}
      >
        <ClipboardList size={20} />
        My Applications
      </button>

      <button
        type="button"
        onClick={() => {
          setMenuOpen(false);
          onOpenAnnouncements?.();
        }}
      >
        <Bell size={20} />
        Notifications
      </button>

      <div className="home-menu-divider" />

      {/* Other actions */}
      <button
        type="button"
        onClick={() => {
          setMenuOpen(false);
          onOpenAboutUs?.();
        }}
      >
        <Info size={20} />
        About Us
      </button>

      {customer ? (
        <button
          type="button"
          className="home-menu-logout"
          onClick={() => {
            setMenuOpen(false);
            onLogout?.();
          }}
        >
          <LogOut size={20} />
          Logout
        </button>
      ) : (
        <button
          type="button"
          onClick={() => {
            setMenuOpen(false);
            onRegister?.();
          }}
        >
          <UserRound size={20} />
          Create Account
        </button>
      )}

    </CustomerPanel>
  </div>
)}

      <main className="home-overview">
        <div className="home-account-row">
          <AccountWallet customer={customer} wallet={wallet} accountId={accountId} accountCopyMessage={accountCopyMessage}
            onCopyAccountId={copyAccountId} actions={actions} />
          </div>

<FeaturedServices actions={actions} />

<HomePromotionalCarousel actions={actions} />
        <PublishedAdminContent channel="indipay" />

<RewardsWallet actions={actions} />
        <section className="home-overview-section" aria-labelledby="home-coming-title">
          <SectionHeading id="home-coming-title" title="Coming Soon" />
          <div className="home-overview-coming-grid">
            {comingSoon.map(({ title, icon: Icon }) => <article key={title}>
              <span className="home-overview-symbol"><Icon size={20} aria-hidden="true" /></span>
              <h3>{title}</h3><span>Coming soon</span>
            </article>)}
          </div>
        </section>
        <section className="home-overview-callout" aria-labelledby="home-help-title">
          <span className="home-overview-symbol"><Headset size={24} aria-hidden="true" /></span>
          <div><h2 id="home-help-title">Need help choosing a service?</h2><p>Connect with our team for service assistance.</p></div>
          <div className="home-overview-actions">
            <a className="home-overview-button secondary" href="https://wa.me/916238398343?text=Hello%20Jay%20Trade,%20I%20need%20assistance%20with%20your%20services." target="_blank" rel="noreferrer">
              <MessageCircle size={17} aria-hidden="true" /> WhatsApp
            </a>
          </div>
        </section>
      </main>

      {profileOpen && (
        <div className="indipay-profile-overlay" onClick={() => setProfileOpen(false)}>
          <CustomerPanel className="indipay-profile-sheet" label="My profile" onClose={() => setProfileOpen(false)}>
  <div className="indipay-profile-sheet-handle" />

  <div className="indipay-profile-sheet-heading">
    <span><UserRound size={25} /></span>

    <div>
      <strong>
        {customer ? `Welcome, ${customer.name}` : "Welcome to Indipay"}
      </strong>
      <small>
        {customer ? identity?.label ?? "Customer Account" : "Sign in to access your account"}
      </small>
    </div>

    <button
      onClick={() => setProfileOpen(false)}
      aria-label="Close profile"
    >
      <X size={20} />
    </button>
  </div>

  {customer ? (
    <>
      <div className="indipay-profile-details">
        <p className="home-overview-account-id"><span><strong>Account ID:</strong> {accountId}</span>
          {accountId && <button type="button" aria-label="Copy account ID" onClick={copyAccountId}>
            {accountCopyMessage === "Account ID copied" ? <Check size={17} aria-hidden="true" /> : <Copy size={17} aria-hidden="true" />}
          </button>}
        </p>
        {accountCopyMessage && <p role="status">{accountCopyMessage}</p>}
        <p><strong>Email:</strong> {customer.email}</p>
        <p><strong>Mobile:</strong> {customer.phone}</p>
        {identity?.accountType === "merchant" && identity.storeName && <p><strong>Store:</strong> {identity.storeName}</p>}
        {identity?.planName && <p><strong>Merchant plan:</strong> {identity.planName} demo plan</p>}
      </div>

      {(identity?.canUpgrade || (identity?.accountType === "merchant" && (identity.canManageDemo || identity.canManageLive))) && (
        <button type="button" onClick={() => {
          setProfileOpen(false);
          if (identity.canUpgrade) onOpenMerchantPlans();
          else onOpenMyStore();
        }}>
          <ShoppingBag size={18} /> {identity.canUpgrade ? "Become a Merchant" : "My Store"} <ChevronRight size={17} />
        </button>
      )}

      <button
        onClick={() => {
          setProfileOpen(false);
          onLogout?.();
        }}
      >
        <LogOut size={18} /> Logout <ChevronRight size={17} />
      </button>
    </>
  ) : (
    <>
      <button onClick={() => {
        setProfileOpen(false);
        onLogin?.();
      }}>
        <LogOut size={18} /> Login <ChevronRight size={17} />
      </button>

      <button onClick={() => {
        setProfileOpen(false);
        onRegister?.();
      }}>
        <UserRound size={18} /> Create Account <ChevronRight size={17} />
      </button>
    </>
  )}
</CustomerPanel>
        </div>
      )}
    </div>
  );
}

export default Home;
