import { useState, useEffect, useMemo } from "react";
import {
  Search,
  MapPin,
  BriefcaseBusiness,
  GraduationCap,
  IndianRupee,
  Bookmark,
  ArrowRight,
  ArrowLeft,
  Layers,
  Laptop,
  Star,
  Flame,
  X,
  Users,
  TrendingUp,
  ChevronDown,
  Clock,
} from "lucide-react";

import { jobs, companies, stories, reviews } from "./jobsData";
import JobDetail from "./JobDetails";
import "./JaytradeJobs.css";

const initialFilters = {
  location: "",
  department: "",
  level: "",
  salary: "",
  workplace: "",
};

const filterOptions = [
  {
    key: "location",
    label: "Location",
    icon: MapPin,
    options: [...new Set(jobs.map((job) => job.location))],
  },
  {
    key: "department",
    label: "Department",
    icon: Layers,
    options: [...new Set(jobs.map((job) => job.department))],
  },
  {
    key: "level",
    label: "Experience",
    icon: BriefcaseBusiness,
    options: ["Fresher", "Experienced"],
  },
  {
    key: "salary",
    label: "Salary",
    icon: IndianRupee,
    options: [
      { value: "15000", label: "₹15,000+" },
      { value: "20000", label: "₹20,000+" },
      { value: "25000", label: "₹25,000+" },
      { value: "30000", label: "₹30,000+" },
    ],
  },
  {
    key: "workplace",
    label: "Work Mode",
    icon: Laptop,
    options: ["On-site", "Hybrid", "Remote"],
  },
];

