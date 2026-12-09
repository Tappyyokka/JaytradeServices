function FinancialServiceIcon({ name, size = 34 }) {
  const navy = "var(--financial-icon-ink, #101d36)";
  const orange = "#F28C28";
  const light = "#FFF2E2";

  const icons = {
    "Housing Loan": (
      <>
        <path
          d="M9 21 24 9 39 21V41H9Z"
          fill={navy}
        />
        <path
          d="M3 21 24 3 45 21 40 25 24 11 8 25Z"
          fill={orange}
        />
        <rect
          x="19" y="27" width="10" height="14"
          rx="1" fill={light}
        />
      </>
    ),

    "Mudra Loan": (
      <>
        <path
          d="M5 18V34C5 44 31 44 31 34V18"
          fill={navy}
        />
        <ellipse cx="18" cy="18" rx="13" ry="6" fill={orange} />
        <path
          d="M6 26Q18 34 30 26M6 33Q18 41 30 33"
          stroke={light}
          strokeWidth="1.5"
          fill="none"
        />
        <circle cx="35" cy="30" r="10" fill={orange} />
        <path
          d="M31 26H39M31 29H39M33 26Q41 32 31 32L37 37"
          stroke={light}
          strokeWidth="1.5"
          fill="none"
        />
      </>
    ),

    "Property Loan": (
      <>
        <rect x="6" y="5" width="23" height="37" rx="3" fill={navy} />
        <rect x="30" y="18" width="13" height="24" rx="2" fill={orange} />

        {[11, 20, 29].map((y) =>
          [11, 20].map((x) => (
            <rect
              key={`${x}-${y}`}
              x={x}
              y={y}
              width="5"
              height="5"
              rx="1"
              fill={light}
            />
          ))
        )}
      </>
    ),

    "Personal Loan": (
      <>
        <circle cx="22" cy="13" r="9" fill={navy} />
        <path
          d="M5 40V35A17 17 0 0 1 39 35V40Z"
          fill={navy}
        />
        <circle cx="36" cy="33" r="10" fill={orange} />
        <path
          d="M32 29H40M32 32H40M34 29Q42 35 32 35L38 40"
          stroke="#fff"
          strokeWidth="1.5"
          fill="none"
        />
      </>
    ),

    "Business Loan – Secured": (
      <>
        <path
          d="M24 4 42 11V25Q42 36 24 45Q6 36 6 25V11Z"
          fill={navy}
        />
        <rect
          x="14" y="21" width="20" height="15"
          rx="3" fill={orange}
        />
        <path
          d="M19 21V16A5 5 0 0 1 29 16V21"
          stroke={orange}
          strokeWidth="3"
          fill="none"
        />
        <circle cx="24" cy="28" r="2" fill="#101d36" />
      </>
    ),

    "Business Loan – Unsecured": (
      <>
        <rect
          x="16" y="5" width="16" height="13"
          rx="3" stroke={orange}
          strokeWidth="4" fill="none"
        />
        <rect x="4" y="15" width="40" height="27" rx="5" fill={navy} />
        <path
          d="M5 24Q24 34 43 24"
          stroke="#8293ad"
          strokeWidth="1.5"
          fill="none"
        />
        <rect x="19" y="25" width="10" height="7" rx="2" fill={orange} />
      </>
    ),

    "Take Over Loan": (
      <>
        <path
          d="M5 12H31V5L44 17 31 29V22H5Z"
          fill={navy}
        />
        <path
          d="M43 29H17V22L4 34 17 46V39H43Z"
          fill={orange}
        />
      </>
    ),

    "MSME Loan": (
      <>
        <path
          d="M5 42V19L18 26V16L31 24V42Z"
          fill={navy}
        />
        <path
          d="M31 42 34 6H41L45 42Z"
          fill={orange}
        />
        <rect x="10" y="32" width="6" height="5" rx="1" fill={light} />
        <rect x="20" y="32" width="6" height="5" rx="1" fill={light} />
      </>
    ),
  };

  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 48 48"
      fill="none"
      aria-hidden="true"
      focusable="false"
    >
      {icons[name] ?? icons["Personal Loan"]}
    </svg>
  );
}

export default FinancialServiceIcon;