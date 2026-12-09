import { useEffect, useRef, useState } from "react";
import { ArrowDownLeft, ArrowUpRight, ChevronRight, FileText, History, Plus, Search, SlidersHorizontal, X } from "lucide-react";
import { dateKey, filterWallet, formatPaise, statementRange, walletStatement, walletStatusLabels, walletTypeLabels } from "../wallet/walletData";
import "./IndipayWalletActivity.css";
import "./IndipayWalletHistory.css";
import RegistrationPaymentStatus from "../components/RegistrationPaymentStatus";

const historyFilters = [
  ["all", "All"], ["credits", "Received"], ["debits", "Paid"], ["refunds", "Refunds"],
];
const historyTitles = {
  "wallet-credit": "Money added",
  "application-payment": "Registration payment",
  "registration-compensation": "Registration reversal",
  "service-payment": "Service payment",
};
const titleFor = (row) => historyTitles[row.type] ?? walletTypeLabels[row.type] ?? "Wallet activity";
const timeFor = (row) => new Date(row.timestamp).toLocaleTimeString("en-IN", { hour: "numeric", minute: "2-digit" });
const dateFor = (row) => new Date(row.timestamp).toLocaleDateString("en-IN", { day: "numeric", month: "long", year: "numeric" });
const signedFor = (row) => `${row.direction === "credit" ? "+" : "−"}${formatPaise(row.amountPaise)}`;

function TransactionDialog({ row, onClose, onViewPaymentAcknowledgement }) {
  const dialog = useRef(null);
  useEffect(() => {
    if (dialog.current && !dialog.current.open) dialog.current.showModal();
  }, []);
  const close = () => dialog.current?.close();
  const credit = row.direction === "credit";
  const fields = [
    ["Transaction type", walletTypeLabels[row.type] ?? "Wallet activity"],
    ["Status", walletStatusLabels[row.status] ?? row.status],
    ["Date and time", new Date(row.timestamp).toLocaleString("en-IN")],
    ["Reference", row.referenceId || "Unavailable"],
    ["Payment reference", row.paymentReference],
    ["Application ID", row.applicationId],
    ["Service", row.service],
    ["Payment method", row.paymentMethod],
    ["Order", row.orderId], ["Store", row.store],
    ["Balance after transaction", Number.isSafeInteger(row.updatedBalance) ? formatPaise(row.updatedBalance) : null],
  ];
  return <dialog ref={dialog} className="iph-dialog" aria-labelledby="iph-detail-title"
    onClose={onClose} onClick={(event) => { if (event.target === event.currentTarget) close(); }}>
    <div className="iph-dialog-inner">
      <div className="iph-dialog-header">
        <h2 id="iph-detail-title">Transaction details</h2>
        <button type="button" className="iph-icon-button" aria-label="Close transaction details" onClick={close}><X size={20} /></button>
      </div>
      <div className="iph-detail-hero">
        <span className={`iph-transaction-icon ${credit ? "iph-incoming" : "iph-outgoing"}`}>{credit ? <ArrowDownLeft size={28} /> : <ArrowUpRight size={28} />}</span>
        <strong className={credit ? "iph-credit" : ""}>{signedFor(row)}</strong>
        <span>{titleFor(row)}</span>
        {row.currentPaymentStatus && <RegistrationPaymentStatus paymentStatus={row.currentPaymentStatus} />}
      </div>
      <dl className="iph-detail-fields">
        {fields.filter(([, value]) => value != null && value !== "").map(([label, value]) =>
          <div key={label}><dt>{label}</dt><dd>{value}</dd></div>)}
      </dl>
      {row.type === "application-payment" && row.paymentReference && onViewPaymentAcknowledgement &&
        <button type="button" className="iph-primary" onClick={() => {
          close(); onViewPaymentAcknowledgement(row.paymentReference);
        }}><FileText size={17} /> View payment acknowledgement</button>}
    </div>
  </dialog>;
}

