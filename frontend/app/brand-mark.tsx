export default function BrandMark() {
  return (
    <svg className="brandMark" viewBox="0 0 40 40" aria-hidden="true">
      <rect x="1" y="1" width="38" height="38" rx="10" fill="currentColor" />
      <path
        d="M9.5 13h3m-3 7h3m-3 7h3M27.5 13h3m-3 7h3m-3 7h3"
        stroke="var(--theme-bg)"
        strokeWidth="2.4"
        strokeLinecap="round"
        fill="none"
      />
      <path d="M16 13 27 20 16 27z" fill="var(--theme-bg)" />
    </svg>
  );
}
