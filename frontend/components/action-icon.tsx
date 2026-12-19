const paths = {
  add: "M12 5v14M5 12h14",
  back: "m11 5-7 7 7 7M4 12h16",
  close: "m6 6 12 12M18 6 6 18",
  copy: "M9 8h11v13H9zM15 5V3H4v13h2",
  download: "M12 3v12m-5-5 5 5 5-5M4 16v4h16v-4",
  film: "M3 4h18v16H3zM7 4v16M17 4v16M3 9h4m-4 6h4m10-6h4m-4 6h4",
  refresh: "M20 5v5h-5M4 19v-5h5M5 9a7.5 7.5 0 0 1 13-4l2 3M4 16l2 3a7.5 7.5 0 0 0 13-4",
  rename: "m14 5 5 5M4 20l5-1L21 7l-4-4L5 15z",
  save: "M4 3h13l4 4v14H3V3zM7 3v6h9V3M7 21v-8h10v8",
  trash: "M3 6h18M8 6V3h8v3M5 6l1 15h12l1-15M10 10v7m4-7v7",
} as const;

/** Decorative artwork; the surrounding control owns the translated name. */
export default function ActionIcon({ name }: { name: keyof typeof paths }) {
  return (
    <svg
      className="actionIcon"
      aria-hidden="true"
      width="18"
      height="18"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.75"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <path d={paths[name]} />
    </svg>
  );
}