function HistoryTransactions({ rows, onViewPaymentAcknowledgement }) {
  const [selectedId, setSelectedId] = useState(null);
  const selected = rows.find((row) => row.id === selectedId);
  const groups = new Map();
  for (const row of rows) {
    const day = dateKey(new Date(row.timestamp));
    if (!groups.has(day)) groups.set(day, []);
    groups.get(day).push(row);
  }
  if (!rows.length) return <div className="iph-empty"><History size={26} /><strong>No transactions found</strong><p>Try a different search or filter.</p></div>;
  return <>
    {[...groups.entries()].map(([day, entries]) => <div className="iph-day" key={day}>
      <h3>{dateFor(entries[0])}</h3>
      <ul>{entries.map((row) => {
        const credit = row.direction === "credit";
        return <li key={row.id}>
          <button type="button" className="iph-row" onClick={() => setSelectedId(row.id)} aria-label={`View ${titleFor(row)}, ${signedFor(row)}`}>
            <span className={`iph-transaction-icon ${credit ? "iph-incoming" : "iph-outgoing"}`}>{credit ? <ArrowDownLeft size={21} /> : <ArrowUpRight size={21} />}</span>
            <span className="iph-row-main">
              <strong>{titleFor(row)}</strong>
              <small>{row.service || row.store || (row.type === "wallet-credit" ? "Customer Money" : row.description)}</small>
              {row.status !== "completed" && <small>{walletStatusLabels[row.status] ?? row.status}</small>}
            </span>
            <span className="iph-row-value"><strong className={credit ? "iph-credit" : ""}>{signedFor(row)}</strong><small>{timeFor(row)}</small></span>
            <ChevronRight className="iph-row-arrow" size={16} aria-hidden="true" />
          </button>
        </li>;
      })}</ul>
    </div>)}
    {selected && <TransactionDialog key={selected.id} row={selected} onClose={() => setSelectedId(null)} onViewPaymentAcknowledgement={onViewPaymentAcknowledgement} />}
  </>;
}

