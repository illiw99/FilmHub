"""Role-specific presentation defaults, deliberately separate from authorization."""

from typing import Literal, get_args

from pydantic import BaseModel, Field, model_validator

Tool = Literal["clips", "breakdown", "stats", "comments", "upload", "videos", "export"]
COACH_ONLY = {"upload", "videos"}


class Workspace(BaseModel, extra="forbid"):
    start: Literal["sessions", "clips", "breakdown", "videos"]
    tools: list[Tool] = Field(max_length=len(get_args(Tool)))

    @model_validator(mode="after")
    def visible_start(self):
        if len(set(self.tools)) != len(self.tools):
            raise ValueError("Each tool can only be selected once.")
        if self.start != "sessions" and self.start not in self.tools:
            raise ValueError("The starting view must be visible.")
        if self.start == "breakdown" and "clips" not in self.tools:
            raise ValueError("Starting in Breakdown also requires Clips.")
        return self


class ActiveWorkspace(Workspace):
    revision: int


class Workspaces(BaseModel, extra="forbid"):
    revision: int = Field(strict=True, ge=0)
    coach: Workspace
    analyst: Workspace
    player: Workspace

    @model_validator(mode="after")
    def role_tools(self):
        if any(COACH_ONLY.intersection(group.tools) for group in (self.analyst, self.player)):
            raise ValueError("Only coaches can use upload or video management tools.")
        return self


def team_workspaces(settings: dict | None) -> Workspaces:
    if settings is not None:
        return Workspaces.model_validate(settings)
    tools = list(get_args(Tool))
    shared = [tool for tool in tools if tool not in COACH_ONLY]
    return Workspaces(
        revision=0,
        coach=Workspace(start="sessions", tools=tools),
        analyst=Workspace(start="sessions", tools=shared),
        player=Workspace(start="sessions", tools=shared),
    )


def active_workspace(access) -> ActiveWorkspace | None:
    if not access or (access.role == "player" and access.staff_mode == "upload"):
        return None
    settings = team_workspaces(access.workspace_defaults)
    if access.role in ("manager", "coach"):
        view = settings.coach
    elif access.staff_mode == "analyst":
        view = settings.analyst
    else:
        view = settings.player
    return ActiveWorkspace(revision=settings.revision, start=view.start, tools=view.tools)
