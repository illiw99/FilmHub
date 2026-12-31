export type SessionType = "match" | "training" | "camp" | "scout" | "other";
export type Game = {
  id: string;
  title: string;
  opponent: string;
  home_team: string;
  away_team: string;
  created_at: string;
  session_type: SessionType;
  season: string;
  week: number | null;
  event: string;
  participants: string;
  played_on: string | null;
  notes: string;
  tags: string[];
};
export type PassOutcome = "complete" | "incomplete" | "intercepted" | "non_attempt";
export type ScoutData = Partial<
  Record<
    | "unit"
    | "situation"
    | "distance_band"
    | "line_to_gain"
    | "side"
    | "modifier"
    | "quarterback"
    | "receiver"
    | "position"
    | "alignment"
    | "coverage"
    | "blitz"
    | "defense_note"
    | "motion"
    | "assignment",
    string
  >
>;
export type Film = {
  preview_status?: "queued" | "processing" | "ready" | "failed" | "skipped" | null;
  player_links?: Record<string, string>;
  custom_fields?: Record<string, string | boolean | number>;
  scout: ScoutData;
  id: string;
  game_id: string | null;
  position: number;
  title: string;
  opponent: string;
  notes: string;
  size_bytes: number;
  created_at: string;
  status: "original" | "queued" | "processing" | "ready" | "failed" | "deleting";
  processing_error: string;
  processing_progress: number | null;
  down: 0 | 1 | 2 | 3 | 4 | null;
  distance: number | null;
  formation: string;
  offense_call: string;
  defense_call: string;
  result: string;
  pass_outcome: PassOutcome | null;
  tags: string[];
  comment: string;
};
export type PersonalDetails = {
  first_name?: string | null;
  last_name?: string | null;
  jersey_number?: string | null;
  position?: string | null;
};
export const teamRoles = ["player", "coach", "manager"] as const;
export type TeamRole = (typeof teamRoles)[number];
export type Branding = { color?: string | null; logo_version?: string | null };
export type Organization = Branding & { id: string; name: string };
export type ClubTeam = Organization & { organization_id: string; members_can_edit_stats?: boolean };
export type TeamMembership = Branding & {
  members_can_edit_stats?: boolean;
  team_id: string;
  team_name: string;
  role: TeamRole;
  organization_id?: string;
  organization_name?: string;
};
export type StaffScope = { mode: "upload" | "analyst"; game_ids: string[]; revision: number };
export type Identity = PersonalDetails & {
  workspace?: import("../features/studio/workspaces").ActiveWorkspace | null;
  staff_access?: StaffScope | null;
  can_edit_stats?: boolean;
  user_id?: string | null;
  avatar_version?: string | null;
  username: string;
  role: TeamRole | null;
  memberships?: TeamMembership[];
  organizations?: (Organization & { is_admin: boolean })[];
  default_team_id?: string | null;
  mode: "development" | "proxy" | "accounts";
  email?: string;
  is_maintainer?: boolean;
  team_id?: string | null;
  team_name?: string | null;
};
export type PlayPreset = {
  id: string;
  unit: "O" | "D";
  name: string;
  fields: Record<string, string>;
  position: number;
};
