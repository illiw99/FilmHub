const paths = {
  play: "M6 4l13 8-13 8Z",
  flag: "M5 21V4c6-4 9 4 15 0v10c-6 4-9-4-15 0",
  route: "M5 20a2 2 0 1 1 0-4 2 2 0 0 1 0 4Zm2-2h6a3 3 0 0 0 0-6h-2a3 3 0 0 1 0-6h9m-3-3 3 3-3 3",
  target: "M21 12a9 9 0 1 1-18 0 9 9 0 0 1 18 0Zm-5 0a4 4 0 1 1-8 0 4 4 0 0 1 8 0Zm-4-1v2m-1-1h2",
  camera: "M3 7h4l2-3h6l2 3h4v13H3zM16 13a4 4 0 1 1-8 0 4 4 0 1 1 8 0",
  jersey: "M8 3 2 6l2 5 3-1v11h10V10l3 1 2-5-6-3a4 4 0 0 1-8 0Z",
  field: "M3 4h18v16H3zM12 4v16M15 12a3 3 0 1 1-6 0 3 3 0 1 1 6 0M3 9h3v6H3M21 9h-3v6h3",
  person: "M16 8a4 4 0 1 1-8 0 4 4 0 1 1 8 0M4 21v-2a5 5 0 0 1 5-5h6a5 5 0 0 1 5 5v2",
  personAdd:
    "M13 8a4 4 0 1 1-8 0 4 4 0 1 1 8 0M2 21v-2a5 5 0 0 1 5-5h4a5 5 0 0 1 5 5v2M19 6v6m-3-3h6",
  huddle:
    "M12 4m-2.45 0a2.45 2.45 0 1 0 4.9 0a2.45 2.45 0 1 0-4.9 0M16.7 5.3Q19.65 7.4 20.1 11.1M8 10Q12 6.7 16 10M18.93 16m-2.45 0a2.45 2.45 0 1 0 4.9 0a2.45 2.45 0 1 0-4.9 0M15.45 19.42Q12.16 20.93 8.73 19.46M15.73 9.54Q16.59 14.65 11.73 16.46M5.07 16m-2.45 0a2.45 2.45 0 1 0 4.9 0a2.45 2.45 0 1 0-4.9 0M3.85 11.28Q4.19 7.67 7.17 5.44M12.27 16.46Q7.41 14.65 8.27 9.54",
  shield: "m12 2 8 3v6c0 5-4 9-8 11-4-2-8-6-8-11V5zM9 12l2 2 4-5",
  mail: "M3 5h18v14H3ZM3 6l9 7 9-7",
  history: "M3 11a9 9 0 1 1 2 7M3 5v6h6M12 7v5l3 2",
  activity: "M2 12h5l3-9 4 18 3-9h5",
  key: "M14 4a5 5 0 1 1-1 8L5 20H2v-4l8-8a5 5 0 0 1 4-4ZM16 7h.1",
  block: "M22 12a10 10 0 1 1-20 0 10 10 0 1 1 20 0M5 5l14 14",
  enable: "M22 12a10 10 0 1 1-20 0 10 10 0 1 1 20 0M7 12l3 3 7-7",

  tune: "M3 7h3m5 0h10M3 17h10m5 0h3M11 7a2.5 2.5 0 1 1-5 0 2.5 2.5 0 1 1 5 0m7 10a2.5 2.5 0 1 1-5 0 2.5 2.5 0 1 1 5 0",
  bookmark: "M6 4a1 1 0 0 1 1-1h10a1 1 0 0 1 1 1v17l-6-4-6 4Z",
  sort: "M7 20V4m-4 4 4-4 4 4M17 4v16m-4-4 4 4 4-4",
  filter: "M4 5h16l-6.5 7.5V19l-3 1v-7.5L4 5Z",
  search: "M17 10a7 7 0 1 1-14 0 7 7 0 1 1 14 0m-2 5 6 6",
  swap: "M3 8h18l-4-4M21 16H3l4 4",
  move: "M3 19V5h7l2 3h9v4M10 17h11m-4-4 4 4-4 4",
  unavailable: "M10.3 4a2 2 0 0 1 3.4 0l8 14a2 2 0 0 1-1.7 3H4a2 2 0 0 1-1.7-3ZM12 9v5m0 3v.1",
  info: "M22 12a10 10 0 1 0-20 0 10 10 0 1 0 20 0M12 11v5m0-9v.5",
  add: "M12 5v14M5 12h14",
  addToList: "M3 5h15M3 10h10M3 15h7m7-3v9m-4.5-4.5h9",
  star: "m12 3 2.8 5.7 6.2.9-4.5 4.4 1.1 6.2-5.6-3-5.6 3 1.1-6.2L3 9.6l6.2-.9Z",
  up: "M12 20V4m-7 7 7-7 7 7",
  down: "M12 4v16m-7-7 7 7 7-7",
  breakdown: "M3 4h18v16H3zM3 9h18M3 14h18M9 9v11M15 9v11",
  columns: "M3 4h18v16H3zM9 4v16M15 4v16",
  reset: "M4 4v5h5M5 9a8 8 0 1 1-1 5",
  more: "M4 12a1 1 0 1 0 2 0 1 1 0 1 0-2 0m7 0a1 1 0 1 0 2 0 1 1 0 1 0-2 0m7 0a1 1 0 1 0 2 0 1 1 0 1 0-2 0",
  eye: "M2 12Q12 -3 22 12Q12 27 2 12ZM15 12a3 3 0 1 1-6 0 3 3 0 1 1 6 0",
  eyeOff: "M3 3l18 18M9 5q7-2 13 7l-3 3M5 8l-3 4q6 9 14 7m-6-9a3 3 0 0 0 4 4",
  forward: "M4 12h16m-6-6 6 6-6 6",
  sun: "M16.5 12a4.5 4.5 0 1 1-9 0 4.5 4.5 0 1 1 9 0ZM12 2v2m0 16v2M2 12h2m16 0h2M4.93 4.93l1.42 1.42m11.3 11.3 1.42 1.42M4.93 19.07l1.42-1.42m11.3-11.3 1.42-1.42",
  check: "m5 12 4 4L19 6",
  moon: "M20.5 14A9 9 0 0 1 10 3.5 9 9 0 1 0 20.5 14Z",
  back: "m11 5-7 7 7 7M4 12h16",
  close: "m6 6 12 12M18 6 6 18",
  copy: "M9 8h11v13H9zM15 5V3H4v13h2",
  upload: "M4 16v4h16v-4M12 16V4m-5 5 5-5 5 5",
  download: "M12 3v12m-5-5 5 5 5-5M4 16v4h16v-4",
  globe: "M22 12a10 10 0 1 1-20 0 10 10 0 1 1 20 0M2 12h20M12 2c5 5 5 15 0 20-5-5-5-15 0-20",
  chevron: "m6 9 6 6 6-6",
  signOut: "M10 4H4v16h6M9 12h12m-5-5 5 5-5 5",
  team: "M15 20v-2a5 5 0 0 0-5-5H7a5 5 0 0 0-5 5v2M12 7a3.5 3.5 0 1 1-7 0 3.5 3.5 0 1 1 7 0M16 4a3.5 3.5 0 0 1 0 6.5M18 14a5 5 0 0 1 4 5v1",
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
