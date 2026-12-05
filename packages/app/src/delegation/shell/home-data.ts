import { ENGINE_URL } from "../contracts"
import type { Project, RunAgent, RunSummary } from "../contracts"

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  const response = await fetch(`${ENGINE_URL}${path}`, init).catch((): never => {
    throw new Error("The engine is not reachable. Is it running?")
  })

  if (!response.ok) throw await failure(response)

  return (await response.json()) as T
}

async function failure(response: Response) {
  const body = (await response.json().catch(() => null)) as { detail?: unknown } | null
  const detail = body?.detail

  if (typeof detail === "string" && detail) return new Error(detail)

  return new Error(`Something went wrong (status ${response.status})`)
}

export async function listProjects() {
  const body = await request<{ projects: Project[] }>("/projects")

  return body.projects
}

export async function createProject(name: string, path: string) {
  return request<Project>("/projects", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ name, path }),
  })
}

export async function deleteProject(id: string) {
  return request<{ ok: true }>(`/projects/${encodeURIComponent(id)}`, { method: "DELETE" })
}

export async function listRuns() {
  const body = await request<{ runs: RunSummary[] }>("/runs")

  return body.runs
}

export async function listAgents(runId: string) {
  const body = await request<{ agents: RunAgent[] }>(`/runs/${encodeURIComponent(runId)}/agents`)

  return body.agents
}

export async function stopRun(runId: string) {
  return request<unknown>(`/runs/${encodeURIComponent(runId)}/stop`, { method: "POST" })
}