export default function IndipayWalletActivity({ wallet, view, onAddMoney, onViewPaymentAcknowledgement, loadingMore, loadMoreError, onLoadMore }) {
  const [query, setQuery] = useState("");
  const [filter, setFilter] = useState("all");
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const [period, setPeriod] = useState("current");
  const [showDates, setShowDates] = useState(false);
  const [historyFrom, setHistoryFrom] = useState("");
  const [historyTo, setHistoryTo] = useState("");
  const now = new Date();
  const periodDates = period === "custom" ? { from, to } : statementRange(period, now);
  const invalid = Boolean(historyFrom && historyTo && historyFrom > historyTo);
  const term = query.trim().toLowerCase();
  const rows = invalid ? [] : filterWallet(wallet.transactions, { filter, from: historyFrom, to: historyTo })
    .filter((row) => [row.id, row.orderId, row.referenceId, row.store, row.description, row.service,
      row.applicationId, row.paymentReference, titleFor(row)].filter(Boolean).join(" ").toLowerCase().includes(term));
  const statement = periodDates.from && periodDates.to && periodDates.from <= periodDates.to
    ? walletStatement(wallet, periodDates.from, periodDates.to) : null;

  return <div className="indipay-wallet-activity">
    {view === "history" && <section className="iph-panel" aria-label="Transaction history">
      <div className="iph-heading">
        <h2>Transaction History</h2>
        <button type="button" className={`iph-icon-button ${showDates || historyFrom || historyTo ? "iph-active" : ""}`}
          aria-label="Filter by date" aria-expanded={showDates} aria-controls="iph-date-filters" onClick={() => setShowDates((open) => !open)}><SlidersHorizontal size={20} /></button>
      </div>
      <div className="iph-search"><Search size={19} aria-hidden="true" /><input type="search" aria-label="Search transactions" value={query}
        onChange={(event) => setQuery(event.target.value)} placeholder="Search transactions" /></div>
      <div className="iph-chips" role="group" aria-label="Transaction type">
        {historyFilters.map(([value, label]) => <button type="button" key={value} aria-pressed={filter === value}
          onClick={() => setFilter(value)}>{label}</button>)}
      </div>
      {showDates && <div className="iph-date-filters" id="iph-date-filters">
        <label>From<input type="date" value={historyFrom} onChange={(event) => setHistoryFrom(event.target.value)} /></label>
        <label>To<input type="date" value={historyTo} onChange={(event) => setHistoryTo(event.target.value)} /></label>
        <button type="button" onClick={() => { setHistoryFrom(""); setHistoryTo(""); }}>Clear dates</button>
      </div>}
      {!showDates && (historyFrom || historyTo) && <p className="iph-date-note">Date filter active <button type="button" onClick={() => { setHistoryFrom(""); setHistoryTo(""); }}>Clear</button></p>}
      {invalid ? <p className="iph-error" role="alert">The start date must be before the end date.</p> :
        <HistoryTransactions rows={rows} onViewPaymentAcknowledgement={onViewPaymentAcknowledgement} />}
      {loadMoreError && <p className="iph-error" role="alert">{loadMoreError}</p>}
      {wallet.partial && <button type="button" className="iph-more" onClick={onLoadMore} disabled={loadingMore}>
        {loadingMore ? "Loading more activity…" : "Load more activity"}
      </button>}
      <button type="button" className="iph-primary iph-add-money" onClick={onAddMoney}><Plus size={18} /> Add Money</button>
    </section>}
    {view === "statements" && (
  <section
    className="iph-panel ips-panel"
    aria-label="Account statements"
  >
    <div className="iph-heading">
      <div>
        <h2>Account Statements</h2>
        <p className="ips-subtitle">
          Your wallet activity summary
        </p>
      </div>
      <FileText size={23} />
    </div>

    <div className="ips-period">
      <select
        aria-label="Statement period"
        value={period}
        onChange={(event) => setPeriod(event.target.value)}
      >
        <option value="current">Current month</option>
        <option value="previous">Previous month</option>
        <option value="three">Last three months</option>
        <option value="six">Last six months</option>
        <option value="custom">Custom range</option>
      </select>

      {statement && (
        <span className="ips-period-label">
          {new Date(
            `${periodDates.from}T00:00:00`
          ).toLocaleDateString("en-IN", {
            day: "numeric",
            month: "short",
            year: "numeric",
          })}
          {" – "}
          {new Date(
            `${periodDates.to}T00:00:00`
          ).toLocaleDateString("en-IN", {
            day: "numeric",
            month: "short",
            year: "numeric",
          })}
        </span>
      )}
    </div>

    {period === "custom" && (
      <div className="iph-date-filters">
        <label>
          From
          <input
            type="date"
            value={from}
            onChange={(event) => setFrom(event.target.value)}
          />
        </label>

        <label>
          To
          <input
            type="date"
            value={to}
            onChange={(event) => setTo(event.target.value)}
          />
        </label>
      </div>
    )}

    {statement ? (
      <>
        <div className="ips-balance-card">
          <span>Closing balance</span>

          <strong className="ips-closing">
            {formatPaise(statement.closing)}
          </strong>

          <div className="ips-opening">
            <span>Opening balance</span>
            <strong>
              {formatPaise(statement.opening)}
            </strong>
          </div>
        </div>

        <div className="ips-money-grid">
          <div className="ips-money-card ips-in">
            <div className="ips-money-label">
              <ArrowDownLeft size={18} />
              <span>Money in</span>
            </div>

            <strong>
              {formatPaise(statement.credits)}
            </strong>
          </div>

          <div className="ips-money-card ips-out">
            <div className="ips-money-label">
              <ArrowUpRight size={18} />
              <span>Money out</span>
            </div>

            <strong>
              {formatPaise(statement.debits)}
            </strong>
          </div>
        </div>

        {wallet.partial && (
          <p className="ips-notice" role="status">
            Older transactions may not be loaded.
            Statement totals may be incomplete.
          </p>
        )}

        <div className="ips-transactions-heading">
          <h3>Transactions</h3>
          <span>
            {statement.rows.length}{" "}
            {statement.rows.length === 1
              ? "transaction"
              : "transactions"}
          </span>
        </div>

        {statement.rows.length > 0 ? (
          <HistoryTransactions
            rows={statement.rows}
            onViewPaymentAcknowledgement={
              onViewPaymentAcknowledgement
            }
          />
        ) : (
          <div className="iph-empty">
            <FileText size={28} />
            <strong>No transactions</strong>
            <p>No activity in the selected period.</p>
          </div>
        )}

        {loadMoreError && (
          <p className="iph-error" role="alert">
            {loadMoreError}
          </p>
        )}

        {wallet.partial && (
          <button
            type="button"
            className="iph-more"
            onClick={onLoadMore}
            disabled={loadingMore}
          >
            {loadingMore
              ? "Loading transactions…"
              : "Load older transactions"}
          </button>
        )}
      </>
    ) : (
      <p className="iph-error" role="alert">
        Choose a valid date range.
      </p>
    )}
  </section>
)}
    {view === "statements" && <button type="button" className="indipay-activity-add" onClick={onAddMoney}>Add Money</button>}
  </div>;
}
