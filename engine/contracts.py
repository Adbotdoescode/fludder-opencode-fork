"""FROZEN shared contracts for Delegation Station. Mirrors packages/app/src/delegation/contracts.ts."""
from __future__ import annotations

from typing import Literal, Optional, TypedDict, Union

Role = Literal["delegator", "domain", "subdomain", "worker", "escalation"]
Effort = Literal["low", "medium", "high"]
NodeStatus = Literal["queued", "thinking", "coding", "done", "error"]
RunMode = Literal["live", "replay"]

ENGINE_PORT = 8787


class RunStarted(TypedDict):
    type: Literal["run_started"]
    runId: str
    prompt: str
    startedAt: float


class NodeAdded(TypedDict):
    type: Literal["node_added"]
    id: str
    parentId: Optional[str]
    role: Role
    model: str
    effort: Effort
    title: str
    summary: str


class NodeStatusEvent(TypedDict, total=False):
    type: Literal["node_status"]
    id: str
    status: NodeStatus
    note: str


class Usage(TypedDict):
    type: Literal["usage"]
    id: str
    inputTokens: int
    outputTokens: int
    cacheReadTokens: int
    cacheWriteTokens: int
    tokensPerSec: float


class Water(TypedDict):
    type: Literal["water"]
    totalMl: float
    counterfactualMl: float
    savedMl: float
    costUsd: float
    counterfactualCostUsd: float
    weeklyBudgetMl: float


class Escalation(TypedDict):
    type: Literal["escalation"]
    fromId: str
    toId: str
    reason: str


class Log(TypedDict):
    type: Literal["log"]
    id: str
    text: str


class RunDone(TypedDict):
    type: Literal["run_done"]
    runId: str
    durationMs: float


TreeEvent = Union[RunStarted, NodeAdded, NodeStatusEvent, Usage, Water, Escalation, Log, RunDone]


class CreateRunBody(TypedDict):
    prompt: str
    projectPath: str
    mode: RunMode
