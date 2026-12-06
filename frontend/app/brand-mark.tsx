export default function BrandMark() {
  return (
    <svg className="brandMark" viewBox="0 0 40 40" aria-hidden="true">
      <rect x="1" y="1" width="38" height="38" rx="10" fill="currentColor" />
      <path
        d="M10 12h4m-4 8h4m-4 8h4m12-16h4m-4 8h4m-4 8h4"
        stroke="var(--theme-bg)"
        strokeWidth="2.5"
        strokeLinecap="round"
      />
      <path d="m17 12 10 8-10 8z" fill="var(--theme-bg)" />
    </svg>
  );
}
