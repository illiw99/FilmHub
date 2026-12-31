import { validWorkspace } from "../features/studio/workspaces";
import { validValues } from "./play-fields";
import { teamRoles, type Film, type Game, type Identity } from "./types";

// A misrouted request may return a successful HTTP response with an unrelated
// payload. Never publish partial data or turn a malformed response into [].
export function validIdentity(me: Identity) {
  return (
    !!me &&
    (me.workspace == null ||
      (Number.isInteger(me.workspace.revision) && validWorkspace(me.workspace))) &&
    (me.staff_access == null ||
      (me.role === "player" &&
        me.mode === "accounts" &&
        (me.staff_access.mode === "upload" || me.staff_access.mode === "analyst") &&
        Number.isInteger(me.staff_access.revision) &&
        Array.isArray(me.staff_access.game_ids) &&
        me.staff_access.game_ids.every((id) => typeof id === "string" && id.length > 0))) &&
    typeof me.username === "string" &&
    ["accounts", "proxy", "development"].includes(me.mode) &&
    (me.role === null
      ? me.mode === "accounts" && me.team_id === null
      : teamRoles.includes(me.role)) &&
    (me.organizations === undefined ||
      (Array.isArray(me.organizations) &&
        me.organizations.every(
          (org) =>
            org &&
            typeof org.id === "string" &&
            !!org.id &&
            typeof org.name === "string" &&
            typeof org.is_admin === "boolean",
        ))) &&
    (me.memberships === undefined ||
      (Array.isArray(me.memberships) &&
        me.memberships.every(
          (entry) =>
            entry &&
            typeof entry.team_id === "string" &&
            entry.team_id.length > 0 &&
            typeof entry.team_name === "string" &&
            (entry.organization_id == null || typeof entry.organization_id === "string") &&
            (entry.organization_name == null || typeof entry.organization_name === "string") &&
            teamRoles.includes(entry.role),
        ))) &&
    (me.default_team_id == null || typeof me.default_team_id === "string") &&
    (me.email === undefined || typeof me.email === "string") &&
    (me.can_edit_stats === undefined || typeof me.can_edit_stats === "boolean") &&
    (me.is_maintainer === undefined || typeof me.is_maintainer === "boolean") &&
    // Only explicit null means an accounts user has no team membership.
    (me.mode !== "accounts" || me.team_id !== undefined) &&
    (me.team_id == null || (typeof me.team_id === "string" && me.team_id.length > 0)) &&
    [
      me.team_name,
      me.user_id,
      me.avatar_version,
      me.first_name,
      me.last_name,
      me.jersey_number,
      me.position,
    ].every((value) => value == null || typeof value === "string")
  );
}

function validItem(item: Film | Game) {
  return (
    !!item &&
    typeof item.id === "string" &&
    typeof item.title === "string" &&
    typeof item.created_at === "string" &&
    typeof item.opponent === "string" &&
    typeof item.notes === "string" &&
    Array.isArray(item.tags) &&
    item.tags.every((tag) => typeof tag === "string")
  );
}

export function validLibrary(films: Film[], games: Game[]) {
  return (
    Array.isArray(films) &&
    Array.isArray(games) &&
    films.every(
      (film) =>
        validItem(film) &&
        typeof film.status === "string" &&
        Number.isInteger(film.position) &&
        Number.isInteger(film.size_bytes) &&
        (film.down === null || Number.isInteger(film.down)) &&
        (film.distance === null || Number.isInteger(film.distance)) &&
        (film.processing_progress === null || Number.isFinite(film.processing_progress)) &&
        (film.pass_outcome === null || typeof film.pass_outcome === "string") &&
        typeof film.processing_error === "string" &&
        (film.game_id === null || typeof film.game_id === "string") &&
        validValues(film.custom_fields) &&
        !!film.scout &&
        typeof film.scout === "object" &&
        !Array.isArray(film.scout) &&
        Object.values(film.scout).every((value) => typeof value === "string") &&
        [film.formation, film.offense_call, film.defense_call, film.result, film.comment].every(
          (value) => typeof value === "string",
        ),
    ) &&
    games.every(
      (game) =>
        validItem(game) &&
        (game.played_on == null || typeof game.played_on === "string") &&
        (game.season == null || typeof game.season === "string") &&
        (game.week == null ||
          (Number.isInteger(game.week) && game.week >= 1 && game.week <= 999)) &&
        (game.home_team == null || typeof game.home_team === "string") &&
        (game.away_team == null || typeof game.away_team === "string") &&
        [game.session_type, game.event, game.participants].every(
          (value) => typeof value === "string",
        ),
    )
  );
}
