"""Delegation Station — SHARED CONTRACTS (frozen). Mirrors packages/app/src/delegation/contracts.ts."""
from __future__ import annotations

from typing import Literal, Optional, TypedDict, Union

ENGINE_PORT = 8787

RunMode = Literal["live", "replay"]
NodeRole = Literal["delegator", "domain", "subdomain", "worker", "escalation"]
Effort = Literal["low", "medium", "high"]
NodeStatus = Literal["queued", "thinking", "coding", "done", "error"]


class CreateRunBody(TypedDict):
    prompt: str
    projectPath: str
    mode: RunMode


class CreateRunResponse(TypedDict):
    runId: str


class RunStartedEvent(TypedDict):
    type: Literal["run_started"]
    runId: str
    prompt: str
    startedAt: float  # epoch ms


class NodeAddedEvent(TypedDict):
    type: Literal["node_added"]
    id: str
    parentId: Optional[str]
    role: NodeRole
    model: str
    effort: Effort
    title: str
    summary: str  # hover-card text, e.g. "Domain 1: Backend, Rust core and Python bindings"


class _NodeStatusBase(TypedDict):
    type: Literal["node_status"]
    id: str
    status: NodeStatus


class NodeStatusEvent(_NodeStatusBase, total=False):
    note: str


class UsageEvent(TypedDict):
    type: Literal["usage"]
    id: str
    inputTokens: int  # cumulative per node
    outputTokens: int
    cacheReadTokens: int
    cacheWriteTokens: int
    tokensPerSec: float  # recent rate, drives rain intensity


class WaterEvent(TypedDict):
    type: Literal["water"]
    totalMl: float
    counterfactualMl: float
    savedMl: float
    costUsd: float
    counterfactualCostUsd: float
    weeklyBudgetMl: float


class EscalationEvent(TypedDict):
    type: Literal["escalation"]
    fromId: str
    toId: str
    reason: str


class LogEvent(TypedDict):
    type: Literal["log"]
    id: str
    text: str


class RunDoneEvent(TypedDict):
    type: Literal["run_done"]
    runId: str
    durationMs: int


TreeEvent = Union[
    RunStartedEvent,
    NodeAddedEvent,
    NodeStatusEvent,
    UsageEvent,
    WaterEvent,
    EscalationEvent,
    LogEvent,
    RunDoneEvent,
]

# Endpoints (http://localhost:8787, CORS open to the web dev origin):
#   POST /runs                 CreateRunBody -> CreateRunResponse
#   GET  /runs/{runId}/events  SSE; each `data:` line is one JSON TreeEvent
#   GET  /runs/demo/events     replays fixtures/demo-run.jsonl at 3x speed
#   GET  /water/constants      water + price constants and their sources (shape: WaterConstants in contracts.ts)
#
# Fixture line format (fixtures/*.jsonl): {"t": <ms since run start>, "event": <TreeEvent>}