export default function JaytradeJobs({ onBack, onApply }) {
  const [search, setSearch] = useState("");
  const [filters, setFilters] = useState(initialFilters);
  const [selectedCompany, setSelectedCompany] = useState("");
  const [selectedJob, setSelectedJob] = useState(null);
  const [savedOnly, setSavedOnly] = useState(false);
  const [sort, setSort] = useState("latest");

  const [savedJobs, setSavedJobs] = useState(() => {
    try {
      const stored = JSON.parse(
        localStorage.getItem("jaytrade-saved-jobs") || "[]"
      );
      return Array.isArray(stored) ? stored : [];
    } catch {
      return [];
    }
  });

  useEffect(() => {
    localStorage.setItem(
      "jaytrade-saved-jobs",
      JSON.stringify(savedJobs)
    );
  }, [savedJobs]);

  const toggleSave = (id) => {
    setSavedJobs((previous) =>
      previous.includes(id)
        ? previous.filter((item) => item !== id)
        : [...previous, id]
    );
  };

  const updateFilter = (key, value) => {
    setFilters((previous) => ({
      ...previous,
      [key]: value,
    }));
  };

  const clearFilters = () => {
    setSearch("");
    setFilters(initialFilters);
    setSelectedCompany("");
    setSavedOnly(false);
    setSort("latest");
  };

  const hasFilters =
    Object.values(filters).some(Boolean) ||
    search ||
    selectedCompany ||
    savedOnly;

  const filteredJobs = useMemo(() => {
    const query = search.trim().toLowerCase();

    const result = jobs.filter((job) => {
      const searchableText = [
        job.title,
        job.company,
        job.qualification,
        job.location,
        job.department,
        ...job.skills,
      ]
        .join(" ")
        .toLowerCase();

      return (
        (!query || searchableText.includes(query)) &&
        (!filters.location ||
          job.location === filters.location) &&
        (!filters.department ||
          job.department === filters.department) &&
        (!filters.level ||
          job.level === filters.level) &&
        (!filters.salary ||
          job.salaryMin >= Number(filters.salary)) &&
        (!filters.workplace ||
          job.workplace === filters.workplace) &&
        (!selectedCompany ||
          job.company === selectedCompany) &&
        (!savedOnly || savedJobs.includes(job.id))
      );
    });

    const postedDays = (job) =>
      job.posted === "Today"
        ? 0
        : parseInt(job.posted, 10) || 0;

    return result.sort((a, b) => {
      if (sort === "salary-high") {
        return b.salaryMin - a.salaryMin;
      }

      if (sort === "salary-low") {
        return a.salaryMin - b.salaryMin;
      }

      return postedDays(a) - postedDays(b);
    });
  }, [search, filters, selectedCompany, savedOnly, savedJobs, sort]);

  const openJob = (job) => {
    setSelectedJob(job);
    window.scrollTo({ top: 0, behavior: "instant" });
  };

  const closeJob = () => {
    setSelectedJob(null);
    window.scrollTo({ top: 0, behavior: "instant" });
  };

  const handleStory = (story) => {
    clearFilters();

    if (story.id === 2) {
      updateFilter("level", "Fresher");
    }

    if (story.id === 3) {
      updateFilter("workplace", "Remote");
    }

    document
      .getElementById("jt-vacancies")
      ?.scrollIntoView({ behavior: "smooth" });
  };

  if (selectedJob) {
    return (
      <JobDetail
        job={selectedJob}
        onBack={closeJob}
        onApply={onApply}
        saved={savedJobs.includes(selectedJob.id)}
        onSave={() => toggleSave(selectedJob.id)}
      />
    );
  }

  return (
    <main className="jt-jobs-page">
      <div className="jt-container">

        {/* HERO SECTION */}

        <section className="jt-hero">
          <div className="jt-hero-top">
            <div>
              {onBack && (
                <button
                  className="jt-hero-back"
                  onClick={onBack}
                >
                  <ArrowLeft size={16} />
                  Indipay
                </button>
              )}

              <span className="jt-eyebrow">
                YOUR NEXT OPPORTUNITY
              </span>

              <h1>Jay Trade <span>Jobs</span></h1>
              <p>Find a career that moves you forward.</p>
            </div>

            <div className="jt-hero-illustration">
              <BriefcaseBusiness size={66} strokeWidth={1.5} />
              <TrendingUp className="jt-hero-trend" size={25} />
            </div>
          </div>

          <div className="jt-search">
            <Search size={21} />

            <input
              type="search"
              aria-label="Search jobs"
              placeholder="Search role, company, qualification..."
              value={search}
              onChange={(e) => setSearch(e.target.value)}
            />

            {search && (
              <button
                onClick={() => setSearch("")}
                aria-label="Clear search"
              >
                <X size={18} />
              </button>
            )}
          </div>

          <div className="jt-hero-footer">
            <span>
              <BriefcaseBusiness size={15} />
              {jobs.length} sample job opportunities
            </span>

            <button
              onClick={() => setSavedOnly(!savedOnly)}
              className={savedOnly ? "jt-saved-active" : ""}
            >
              <Bookmark size={16} />
              Saved jobs ({savedJobs.length})
            </button>
          </div>
        </section>

        {/* FILTERS */}

        <section className="jt-filters">
          {filterOptions.map(
            ({ key, label, icon: Icon, options }) => (
              <div
                key={key}
                className={`jt-filter ${
                  filters[key] ? "jt-filter-active" : ""
                }`}
              >
                <Icon size={16} />

                <select
                  aria-label={label}
                  value={filters[key]}
                  onChange={(e) =>
                    updateFilter(key, e.target.value)
                  }
                >
                  <option value="">{label}</option>

                  {options.map((option) => {
                    const value =
                      typeof option === "string"
                        ? option
                        : option.value;

                    const text =
                      typeof option === "string"
                        ? option
                        : option.label;

                    return (
                      <option key={value} value={value}>
                        {text}
                      </option>
                    );
                  })}
                </select>

                <ChevronDown size={14} />
              </div>
            )
          )}

          {hasFilters && (
            <button
              className="jt-clear-filters"
              onClick={clearFilters}
            >
              <X size={15} />
              Clear all
            </button>
          )}
        </section>

        {/* FEATURED COMPANIES */}

        <section className="jt-featured">
          <div className="jt-featured-heading">
            <span>EXPLORE EMPLOYERS</span>
            <h2>Featured Companies</h2>
            <p>Discover opportunities by company.</p>
          </div>

          <div className="jt-company-list">
            {companies.map((company) => (
              <button
                key={company.name}
                className={`jt-company-card ${
                  selectedCompany === company.name
                    ? "jt-company-active"
                    : ""
                }`}
                onClick={() =>
                  setSelectedCompany((previous) =>
                    previous === company.name
                      ? ""
                      : company.name
                  )
                }
              >
                <div
                  className="jt-company-logo"
                  style={{ backgroundColor: company.color }}
                >
                  {company.logo}
                </div>

                <span>{company.name}</span>
              </button>
            ))}
          </div>
        </section>

        {/* VACANCIES */}

        <section id="jt-vacancies" className="jt-vacancies">
          <div className="jt-section-heading">
            <div>
              <h2>
                {savedOnly
                  ? "Saved Jobs"
                  : "Latest Job Opportunities"}
              </h2>

              <p>
                {filteredJobs.length} matching opportunities
              </p>
            </div>

            <select
              className="jt-sort"
              aria-label="Sort vacancies"
              value={sort}
              onChange={(e) => setSort(e.target.value)}
            >
              <option value="latest">Latest first</option>
              <option value="salary-high">Highest salary</option>
              <option value="salary-low">Lowest salary</option>
            </select>
          </div>

          {filteredJobs.length === 0 ? (
            <div className="jt-empty">
              <Search size={38} />
              <h3>No matching jobs found</h3>
              <p>Try changing your search or filters.</p>
              <button
                className="jt-primary-btn"
                onClick={clearFilters}
              >
                Reset filters
              </button>
            </div>
          ) : (
            <div className="jt-job-grid">
              {filteredJobs.map((job) => (
                <article className="jt-job-card" key={job.id}>
                  <div className="jt-job-top">
                    <div
                      className="jt-company-logo jt-job-logo"
                      style={{ backgroundColor: job.color }}
                    >
                      {job.logo}
                    </div>

                    <div className="jt-job-heading">
                      <span>{job.company}</span>
                      <h3>{job.title}</h3>
                    </div>

                    <button
                      className={`jt-bookmark ${
                        savedJobs.includes(job.id)
                          ? "jt-bookmarked"
                          : ""
                      }`}
                      aria-label={
                        savedJobs.includes(job.id)
                          ? "Unsave job"
                          : "Save job"
                      }
                      aria-pressed={savedJobs.includes(job.id)}
                      onClick={() => toggleSave(job.id)}
                    >
                      <Bookmark
                        size={21}
                        fill={
                          savedJobs.includes(job.id)
                            ? "currentColor"
                            : "none"
                        }
                      />
                    </button>
                  </div>

                  <div className="jt-job-tags">
                    <span>{job.type}</span>
                    <span>{job.workplace}</span>

                    {job.urgent && (
                      <span className="jt-urgent">
                        <Flame size={13} />
                        Urgent
                      </span>
                    )}
                  </div>

                  <div className="jt-job-meta">
                    <span>
                      <MapPin size={16} />
                      {job.location}
                    </span>

                    <span>
                      <BriefcaseBusiness size={16} />
                      {job.experience}
                    </span>

                    <span className="jt-qualification">
                      <GraduationCap size={17} />
                      {job.qualification}
                    </span>
                  </div>

                  <div className="jt-job-salary">
                    <IndianRupee size={17} />
                    {job.salary}
                  </div>

                  <p className="jt-job-description">
                    {job.description}
                  </p>

                  <div className="jt-job-footer">
                    <div className="jt-job-time">
                      <span>
                        <Clock size={13} />
                        {job.posted}
                      </span>

                      <span>
                        <Users size={13} />
                        {job.vacancies} openings
                      </span>
                    </div>

                    <button
                      className="jt-primary-btn"
                      onClick={() => openJob(job)}
                    >
                      View Details
                      <ArrowRight size={16} />
                    </button>
                  </div>
                </article>
              ))}
            </div>
          )}
        </section>

        {/* CUSTOMER REVIEWS */}

        <section className="jt-reviews-section">
          <div className="jt-section-heading">
            <div>
              <h2>Candidate Experiences</h2>
              <p>Sample reviews for preview purposes.</p>
            </div>
          </div>

          <div className="jt-reviews">
            {reviews.map((review) => (
              <article
                className="jt-review-card"
                key={review.id}
              >
                <div className="jt-review-header">
                  <div className="jt-review-avatar">
                    {review.initials}
                  </div>

                  <div>
                    <h4>{review.name}</h4>
                    <span>{review.role}</span>
                  </div>
                </div>

                <div
                  className="jt-stars"
                  aria-label={`${review.rating} out of 5 stars`}
                >
                  {Array.from({ length: 5 }, (_, index) => (
                    <Star
                      key={index}
                      size={15}
                      fill={
                        index < review.rating
                          ? "currentColor"
                          : "none"
                      }
                    />
                  ))}

                  <span>{review.rating.toFixed(1)}</span>
                </div>

                <p>“{review.review}”</p>
              </article>
            ))}
          </div>
        </section>

        {/* CAREER STORYBOARDS */}

        <section className="jt-stories-section">
          <div className="jt-section-heading">
            <div>
              <h2>Explore your next move</h2>
              <p>Opportunities for every stage of your career.</p>
            </div>
          </div>

          <div className="jt-stories">
            {stories.map((story) => (
              <button
                key={story.id}
                className={`jt-story jt-story-${story.theme}`}
                onClick={() => handleStory(story)}
              >
                <div className="jt-story-content">
                  <span>{story.label}</span>
                  <h3>{story.title}</h3>
                  <p>{story.description}</p>

                  <div className="jt-story-arrow">
                    <ArrowRight size={19} />
                  </div>
                </div>

                <BriefcaseBusiness
                  className="jt-story-decoration"
                  size={105}
                  strokeWidth={1}
                />
              </button>
            ))}
          </div>
        </section>

        <div className="jt-page-end">
          <BriefcaseBusiness size={22} />
          <p>Your next chapter begins here.</p>
          <strong>Jay Trade Jobs</strong>
          <span>Powered by Indipay</span>
        </div>
      </div>
    </main>
  );
}
