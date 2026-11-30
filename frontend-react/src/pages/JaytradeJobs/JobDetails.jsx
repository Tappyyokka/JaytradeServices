import { useState } from "react";
import {
  ArrowLeft,
  ArrowRight,
  Bookmark,
  Share2,
  MapPin,
  BriefcaseBusiness,
  GraduationCap,
  IndianRupee,
  CalendarDays,
  Flame,
  Laptop,
  Building2,
  ChartNoAxesColumnIncreasing,
  Gift,
  CheckCircle2,
  Users,
  FileText,
  Heart,
} from "lucide-react";

import "./JaytradeJobs.css";

function DetailSection({ icon: Icon, title, children }) {
  return (
    <section className="jt-detail-section">
      <div className="jt-detail-section-heading">
        <Icon size={21} />
        <h2>{title}</h2>
      </div>

      {children}
    </section>
  );
}

export default function JobDetail({
  job,
  onBack,
  onSave,
  saved,
  onApply,
}) {
  const [message, setMessage] = useState("");

  if (!job) {
    return null;
  }

  const handleShare = async () => {
    const text = `${job.title} at ${job.company}\n${job.location}\n${job.salary}`;

    try {
      if (navigator.share) {
        await navigator.share({
          title: job.title,
          text,
        });
      } else {
        await navigator.clipboard.writeText(text);
        setMessage("Job information copied.");
      }
    } catch (error) {
      if (error.name !== "AbortError") {
        setMessage("Unable to share this job.");
      }
    }
  };

  const handleApply = () => {
    if (onApply) {
      onApply(job);
    } else {
      setMessage(
        "Online job applications will be available soon."
      );
    }
  };

  return (
    <main className="jt-jobs-page jt-detail-page">
      <div className="jt-detail-container">

        {/* HEADER */}

        <header className="jt-detail-header">
          <button
            className="jt-icon-btn"
            onClick={onBack}
            aria-label="Back to jobs"
          >
            <ArrowLeft size={23} />
          </button>

          <h2>Job Details</h2>

          <div className="jt-header-actions">
            <button
              className={`jt-icon-btn ${
                saved ? "jt-bookmarked" : ""
              }`}
              onClick={onSave}
              aria-label={saved ? "Unsave job" : "Save job"}
              aria-pressed={saved}
            >
              <Bookmark
                size={21}
                fill={saved ? "currentColor" : "none"}
              />
            </button>

            <button
              className="jt-icon-btn"
              onClick={handleShare}
              aria-label="Share job"
            >
              <Share2 size={21} />
            </button>
          </div>
        </header>

        {/* JOB OVERVIEW */}

        <section className="jt-detail-overview">
          <div className="jt-detail-company">
            <div
              className="jt-company-logo jt-detail-logo"
              style={{ backgroundColor: job.color }}
            >
              {job.logo}
            </div>

            <div>
              <h3>{job.company}</h3>
              <p>{job.department}</p>
            </div>
          </div>

          <h1>{job.title}</h1>

          <div className="jt-job-tags">
            <span>
              <BriefcaseBusiness size={14} />
              {job.type}
            </span>

            <span>
              <Laptop size={14} />
              {job.workplace}
            </span>

            {job.urgent && (
              <span className="jt-urgent">
                <Flame size={14} />
                Urgent Hiring
              </span>
            )}
          </div>

          <div className="jt-detail-salary">
            <div className="jt-salary-icon">
              <IndianRupee size={25} />
            </div>

            <div>
              <span>Monthly salary</span>
              <strong>{job.salary}</strong>
            </div>
          </div>

          <div className="jt-detail-meta">
            <span>
              <MapPin size={18} />
              {job.location}
            </span>

            <span>
              <BriefcaseBusiness size={18} />
              {job.experience}
            </span>

            <span>
              <CalendarDays size={18} />
              {job.posted}
            </span>

            <span>
              <Users size={18} />
              {job.vacancies} vacancies
            </span>
          </div>
        </section>

        {/* DETAILS */}

        <div className="jt-detail-grid">
          <div className="jt-detail-main">

            <DetailSection
              icon={FileText}
              title="Job Overview"
            >
              <p>{job.description}</p>
            </DetailSection>

            <DetailSection
              icon={GraduationCap}
              title="Qualification"
            >
              <p>{job.qualification}</p>
              <div className="jt-experience-label">
                {job.level}
              </div>
            </DetailSection>

            <DetailSection
              icon={BriefcaseBusiness}
              title="Responsibilities"
            >
              <ul className="jt-responsibilities">
                {job.responsibilities.map((item, index) => (
                  <li key={index}>
                    <span className="jt-list-dot" />
                    {item}
                  </li>
                ))}
              </ul>
            </DetailSection>

            <DetailSection
              icon={ChartNoAxesColumnIncreasing}
              title="Required Skills"
            >
              <div className="jt-skills">
                {job.skills.map((skill) => (
                  <span key={skill}>{skill}</span>
                ))}
              </div>
            </DetailSection>
          </div>

          <div className="jt-detail-side">
            <DetailSection icon={Gift} title="Benefits">
              <div className="jt-benefits">
                {job.benefits.map((benefit) => (
                  <div key={benefit}>
                    <CheckCircle2 size={20} />
                    <span>{benefit}</span>
                  </div>
                ))}
              </div>
            </DetailSection>

            <DetailSection
              icon={Building2}
              title="About Company"
            >
              <p>{job.about}</p>
            </DetailSection>

            <section className="jt-career-note">
              <Heart size={24} />

              <div>
                <h3>Take the next step</h3>
                <p>
                  Review the qualifications and responsibilities
                  before applying for this opportunity.
                </p>
              </div>
            </section>
          </div>
        </div>

        <p className="jt-demo-notice">
          This vacancy is displayed for demonstration purposes.
        </p>

        {/* APPLICATION ACTIONS */}

        <div className="jt-apply-bar">
          {message && (
            <p className="jt-action-message" role="status">
              {message}
            </p>
          )}

          <div className="jt-apply-buttons">
            <button
              className={`jt-outline-btn ${
                saved ? "jt-bookmarked" : ""
              }`}
              onClick={onSave}
              aria-pressed={saved}
            >
              <Bookmark
                size={19}
                fill={saved ? "currentColor" : "none"}
              />
              {saved ? "Job Saved" : "Save Job"}
            </button>

            <button
              className="jt-primary-btn jt-apply-btn"
              onClick={handleApply}
            >
              Apply Now
              <ArrowRight size={20} />
            </button>
          </div>
        </div>
      </div>
    </main>
  );
}