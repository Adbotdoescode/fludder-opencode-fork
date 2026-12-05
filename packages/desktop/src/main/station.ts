// Why we start our own opencode on :4096 instead of using the desktop's managed sidecar: the sidecar's
// URL and password are generated per launch and can change on reconnect, while the engine needs a
// stable OPENCODE_URL and OPENCODE_PASSWORD. Both servers read the same opencode config, so the
// claude-agent provider (the owner's Claude Code login) is available either way.
import { app } from "electron"
import { spawn, spawnSync, type ChildProcess } from "node:child_process"
import { existsSync, mkdirSync, openSync } from "node:fs"
import net from "node:net"
import os from "node:os"
import path from "node:path"

const children: ChildProcess[] = []

export function startStation() {
  app.on("will-quit", stopChildren)
  process.on("exit", stopChildren)

  const repo = process.env.DELEGATION_STATION_REPO || import.meta.env.DELEGATION_STATION_REPO
  if (!repo || !existsSync(path.join(repo, "engine"))) {
    console.warn("[station] repo not found", repo)
    return
  }
  void run(repo)
}

async function run(repo: string) {
  const home = os.homedir()
  const PATH = [
    path.join(home, ".local/bin"),
    path.join(home, ".bun/bin"),
    "/opt/homebrew/bin",
    "/usr/local/bin",
    path.join(home, ".opencode/bin"),
    process.env.PATH ?? "",
    "/usr/bin",
    "/bin",
    "/usr/sbin",
    "/sbin",
  ]
    .filter(Boolean)
    .join(":")
  const password = process.env.OPENCODE_PASSWORD ?? "station"
  const baseEnv = {
    ...Object.fromEntries(Object.entries(process.env).filter(([key]) => !key.startsWith("ELECTRON_"))),
    PATH,
  }
  const logDir = path.join(repo, "logs")
  mkdirSync(logDir, { recursive: true })

  if (await listening(4096)) {
    console.log("[station] opencode already listening on :4096, reusing it")
  } else {
    console.log("[station] starting opencode on :4096")
    const bun = firstExisting([path.join(home, ".bun/bin/bun"), "/opt/homebrew/bin/bun", "/usr/local/bin/bun"], "bun")
    spawnChild("desktop-opencode", repo, logDir, bun, ["run", "dev", "serve", "--hostname", "127.0.0.1", "--port", "4096"], {
      ...baseEnv,
      OPENCODE_PASSWORD: password,
    })
  }

  if (await listening(8787)) {
    console.log("[station] engine already listening on :8787, reusing it")
    return
  }

  const out = openSync(path.join(logDir, "desktop-engine.log"), "a")
  const venvPython = path.join(repo, "engine", ".venv", "bin", "python")
  if (!existsSync(venvPython)) {
    console.log("[station] creating engine venv")
    const python = firstExisting(
      [
        "/opt/homebrew/bin/python3",
        "/Library/Frameworks/Python.framework/Versions/Current/bin/python3",
        "/usr/local/bin/python3",
        "/usr/bin/python3",
      ],
      "python3",
    )
    const venv = spawnSync(python, ["-m", "venv", path.join(repo, "engine", ".venv")], {
      cwd: repo,
      env: baseEnv,
      stdio: ["ignore", out, out],
    })
    const pip =
      venv.status === 0
        ? spawnSync(venvPython, ["-m", "pip", "install", "-q", "-r", path.join(repo, "engine", "requirements.txt")], {
            cwd: repo,
            env: baseEnv,
            stdio: ["ignore", out, out],
          })
        : venv
    if (pip.status !== 0) {
      console.warn("[station] engine venv setup failed, skipping engine (see logs/desktop-engine.log)")
      return
    }
  }

  console.log("[station] starting engine on :8787")
  spawnChild("desktop-engine", repo, logDir, venvPython, ["-m", "engine"], {
    ...baseEnv,
    OPENCODE_URL: process.env.OPENCODE_URL ?? "http://127.0.0.1:4096",
    OPENCODE_PASSWORD: process.env.OPENCODE_PASSWORD ?? password,
    OPENCODE_PROVIDER: process.env.OPENCODE_PROVIDER ?? "claude-agent",
  })
}

function spawnChild(name: string, repo: string, logDir: string, command: string, args: string[], env: NodeJS.ProcessEnv) {
  const out = openSync(path.join(logDir, `${name}.log`), "a")
  const child = spawn(command, args, { cwd: repo, env, detached: true, stdio: ["ignore", out, out] })
  child.on("error", (error) => console.warn("[station] failed to start", name, error.message))
  children.push(child)
}

function listening(port: number) {
  return new Promise<boolean>((resolve) => {
    const socket = net.connect({ host: "127.0.0.1", port })
    socket.setTimeout(600)
    socket.once("connect", () => {
      socket.destroy()
      resolve(true)
    })
    socket.once("error", () => {
      socket.destroy()
      resolve(false)
    })
    socket.once("timeout", () => {
      socket.destroy()
      resolve(false)
    })
  })
}

function firstExisting(candidates: string[], fallback: string) {
  return candidates.find((candidate) => existsSync(candidate)) ?? fallback
}

function stopChildren() {
  for (const child of children.splice(0)) {
    if (!child.pid || child.exitCode !== null) continue
    try {
      process.kill(-child.pid, "SIGTERM")
    } catch {
      child.kill("SIGTERM")
    }
  }
}
