export type SessionType = "match" | "training" | "camp" | "other";
export type Game = {
  id: string; title: string; opponent: string; created_at: string;
  session_type: SessionType; event: string; participants: string;
  played_on: string | null; notes: string; tags: string[];
};
export type Film = {
  id: string; game_id: string | null; position: number; title: string;
  opponent: string; notes: string; size_bytes: number; created_at: string;
  status: "original" | "queued" | "processing" | "ready" | "failed" | "deleting";
  processing_error: string; processing_progress: number | null;
  down: 0 | 1 | 2 | 3 | 4 | null; distance: number | null; formation: string;
  offense_call: string; defense_call: string; result: string; tags: string[]; comment: string;
};
export type Identity = { username: string; role: "coach" | "player"; mode: "development" | "proxy" | "accounts"; email?: string; is_maintainer?: boolean; team_id?: string | null };
