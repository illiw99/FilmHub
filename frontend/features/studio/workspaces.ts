"use client";
import { createContext, useContext } from "react";
import type { Identity } from "../../lib/types";
import type { FilmLocation } from "../library/film-navigation";

export const roles = ["coach", "analyst", "player"] as const;
export type WorkspaceRole = (typeof roles)[number];
export const toolNames = {
  clips: "Clips",
  breakdown: "Breakdown",
  stats: "Stats",
  comments: "Discussion",
  export: "Export CSV",
  upload: "Add clips",
  videos: "Manage videos",
} as const;
export type Tool = keyof typeof toolNames;
export const tools = Object.keys(toolNames) as Tool[];
export const starts = ["sessions", "clips", "breakdown", "videos"] as const;
export type Start = (typeof starts)[number];
export type Workspace = { start: Start; tools: Tool[] };
export type WorkspaceSettings = { revision: number } & Record<WorkspaceRole, Workspace>;
export type ActiveWorkspace = Workspace & { revision: number };

export function toolOptions(role: WorkspaceRole) {
  return tools.filter((item) => role === "coach" || (item !== "upload" && item !== "videos"));
}
export function canStart(start: Start, enabled: Tool[]) {
  return (
    start === "sessions" ||
    (enabled.includes(start) && (start !== "breakdown" || enabled.includes("clips")))
  );
}
export function validWorkspace(value: Workspace | undefined) {
  return (
    !!value &&
    starts.includes(value.start) &&
    Array.isArray(value.tools) &&
    new Set(value.tools).size === value.tools.length &&
    value.tools.every((item) => tools.includes(item)) &&
    canStart(value.start, value.tools)
  );
}

// Workspace settings customize navigation. Permissions always come from the active identity.
export function resolveWorkspace(identity: Identity | null): Workspace {
  const role = identity?.role;
  const possible = toolOptions(role === "coach" || role === "manager" ? "coach" : "player");
  const config = identity?.workspace;
  const enabled = config ? possible.filter((item) => config.tools.includes(item)) : possible;
  return {
    tools: enabled,
    start: config && canStart(config.start, enabled) ? config.start : "sessions",
  };
}
export const WorkspaceContext = createContext<Workspace>({ start: "sessions", tools });
export const useWorkspace = () => useContext(WorkspaceContext);

export function allowedLocation(next: FilmLocation, workspace: Workspace): FilmLocation {
  if (next.screen === "library") {
    if (!next.view || canStart(next.view, workspace.tools)) return next;
    return { screen: "library", gameId: "", selectedId: null };
  }
  if (
    next.view &&
    next.view !== "data" &&
    next.view !== "clips" &&
    !workspace.tools.includes(next.view)
  )
    return { ...next, view: "clips", group: undefined };
  return next;
}
