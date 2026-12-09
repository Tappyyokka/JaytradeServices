import {
  ArrowLeft,
  Bell,
  ClipboardList,
} from "lucide-react";

export default function ServiceCategoryHeader({
  backLabel = "Back",
  onBack,
  onOpenAnnouncements,
  onOpenApplicationStatus,
}) {
  return (
    <header className="finance-header">
      <button
        type="button"
        aria-label={backLabel}
        onClick={onBack}
      >
        <ArrowLeft size={22} />
      </button>

      <span>Indipay</span>

      <div className="finance-header-actions">
        <button
          type="button"
          aria-label="Notifications"
          onClick={onOpenAnnouncements}
        >
          <Bell size={21} />
        </button>

        <button
          type="button"
          aria-label="My applications"
          onClick={onOpenApplicationStatus}
        >
          <ClipboardList size={21} />
        </button>
      </div>
    </header>
  );
}

