import asyncio
import json
from typing import AsyncIterator

import httpx

from engine import config


class OpencodeClient:
    def __init__(self, url: str = config.OPENCODE_URL, password: str = config.OPENCODE_PASSWORD):
        self.http = httpx.AsyncClient(base_url=url, auth=("opencode", password), timeout=httpx.Timeout(60.0, read=None))

    async def aclose(self) -> None:
        await self.http.aclose()

    async def list_models(self, directory: str) -> list[dict]:
        resp = await self.http.get("/api/model", params={"location[directory]": directory})
        resp.raise_for_status()
        return resp.json()["data"]

    async def resolve_models(self, directory: str, provider: str) -> dict[str, dict]:
        if provider == "anthropic":
            variants = ["low", "medium", "high"]
            return {
                "opus": {"providerID": "anthropic", "id": "claude-opus-5-5", "variants": variants},
                "haiku": {"providerID": "anthropic", "id": "claude-haiku-5-5", "variants": variants},
                "fable": {"providerID": "anthropic", "id": "claude-fable-5-2", "variants": variants},
            }

        # The only bounded wait: Claude Code's model probe fills the list asynchronously after server start.
        models: list[dict] = []
        for _ in range(10):
            listed = await self.list_models(directory)
            models = [m for m in listed if m["providerID"] == provider and m.get("enabled") is not False]
            if models:
                break
            await asyncio.sleep(3)
        models.sort(key=lambda m: m.get("status") == "deprecated")

        def find(key: str) -> dict | None:
            return next(
                (m for m in models if key in m["id"].lower() or key in (m.get("name") or "").lower()),
                None,
            )

        def ref(m: dict) -> dict:
            return {
                "providerID": m["providerID"],
                "id": m["id"],
                "variants": [v["id"] for v in (m.get("variants") or [])],
            }

        opus = find("opus")
        if opus is None:
            ids = [m["id"] for m in models]
            raise RuntimeError(f"no opus model for provider {provider}; found {ids}")
        haiku = find("haiku")
        fable = find("fable")
        return {
            "opus": ref(opus),
            "haiku": ref(haiku) if haiku else ref(opus),
            "fable": ref(fable) if fable else ref(opus),
        }

    async def create_session(self, directory: str, title: str, ref: dict, effort: str) -> str:
        model = {"providerID": ref["providerID"], "id": ref["id"]}
        if effort in ref["variants"]:
            model["variant"] = effort
        resp = await self.http.post(
            "/api/session",
            json={"title": title, "agent": "build", "location": {"directory": directory}, "model": model},
        )
        if resp.status_code >= 400:
            raise RuntimeError(f"create_session {resp.status_code}: {resp.text[:300]}")
        return resp.json()["data"]["id"]

    async def prompt(self, session_id: str, text: str) -> None:
        resp = await self.http.post(f"/api/session/{session_id}/prompt", json={"text": text})
        resp.raise_for_status()

    async def interrupt(self, session_id: str) -> bool:
        resp = await self.http.post(f"/api/session/{session_id}/interrupt")
        if resp.status_code >= 400:
            return False
        return bool(resp.json().get("interrupted"))

    async def active_sessions(self) -> list[str]:
        resp = await self.http.get("/api/session/active")
        resp.raise_for_status()
        return list((resp.json().get("data") or {}).keys())

    async def final_text(self, session_id: str) -> str:
        resp = await self.http.get(
            f"/api/session/{session_id}/message",
            params={"order": "desc", "type": "assistant", "limit": 1},
        )
        resp.raise_for_status()
        data = resp.json()["data"]
        if not data:
            return ""
        return "".join(item["text"] for item in data[0]["content"] if item["type"] == "text")

    async def events(self) -> AsyncIterator[dict]:
        async with self.http.stream(
            "GET", "/api/event", headers={"accept": "text/event-stream"}, timeout=httpx.Timeout(None)
        ) as r:
            buffer: list[str] = []
            async for line in r.aiter_lines():
                if line.startswith("data:"):
                    buffer.append(line[len("data:"):].removeprefix(" "))
                    continue
                if line != "" or not buffer:
                    continue
                payload = "\n".join(buffer)
                buffer = []
                try:
                    event = json.loads(payload)
                except json.JSONDecodeError:
                    continue
                yield event
