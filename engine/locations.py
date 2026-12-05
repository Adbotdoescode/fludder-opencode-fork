"""Any location: turn a typed place into a 3D background.

One job = one Nominatim lookup, one Overpass request, one agent session. The raw answers are cached under
engine/data/locations/<id>/ next to the compact scene the app builds its geometry from (scene.json; the shape is
documented in packages/app/src/delegation/scene/location-scene.ts). Map data (c) OpenStreetMap contributors, ODbL.
"""

import asyncio
import hashlib
import json
import math
import re
import shutil
import sys
import time
import uuid
from collections import Counter
from collections.abc import AsyncIterator

import httpx
from fastapi import APIRouter, HTTPException
from fastapi.responses import StreamingResponse
from pydantic import BaseModel

from engine import config, store, water
from engine.opencode_client import OpencodeClient

LOCATIONS_DIR = store.DATA_DIR / "locations"
EXAMPLE_ID = "iroquois-ridge"
ATTRIBUTION = "Map data (c) OpenStreetMap contributors, ODbL"

Pt = tuple[float, float]


class LocationError(Exception):
    """A failure the user can act on; its text is shown as is."""


# ---------------------------------------------------------------------------------------------------------------
# jobs and progress
# ---------------------------------------------------------------------------------------------------------------


class Job:
    def __init__(self, job_id: str, query: str):
        self.id = job_id
        self.query = query
        self.events: list[dict] = []
        self.subscribers: set[asyncio.Queue] = set()
        self.task: asyncio.Task | None = None
        self.client: OpencodeClient | None = None
        self.session: str | None = None

    def emit(self, stage: str, label: str = "", **extra) -> None:
        event = {"stage": stage, "label": label, **extra}
        self.events.append(event)
        for q in self.subscribers:
            q.put_nowait(event)

    async def stream(self) -> AsyncIterator[dict | None]:
        q: asyncio.Queue = asyncio.Queue()
        # No await between the snapshot and the subscription: no event is lost or duplicated.
        snapshot = list(self.events)
        self.subscribers.add(q)
        try:
            for event in snapshot:
                yield event
                if event["stage"] in ("done", "error"):
                    return
            while True:
                try:
                    event = await asyncio.wait_for(q.get(), config.HEARTBEAT_SECONDS)
                except asyncio.TimeoutError:
                    yield None
                    continue
                yield event
                if event["stage"] in ("done", "error"):
                    return
        finally:
            self.subscribers.discard(q)


JOBS: dict[str, Job] = {}


def slugify(text: str) -> str:
    return re.sub(r"[^a-z0-9]+", "-", text.lower()).strip("-")[:40] or "place"


def start_job(query: str) -> Job:
    job = Job(f"{slugify(query)}-{uuid.uuid4().hex[:4]}", query)
    JOBS[job.id] = job
    job.task = asyncio.create_task(build(job))
    return job


async def cancel_job(job: Job) -> None:
    if job.task is None or job.task.done():
        return
    job.task.cancel()
    if job.client is not None and job.session is not None:
        try:
            await job.client.interrupt(job.session)
        except httpx.HTTPError:
            pass
    job.emit("error", message="Cancelled")


async def build(job: Job) -> None:
    directory = LOCATIONS_DIR / job.id
    try:
        directory.mkdir(parents=True, exist_ok=True)
        headers = {"User-Agent": config.LOCATION_USER_AGENT, "Accept-Language": "en"}
        async with httpx.AsyncClient(headers=headers, timeout=httpx.Timeout(8.0, read=90.0)) as http:
            job.emit("geocoding", f'Looking up "{job.query}"')
            place = await geocode(http, job.query)
            (directory / "geocode.json").write_text(json.dumps(place, indent=2))
            job.emit("fetching", f"Fetching buildings, roads and parks around {place['name']}")
            raw = await fetch_osm(http, place["lat"], place["lon"])
            (directory / "osm.json").write_text(json.dumps(raw))
        feats = await asyncio.to_thread(parse_osm, raw.get("elements") or [], place, data_extent(raw))
        if not feats["buildings"] and not feats["roads"]:
            raise LocationError("OpenStreetMap has nothing mapped around that place")
        count = len(feats["buildings"])
        job.emit("agent", f"Asking your agent to pick the hero building and style {count} buildings")
        candidates = hero_candidates(feats, place)
        style, usage, reply = await ask_agent(job, style_prompt(place, feats, candidates))
        (directory / "agent.json").write_text(json.dumps({"reply": reply, "style": style, "usage": usage}, indent=2))
        job.emit("building", "Building the map" if style else "The agent did not answer, building with default styling")
        scene, meta = await asyncio.to_thread(compose, job, place, feats, candidates, style, usage)
        (directory / "scene.json").write_text(json.dumps(scene, separators=(",", ":")))
        (directory / "meta.json").write_text(json.dumps(meta, indent=2))
        job.emit("done", "Ready", location=meta)
    except asyncio.CancelledError:
        shutil.rmtree(directory, ignore_errors=True)
        raise
    except LocationError as e:
        shutil.rmtree(directory, ignore_errors=True)
        job.emit("error", message=str(e))
    except Exception as e:  # anything else still has to reach the UI as a failed job
        shutil.rmtree(directory, ignore_errors=True)
        job.emit("error", message=f"The build failed: {type(e).__name__}: {str(e)[:160]}")


# ---------------------------------------------------------------------------------------------------------------
# OpenStreetMap: one geocode, one Overpass request
# ---------------------------------------------------------------------------------------------------------------

LATLON = re.compile(r"^\s*(-?\d{1,2}(?:\.\d+)?)\s*[,; ]\s*(-?\d{1,3}(?:\.\d+)?)\s*$")


async def geocode(http: httpx.AsyncClient, query: str) -> dict:
    match = LATLON.match(query)
    if match and abs(float(match[1])) <= 90 and abs(float(match[2])) <= 180:
        lat, lon = float(match[1]), float(match[2])
        return {"lat": lat, "lon": lon, "name": f"{lat:.4f}, {lon:.4f}", "address": "", "osmType": None, "osmId": None, "kind": "coordinates"}
    try:
        resp = await http.get(config.NOMINATIM_URL, params={"q": query, "format": "jsonv2", "limit": 1, "extratags": 1})
    except httpx.HTTPError as e:
        raise LocationError(f"The place lookup did not answer ({type(e).__name__}). Check the internet connection.")
    if resp.status_code >= 400:
        raise LocationError(f"The place lookup refused the request (HTTP {resp.status_code}). Try again in a minute.")
    results = resp.json()
    if not results:
        raise LocationError(f'No place found for "{query}". Try adding the city or country.')
    top = results[0]
    return {
        "lat": float(top["lat"]),
        "lon": float(top["lon"]),
        "name": top.get("name") or top.get("display_name", query).split(",")[0],
        "address": top.get("display_name", ""),
        "osmType": top.get("osm_type"),
        "osmId": top.get("osm_id"),
        "kind": f"{top.get('category')}={top.get('type')}",
    }


def overpass_query(lat: float, lon: float) -> str:
    near = f"(around:{config.LOCATION_BUILD_RADIUS},{lat:.6f},{lon:.6f})"
    wide = f"(around:{config.LOCATION_CONTEXT_RADIUS},{lat:.6f},{lon:.6f})"
    reach = config.LOCATION_CONTEXT_RADIUS + 80
    dlat = reach / 110540.0
    dlon = reach / (111320.0 * math.cos(math.radians(lat)))
    box = f"{lat - dlat:.6f},{lon - dlon:.6f},{lat + dlat:.6f},{lon + dlon:.6f}"
    # Ways come with their whole outline. Relations (lakes, big parks) can be enormous, so their geometry is cut
    # to the map's box and stitched back together in parse_osm.
    return f"""[out:json][timeout:50];
(
  way["building"]{near};
  way["building:part"]{near};
  way["highway"]{wide};
  way["railway"~"^(rail|light_rail|tram)$"]{wide};
  way["waterway"~"^(river|stream|canal)$"]{wide};
  way["leisure"~"^(park|garden|playground|pitch|track|golf_course|swimming_pool|dog_park|nature_reserve)$"]{wide};
  way["landuse"~"^(grass|forest|meadow|recreation_ground|village_green|cemetery|farmland|orchard|allotments|basin|reservoir)$"]{wide};
  way["natural"~"^(water|wood|scrub|grassland|heath|beach|sand|wetland)$"]{wide};
  way["amenity"~"^(parking|school|university|college)$"]{wide};
  node["natural"="tree"]{near};
);
out geom qt;
(
  relation["type"="multipolygon"]["building"]{near};
  relation["type"="multipolygon"]["natural"~"^(water|wood|scrub)$"]{wide};
  relation["type"="multipolygon"]["leisure"~"^(park|garden|nature_reserve|golf_course)$"]{wide};
  relation["type"="multipolygon"]["landuse"~"^(grass|forest|meadow|recreation_ground|cemetery)$"]{wide};
  relation["type"="multipolygon"]["amenity"~"^(school|university|college)$"]{wide};
);
out geom({box}) qt;
"""


async def fetch_osm(http: httpx.AsyncClient, lat: float, lon: float) -> dict:
    query = overpass_query(lat, lon)
    problem = ""
    # The same single query goes to each public server in turn until one answers; they fail one at a time.
    for url in config.OVERPASS_URLS:
        try:
            resp = await http.post(url, data={"data": query})
        except httpx.HTTPError as e:
            problem = type(e).__name__
            continue
        # a broken or overloaded server may still say 200: with an HTML error page, or with JSON that carries
        # a "remark" about the query having been cut short
        if resp.status_code != 200 or not resp.headers.get("content-type", "").startswith("application/json"):
            problem = f"HTTP {resp.status_code}"
            continue
        data = resp.json()
        if "error" in str(data.get("remark", "")).lower():
            problem = "query ran out of time"
            continue
        return data
    return await fetch_osm_api(http, lat, lon, problem)


async def fetch_osm_api(http: httpx.AsyncClient, lat: float, lon: float, problem: str) -> dict:
    """Last resort when every Overpass server is down: the main OpenStreetMap API serves a plain box of data.
    It caps a request at 50,000 nodes, so the box only covers the building radius; the outer ring of roads is lost."""
    reach = config.LOCATION_BUILD_RADIUS + 50
    dlat = reach / 110540.0
    dlon = reach / (111320.0 * math.cos(math.radians(lat)))
    try:
        resp = await http.get(config.OSM_MAP_URL, params={"bbox": f"{lon - dlon:.6f},{lat - dlat:.6f},{lon + dlon:.6f},{lat + dlat:.6f}"})
    except httpx.HTTPError as e:
        raise LocationError(f"The OpenStreetMap servers are busy ({problem}; {type(e).__name__}). Try again in a minute.")
    if resp.status_code != 200:
        raise LocationError(f"The OpenStreetMap servers are busy ({problem}; HTTP {resp.status_code}). Try again in a minute.")
    return {"source": "osm-api", "elements": with_geometry(resp.json().get("elements") or [])}


def data_extent(raw: dict) -> float:
    """Half the side of the box the data was cut to; shorelines that leave the map end about there."""
    return config.LOCATION_BUILD_RADIUS + 50.0 if raw.get("source") == "osm-api" else config.LOCATION_CONTEXT_RADIUS + 80.0


def with_geometry(elements: list[dict]) -> list[dict]:
    """Reshapes OSM API output (ways as lists of node ids) into what Overpass's `out geom` gives."""
    nodes = {e["id"]: {"lat": e["lat"], "lon": e["lon"]} for e in elements if e["type"] == "node"}
    ways = {e["id"]: {**e, "geometry": [nodes.get(ref) for ref in e.get("nodes") or []]} for e in elements if e["type"] == "way" and e.get("tags")}
    bare = {e["id"]: [nodes.get(ref) for ref in e.get("nodes") or []] for e in elements if e["type"] == "way" and not e.get("tags")}
    relations = [
        {
            **e,
            "members": [
                {"type": "way", "role": m.get("role", ""), "geometry": ways[m["ref"]]["geometry"] if m["ref"] in ways else bare.get(m["ref"]) or []}
                for m in e.get("members") or []
                if m.get("type") == "way"
            ],
        }
        for e in elements
        if e["type"] == "relation" and (e.get("tags") or {}).get("type") == "multipolygon"
    ]
    return [*(e for e in elements if e["type"] == "node" and e.get("tags")), *ways.values(), *relations]


# ---------------------------------------------------------------------------------------------------------------
# geometry helpers (metres, x east, y north)
# ---------------------------------------------------------------------------------------------------------------


def signed_area(ring: list[Pt]) -> float:
    return sum(p[0] * q[1] - q[0] * p[1] for p, q in zip(ring, ring[1:] + ring[:1])) / 2


def centroid(ring: list[Pt]) -> Pt:
    area = signed_area(ring)
    if abs(area) < 1e-6:
        return (sum(p[0] for p in ring) / len(ring), sum(p[1] for p in ring) / len(ring))
    cx = sum((p[0] + q[0]) * (p[0] * q[1] - q[0] * p[1]) for p, q in zip(ring, ring[1:] + ring[:1])) / (6 * area)
    cy = sum((p[1] + q[1]) * (p[0] * q[1] - q[0] * p[1]) for p, q in zip(ring, ring[1:] + ring[:1])) / (6 * area)
    return (cx, cy)


def inside(point: Pt, ring: list[Pt]) -> bool:
    x, y = point
    hit = False
    j = len(ring) - 1
    for i in range(len(ring)):
        xi, yi = ring[i]
        xj, yj = ring[j]
        if (yi > y) != (yj > y) and x < (xj - xi) * (y - yi) / (yj - yi) + xi:
            hit = not hit
        j = i
    return hit


def clean_ring(points: list[Pt]) -> list[Pt] | None:
    ring: list[Pt] = []
    for p in points:
        if not ring or math.hypot(p[0] - ring[-1][0], p[1] - ring[-1][1]) > 0.05:
            ring.append(p)
    if len(ring) > 1 and math.hypot(ring[0][0] - ring[-1][0], ring[0][1] - ring[-1][1]) <= 0.05:
        ring.pop()
    return ring if len(ring) >= 3 else None


def bounds(ring: list[Pt]) -> tuple[float, float, float, float]:
    return (min(p[0] for p in ring), min(p[1] for p in ring), max(p[0] for p in ring), max(p[1] for p in ring))


def stitch(runs: list[list[Pt]]) -> tuple[list[list[Pt]], list[list[Pt]]]:
    """Joins way fragments that share end points. Returns (closed rings, chains that stayed open)."""
    near = lambda a, b: abs(a[0] - b[0]) < 0.05 and abs(a[1] - b[1]) < 0.05
    pending = [run for run in runs if len(run) >= 2]
    closed: list[list[Pt]] = []
    left: list[list[Pt]] = []
    while pending:
        chain = pending.pop()
        grew = True
        while grew and not (len(chain) >= 4 and near(chain[0], chain[-1])):
            grew = False
            for i, run in enumerate(pending):
                if near(chain[-1], run[0]):
                    chain = chain + run[1:]
                elif near(chain[-1], run[-1]):
                    chain = chain + run[::-1][1:]
                elif near(chain[0], run[-1]):
                    chain = run[:-1] + chain
                elif near(chain[0], run[0]):
                    chain = run[::-1][:-1] + chain
                else:
                    continue
                pending.pop(i)
                grew = True
                break
        (closed if len(chain) >= 4 and near(chain[0], chain[-1]) else left).append(chain)
    return closed, left


def close_fragment(chain: list[Pt], land: list[Pt], extent: float) -> list[Pt] | None:
    """A shoreline cut by the map's box: closes it around whichever side has (almost) no buildings on it."""
    edge = extent * 0.85
    a, b = chain[0], chain[-1]
    if max(abs(a[0]), abs(a[1])) < edge or max(abs(b[0]), abs(b[1])) < edge:
        return None
    rho = config.LOCATION_CONTEXT_RADIUS * 1.7
    from_angle = math.atan2(b[1], b[0])
    to_angle = math.atan2(a[1], a[0])

    def around(direction: int) -> list[Pt]:
        sweep = (to_angle - from_angle) * direction % (2 * math.pi)
        steps = max(2, round(sweep / 0.26))
        return [(rho * math.cos(from_angle + direction * sweep * k / steps), rho * math.sin(from_angle + direction * sweep * k / steps)) for k in range(steps + 1)]

    options = [chain + around(1), chain + around(-1)]
    counts = [sum(1 for p in land if inside(p, ring)) for ring in options]
    pick = 0 if counts[0] <= counts[1] else 1
    if counts[pick] > 2 + 0.2 * counts[1 - pick]:
        return None
    return clean_ring(options[pick])


# ---------------------------------------------------------------------------------------------------------------
# OSM elements -> typed features
# ---------------------------------------------------------------------------------------------------------------

MAJOR_ROADS = {"motorway": 7.5, "trunk": 7.0, "primary": 6.5, "secondary": 5.5, "tertiary": 4.5}
MINOR_ROADS = {"residential": 3.6, "unclassified": 3.6, "living_street": 3.0, "road": 3.4, "busway": 3.4}
PATHS = {"footway": 1.0, "path": 1.0, "cycleway": 1.2, "pedestrian": 2.4, "steps": 1.0, "bridleway": 1.0, "track": 1.4}

PARK = {"park", "garden", "playground", "dog_park", "nature_reserve", "golf_course", "grass", "meadow", "recreation_ground", "village_green", "cemetery", "grassland", "heath", "wetland"}


def area_kind(tags: dict) -> str | None:
    leisure, landuse, natural, amenity = tags.get("leisure"), tags.get("landuse"), tags.get("natural"), tags.get("amenity")
    if natural == "water" or landuse in ("basin", "reservoir") or leisure == "swimming_pool":
        return "water"
    if leisure in ("pitch", "track"):
        return "pitch"
    if amenity == "parking":
        return None if tags.get("parking") in ("underground", "multi-storey") else "parking"
    if natural in ("wood", "scrub") or landuse == "forest":
        return "wood"
    if natural in ("beach", "sand"):
        return "sand"
    if leisure in PARK or landuse in PARK or natural in PARK:
        return "park"
    if landuse in ("farmland", "orchard", "allotments"):
        return "farm"
    if amenity in ("school", "university", "college"):
        return "grounds"
    if tags.get("highway") == "pedestrian" and tags.get("area") == "yes":
        return "plaza"
    return None


def road_kind(tags: dict) -> tuple[str, float] | None:
    if tags.get("tunnel") in ("yes", "building_passage") or tags.get("indoor") == "yes" or tags.get("area") == "yes":
        return None
    if tags.get("waterway"):
        return ("stream", {"river": 9.0, "canal": 5.0, "stream": 1.6}[tags["waterway"]]) if tags["waterway"] in ("river", "canal", "stream") else None
    if tags.get("railway"):
        return ("rail", 1.7) if tags["railway"] in ("rail", "light_rail", "tram") else None
    highway = tags.get("highway", "")
    base = highway.removesuffix("_link")
    lanes = number(tags.get("lanes"))
    if base in MAJOR_ROADS:
        half = 3.4 if highway.endswith("_link") else MAJOR_ROADS[base]
        return ("major", max(half, min(12.0, lanes * 1.7)) if lanes else half)
    if highway in MINOR_ROADS:
        return ("minor", MINOR_ROADS[highway])
    if highway == "service":
        return None if tags.get("service") == "parking_aisle" else ("service", 2.1)
    if highway in PATHS:
        return None if tags.get("footway") in ("sidewalk", "crossing") else ("path", PATHS[highway])
    return None


def number(value) -> float | None:
    match = re.match(r"\s*(-?\d+(?:[.,]\d+)?)", str(value)) if value is not None else None
    return float(match[1].replace(",", ".")) if match else None


def length_m(value) -> float | None:
    n = number(value)
    if n is None:
        return None
    return n * 0.3048 if re.search(r"ft|feet|'", str(value)) else n


def clip_line(points: list[Pt], half: float) -> list[list[Pt]]:
    runs: list[list[Pt]] = [[]]
    for p in points:
        if abs(p[0]) > half or abs(p[1]) > half:
            runs.append([])
            continue
        if runs[-1] and math.hypot(p[0] - runs[-1][-1][0], p[1] - runs[-1][-1][1]) < 0.5:
            continue
        runs[-1].append(p)
    return [run for run in runs if len(run) >= 2]


def parse_osm(elements: list[dict], place: dict, extent: float) -> dict:
    """Projects everything to metres around the geocoded point and sorts it into buildings, roads, areas and trees."""
    lat0, lon0 = place["lat"], place["lon"]
    k = math.cos(math.radians(lat0))
    project = lambda g: ((g["lon"] - lon0) * k * 111320.0, (g["lat"] - lat0) * 110540.0)
    half = float(config.LOCATION_CONTEXT_RADIUS)
    buildings: list[dict] = []
    parts: list[dict] = []
    roads: list[dict] = []
    areas: list[dict] = []
    trees: list[Pt] = []
    shores: list[tuple[str, list[Pt]]] = []

    def add_shape(osm_id: str, tags: dict, ring: list[Pt], holes: list[list[Pt]]) -> None:
        if abs(signed_area(ring)) < 8:
            return
        shape = {"id": osm_id, "tags": tags, "ring": ring, "holes": holes, "area": abs(signed_area(ring)), "c": centroid(ring), "box": bounds(ring)}
        if tags.get("building:part", "no") != "no":
            return parts.append(shape)
        if tags.get("building", "no") != "no":
            # footbridges and tunnels tagged as buildings would stand on the map as solid slabs
            if tags.get("location") != "underground" and tags["building"] not in ("bridge", "tunnel"):
                buildings.append(shape)
            return
        kind = area_kind(tags)
        if kind:
            areas.append({**shape, "kind": kind})

    for el in elements:
        tags = el.get("tags") or {}
        if el["type"] == "node":
            if tags.get("natural") == "tree":
                trees.append(project(el))
            continue
        if el["type"] == "way":
            geometry = el.get("geometry") or []
            points = [project(g) for g in geometry if g]
            nodes = el.get("nodes") or []
            is_area = len(points) >= 4 and len(nodes) >= 4 and nodes[0] == nodes[-1] and len(points) == len(geometry)
            wants_line = ("highway" in tags or "railway" in tags or "waterway" in tags) and "building" not in tags and tags.get("area") != "yes"
            if wants_line:
                kind = road_kind(tags)
                if kind:
                    roads.extend({"k": kind[0], "w": kind[1], "p": run} for run in clip_line(points, half))
                continue
            ring = clean_ring(points) if is_area else None
            if ring:
                add_shape(f"w{el['id']}", tags, ring, [])
            continue
        if el["type"] != "relation" or tags.get("type") != "multipolygon":
            continue
        members = [m for m in el.get("members") or [] if m.get("type") == "way"]
        runs: dict[str, list[list[Pt]]] = {"outer": [], "inner": []}
        for member in members:
            run: list[Pt] = []
            for g in [*(member.get("geometry") or []), None]:
                if g:
                    run.append(project(g))
                    continue
                if len(run) >= 2:
                    runs["inner" if member.get("role") == "inner" else "outer"].append(run)
                run = []
        outers, open_chains = stitch(runs["outer"])
        inners = [ring for ring in (clean_ring(r) for r in stitch(runs["inner"])[0]) if ring]
        kind = area_kind(tags)
        for i, raw_ring in enumerate(outers):
            ring = clean_ring(raw_ring)
            if not ring:
                continue
            holes = [h for h in inners if inside(h[0], ring)] if "building" in tags else []
            add_shape(f"r{el['id']}" if i == 0 else f"r{el['id']}_{i}", tags, ring, holes)
        if kind in ("water", "park", "wood"):
            shores.extend((kind, chain) for chain in open_chains if len(chain) >= 2)

    land = [b["c"] for b in buildings]
    for kind, chain in shores:
        ring = close_fragment(chain, land, extent)
        if ring:
            areas.append({"id": "shore", "tags": {}, "ring": ring, "holes": [], "area": abs(signed_area(ring)), "c": centroid(ring), "box": bounds(ring), "kind": kind})
    return {"buildings": buildings, "parts": parts, "roads": roads, "areas": areas, "trees": trees}


# ---------------------------------------------------------------------------------------------------------------
# the hero: which building the user meant
# ---------------------------------------------------------------------------------------------------------------


def words(text: str) -> set[str]:
    return {w for w in re.findall(r"[a-z0-9]+", text.lower()) if len(w) > 2}


def hero_candidates(feats: dict, place: dict) -> list[dict]:
    """Buildings ranked by how likely they are the place that was typed. The first one is the heuristic pick."""
    wanted = words(place["name"]) | words(place.get("query", ""))
    matched = f"{(place.get('osmType') or ' ')[0]}{place.get('osmId')}"
    grounds = [a for a in feats["areas"] if a["kind"] == "grounds" and (a["id"] == matched or inside((0.0, 0.0), a["ring"]))]
    scored = []
    for b in feats["buildings"]:
        tags = b["tags"]
        distance = 0.0 if inside((0.0, 0.0), b["ring"]) else math.hypot(*b["c"])
        name = tags.get("name") or tags.get("name:en") or ""
        overlap = len(wanted & words(name)) / max(1, len(wanted))
        score = 40 * math.exp(-distance / 120) + min(30.0, math.sqrt(b["area"]) / 3) + 70 * overlap
        if distance == 0.0:
            score += 60
        if b["id"] == matched:
            score += 200
        if any(inside(b["c"], g["ring"]) for g in grounds):
            score += 60 + min(60.0, math.sqrt(b["area"]) / 1.5)
        scored.append((score, distance, name, b))
    scored.sort(key=lambda item: -item[0])
    top = scored[: config.LOCATION_CANDIDATES]
    # well-known neighbours are worth offering even when they are not close: the agent may know their height
    named = [item for item in scored[config.LOCATION_CANDIDATES :] if item[2]]
    named.sort(key=lambda item: -item[3]["area"])
    return [
        {"key": f"c{i}", "name": name, "distance": round(distance), "building": b}
        for i, (_, distance, name, b) in enumerate([*top, *named[: config.LOCATION_CANDIDATES // 2]])
    ]


# ---------------------------------------------------------------------------------------------------------------
# the agent: hero, heights, palette
# ---------------------------------------------------------------------------------------------------------------

SHAPES = ("block", "tower", "spire", "dome")
CHARACTERS = ("urban", "suburban", "campus", "rural", "industrial")
USES = ("residential", "commercial", "civic", "industrial", "minor")
HEX = re.compile(r"^#[0-9a-fA-F]{6}$")

DEFAULT_PALETTE = {
    "residential": {"wall": "#b08a66", "roof": "#4f4c49"},
    "commercial": {"wall": "#b9b2a5", "roof": "#77787a"},
    "civic": {"wall": "#a1634a", "roof": "#7c7d7e"},
    "industrial": {"wall": "#9a958a", "roof": "#a9aaa6"},
    "minor": {"wall": "#9a958a", "roof": "#62605c"},
    "tower": {"wall": "#8496a6", "roof": "#6f767d"},
    "ground": "#70876b",
}


def style_prompt(place: dict, feats: dict, candidates: list[dict]) -> str:
    buildings = feats["buildings"]
    kinds = Counter(b["tags"].get("building", "yes") for b in buildings)
    tagged = [h for h in (tagged_height(b["tags"]) for b in buildings) if h]
    road_counts = Counter(r["k"] for r in feats["roads"])
    area_counts = Counter(a["kind"] for a in feats["areas"])
    part_owners = sum(1 for c in candidates if owns_parts(c["building"], feats["parts"]))
    rows = []
    for c in candidates:
        b = c["building"]
        tags = b["tags"]
        extra = [f"{key}={tags[key]}" for key in ("amenity", "tourism", "man_made", "office", "shop", "leisure") if key in tags]
        height = tagged_height(tags)
        rows.append(
            f"{c['key']} | {c['name'] or '(no name)'} | {tags.get('building', 'yes')}{' ' + ' '.join(extra) if extra else ''} | "
            f"{round(b['area'])} m2 | {c['distance']} m | {f'{round(height)} m' if height else '-'}"
        )
    return (
        "You are styling a small 3D map for a desktop app. Do not use tools and do not write files. "
        "Reply with ONLY one JSON object, no prose.\n\n"
        f'The user typed: "{place.get("query", place["name"])}"\n'
        f"Geocoder match: {place['address'] or place['name']} ({place['kind']}) at {place['lat']:.5f}, {place['lon']:.5f}\n"
        f"Map: {len(buildings)} buildings within {config.LOCATION_BUILD_RADIUS} m. "
        f"Building tags: {', '.join(f'{tag} {n}' for tag, n in kinds.most_common(14))}.\n"
        f"Heights known for {len(tagged)} of {len(buildings)} buildings"
        f"{f' (tallest {round(max(tagged))} m)' if tagged else ''}; {part_owners} candidates are mapped in 3D parts.\n"
        f"Roads: {', '.join(f'{n} {kind}' for kind, n in road_counts.most_common()) or 'none'}. "
        f"Land cover: {', '.join(f'{n} {kind}' for kind, n in area_counts.most_common()) or 'none'}; {len(feats['trees'])} mapped trees.\n\n"
        "Hero candidates (id | name | building tag | footprint | distance from the searched point | known height):\n"
        + "\n".join(rows)
        + f"\nOur heuristic picked {candidates[0]['key'] if candidates else 'nothing'}.\n\n"
        "Return exactly this shape:\n"
        '{"hero":{"id":"c0","name":"short display name","height_m":12,"shape":"block","wall":"#rrggbb","roof":"#rrggbb"},'
        '"character":"urban|suburban|campus|rural|industrial",'
        '"heights":{"<building tag>":9,"default":7},'
        '"palette":{"residential":{"wall":"#rrggbb","roof":"#rrggbb"},"commercial":{},"civic":{},"industrial":{},"minor":{},"tower":{},"ground":"#rrggbb"},'
        '"landmarks":[{"id":"c3","height_m":40,"shape":"tower","wall":"#rrggbb","roof":"#rrggbb"}],'
        '"note":"one sentence about this place"}\n\n'
        "Rules:\n"
        "- hero: the building the user most plausibly means (the place they named, not a shed beside it). Give its true "
        'height in metres and its real colours as seen from the air. shape is "spire" for needle towers and masts, '
        '"dome" for domed halls and stadiums, "tower" for high-rises, otherwise "block".\n'
        "- heights: a realistic typical total height in metres, for this neighbourhood, for every building tag listed "
        "above. It is used only where the map has no height.\n"
        '- palette: muted, realistic colours for this region (wall = facade, roof = roof surface). "tower" is for '
        'high-rises; "ground" is the open lawn colour for the local climate. Give wall and roof for all six uses.\n'
        "- landmarks: up to 8 OTHER candidates that are well known or distinctive, with true heights and colours. "
        "An empty list is fine.\n"
    )


async def ask_agent(job: Job, prompt: str) -> tuple[dict | None, dict, str]:
    """One session on the planner model. Never raises for agent trouble: (None, usage, reason) means use defaults."""
    usage = {"inputTokens": 0, "outputTokens": 0, "cacheReadTokens": 0, "cacheWriteTokens": 0}
    client = OpencodeClient()
    job.client = client
    connected = asyncio.Event()
    finished = asyncio.Event()
    outcome = {"ok": False}

    async def listen() -> None:
        async for env in client.events():
            if env.get("type") == "server.connected":
                connected.set()
                continue
            data = env.get("data") or {}
            if job.session is None or data.get("sessionID") != job.session:
                continue
            kind = env.get("type")
            if kind == "session.usage.updated":
                tokens = data.get("tokens") or {}
                cache = tokens.get("cache") or {}
                usage.update(
                    inputTokens=tokens.get("input", 0),
                    outputTokens=tokens.get("output", 0) + tokens.get("reasoning", 0),
                    cacheReadTokens=cache.get("read", 0),
                    cacheWriteTokens=cache.get("write", 0),
                )
            elif kind == "session.execution.succeeded":
                outcome["ok"] = True
                finished.set()
            elif kind in ("session.execution.failed", "session.execution.interrupted"):
                finished.set()

    listener = asyncio.create_task(listen())
    try:
        directory = config.SANDBOX_DIR / "location-agent"
        directory.mkdir(parents=True, exist_ok=True)
        await asyncio.wait_for(connected.wait(), 15)
        refs = await client.resolve_models(str(directory), config.OPENCODE_PROVIDER)
        job.session = await client.create_session(str(directory), f"Location: {job.query}"[:80], refs[config.LOCATION_MODEL], config.LOCATION_EFFORT)
        await client.prompt(job.session, prompt)
        await asyncio.wait_for(finished.wait(), config.LOCATION_AGENT_TIMEOUT)
        reply = await client.final_text(job.session)
        return (parse_reply(reply) if outcome["ok"] else None), usage, reply
    except (asyncio.TimeoutError, httpx.HTTPError, RuntimeError, KeyError) as e:
        return None, usage, f"agent unavailable: {type(e).__name__}: {str(e)[:200]}"
    finally:
        listener.cancel()
        await client.aclose()
        job.client = None


def parse_reply(text: str) -> dict | None:
    try:
        value = json.loads(text[text.find("{") : text.rfind("}") + 1])
    except ValueError:
        return None
    return value if isinstance(value, dict) else None


def color(value) -> str | None:
    return value.lower() if isinstance(value, str) and HEX.match(value) else None


def metres(value, low: float, high: float) -> float | None:
    if isinstance(value, bool) or not isinstance(value, (int, float)) or not math.isfinite(value):
        return None
    return float(value) if low <= value <= high else None


def landmark(raw, keys: set[str]) -> dict | None:
    if not isinstance(raw, dict) or raw.get("id") not in keys:
        return None
    return {
        "key": raw["id"],
        "height": metres(raw.get("height_m"), 2, 900),
        "shape": raw.get("shape") if raw.get("shape") in SHAPES else None,
        "wall": color(raw.get("wall")),
        "roof": color(raw.get("roof")),
        "name": str(raw.get("name") or "").strip()[:60],
    }


def normalize_style(raw: dict | None, candidates: list[dict]) -> dict:
    """Keeps only what validates from the agent's JSON; every gap is filled with a default."""
    raw = raw or {}
    keys = {c["key"] for c in candidates}
    palette_in = raw.get("palette") if isinstance(raw.get("palette"), dict) else {}
    palette = {}
    for use in (*USES, "tower"):
        given = palette_in.get(use) if isinstance(palette_in.get(use), dict) else {}
        palette[use] = {"wall": color(given.get("wall")) or DEFAULT_PALETTE[use]["wall"], "roof": color(given.get("roof")) or DEFAULT_PALETTE[use]["roof"]}
    palette["ground"] = color(palette_in.get("ground")) or DEFAULT_PALETTE["ground"]
    heights_in = raw.get("heights") if isinstance(raw.get("heights"), dict) else {}
    heights = {str(tag): h for tag, h in ((tag, metres(v, 2, 200)) for tag, v in heights_in.items()) if h}
    marks = raw.get("landmarks") if isinstance(raw.get("landmarks"), list) else []
    hero = landmark(raw.get("hero"), keys)
    return {
        "hero": hero,
        "character": raw.get("character") if raw.get("character") in CHARACTERS else None,
        "heights": heights,
        "palette": palette,
        "landmarks": [m for m in (landmark(item, keys) for item in marks[:8]) if m and (hero is None or m["key"] != hero["key"])],
        "note": str(raw.get("note") or "").strip()[:240],
    }


# ---------------------------------------------------------------------------------------------------------------
# features + style -> scene.json
# ---------------------------------------------------------------------------------------------------------------

RESIDENTIAL = {"house", "detached", "residential", "apartments", "terrace", "semidetached_house", "dormitory", "bungalow", "cabin", "farm", "static_caravan", "houseboat"}
COMMERCIAL = {"commercial", "retail", "office", "hotel", "supermarket", "kiosk", "restaurant", "bank"}
CIVIC = {
    "school", "university", "college", "kindergarten", "hospital", "public", "civic", "government", "church", "cathedral", "chapel", "mosque",
    "temple", "synagogue", "library", "museum", "train_station", "transportation", "stadium", "grandstand", "sports_hall", "sports_centre",
    "fire_station", "townhall", "community_centre", "theatre", "tower",
}
INDUSTRIAL = {"industrial", "warehouse", "manufacture", "hangar", "factory", "service", "storage_tank", "silo", "barn", "farm_auxiliary", "parking"}
MINOR = {"garage", "garages", "shed", "roof", "hut", "carport", "greenhouse", "toilets", "container", "canopy", "bicycle_parking"}
HOUSE_LIKE = {"house", "detached", "semidetached_house", "terrace", "bungalow", "cabin", "farm", "garage", "garages", "shed", "chapel", "church", "barn"}

TYPE_HEIGHT = {
    "house": 6.5, "detached": 6.5, "semidetached_house": 6.8, "terrace": 7.5, "bungalow": 4.2, "cabin": 3.5, "residential": 7.0,
    "apartments": 15.0, "dormitory": 14.0, "hotel": 22.0, "commercial": 7.0, "retail": 6.0, "office": 18.0, "supermarket": 7.0,
    "industrial": 8.0, "warehouse": 9.0, "school": 9.0, "university": 14.0, "college": 12.0, "kindergarten": 4.5, "hospital": 20.0,
    "church": 13.0, "cathedral": 28.0, "chapel": 8.0, "mosque": 12.0, "public": 10.0, "civic": 10.0, "government": 14.0, "train_station": 10.0,
    "stadium": 22.0, "grandstand": 10.0, "sports_hall": 10.0, "parking": 12.0, "garage": 3.0, "garages": 3.0, "shed": 2.6, "roof": 4.0,
    "hut": 2.6, "carport": 2.6, "greenhouse": 3.0, "barn": 7.0, "kiosk": 3.0, "toilets": 3.0, "service": 3.2, "hangar": 11.0,
}

NAMED_COLORS = {
    "white": "#e8e6e0", "grey": "#9a9a98", "gray": "#9a9a98", "black": "#2b2b2d", "brown": "#7a5a45", "red": "#9c4a3c", "beige": "#cdbf9f",
    "yellow": "#cdb466", "green": "#5d7f5f", "blue": "#56728e", "orange": "#b9743f", "silver": "#b4b8bc", "cream": "#ddd3b8", "tan": "#bfa57e",
}


def tag_color(value) -> str | None:
    if not isinstance(value, str):
        return None
    text = value.strip().lower()
    if re.match(r"^#[0-9a-f]{3}$", text):
        return "#" + "".join(ch * 2 for ch in text[1:])
    return color(text) or NAMED_COLORS.get(text)


def tagged_height(tags: dict) -> float | None:
    height = length_m(tags.get("height") or tags.get("building:height"))
    if height and height > 0:
        return height
    levels = number(tags.get("building:levels"))
    if levels and levels > 0:
        return levels * 3.2 + (number(tags.get("roof:levels")) or 0) * 2.6 + 0.8
    return None


def use_of(tags: dict, area: float, character: str) -> str:
    value = tags.get("building") or tags.get("building:part") or "yes"
    for use, names in (("residential", RESIDENTIAL), ("commercial", COMMERCIAL), ("civic", CIVIC), ("industrial", INDUSTRIAL), ("minor", MINOR)):
        if value in names:
            return use
    if tags.get("amenity") in ("school", "university", "college", "hospital", "place_of_worship", "library", "townhall") or tags.get("tourism") in ("museum", "attraction"):
        return "civic"
    if "shop" in tags or "office" in tags or tags.get("tourism") == "hotel":
        return "commercial"
    if area < 45:
        return "minor"
    if character in ("suburban", "rural"):
        return "residential" if area < 420 else "commercial"
    if character == "campus":
        return "civic"
    if character == "industrial":
        return "industrial"
    return "residential" if area < 260 else "commercial"


def default_height(tags: dict, area: float, use: str, character: str, heights: dict) -> float:
    value = tags.get("building") or tags.get("building:part") or "yes"
    if value in heights:
        return heights[value]
    if value in TYPE_HEIGHT:
        return TYPE_HEIGHT[value]
    if use == "minor":
        return 3.0
    if "default" in heights and area > 60:
        return heights["default"]
    if use == "residential":
        return 6.8 if area < 420 else 13.0
    if character == "urban":
        return 14.0 if area > 300 else 9.0
    return 7.5 if area < 1500 else 9.5


def roof_of(tags: dict, value: str, use: str, area: float, height: float, part: bool) -> str:
    shape = tags.get("roof:shape")
    if shape in ("dome", "onion"):
        return "dome"
    if shape in ("pyramidal", "cone", "spire"):
        return "pyramid"
    if shape in ("gabled", "hipped", "half-hipped", "gambrel", "mansard", "saltbox"):
        return "pitched"
    if shape or part:
        return "flat"
    if value in HOUSE_LIKE and area < 900:
        return "pitched"
    return "pitched" if use == "residential" and area < 420 and height <= 11.5 else "flat"


def jitter(osm_id: str) -> float:
    return int(hashlib.md5(osm_id.encode()).hexdigest()[:6], 16) / 0xFFFFFF


def owns_parts(building: dict, parts: list[dict]) -> list[dict]:
    """The 3D parts that stand on this building's outline, when they cover enough of it to replace it."""
    x0, y0, x1, y1 = building["box"]
    own = [p for p in parts if x0 <= p["c"][0] <= x1 and y0 <= p["c"][1] <= y1 and inside(p["c"], building["ring"])]
    grounded = sum(p["area"] for p in own if not (length_m(p["tags"].get("min_height")) or number(p["tags"].get("building:min_level"))))
    return own if own and grounded >= 0.5 * building["area"] else []


def guess_character(feats: dict) -> str:
    buildings = feats["buildings"]
    if len(buildings) < 40:
        return "rural"
    tall = sum(1 for b in buildings if (tagged_height(b["tags"]) or 0) > 30)
    if tall >= 6:
        return "urban"
    houses = sum(1 for b in buildings if b["area"] < 320)
    return "suburban" if houses > 0.6 * len(buildings) else "urban"


def flat(ring: list[Pt], shift: Pt) -> list[float]:
    return [round(v, 1) for p in ring for v in (p[0] - shift[0], p[1] - shift[1])]


def compose(job: Job, place: dict, feats: dict, candidates: list[dict], raw_style: dict | None, usage: dict) -> tuple[dict, dict]:
    style = normalize_style(raw_style, candidates)
    by_key = {c["key"]: c for c in candidates}
    character = style["character"] or guess_character(feats)
    hero_pick = style["hero"] or ({"key": candidates[0]["key"], "height": None, "shape": None, "wall": None, "roof": None, "name": ""} if candidates else None)
    hero_building = by_key[hero_pick["key"]]["building"] if hero_pick else None
    shift = hero_building["c"] if hero_building else (0.0, 0.0)
    marks = {by_key[m["key"]]["building"]["id"]: m for m in style["landmarks"]}
    if hero_pick and hero_building:
        marks[hero_building["id"]] = hero_pick

    used_parts: set[str] = set()
    out: list[dict] = []

    def emit(shape: dict, part: bool, owner: dict | None, mark: dict | None, hero: bool) -> None:
        tags = shape["tags"]
        value = tags.get("building") or tags.get("building:part") or "yes"
        owner_tags = owner["tags"] if owner else {}
        use = use_of(tags if value != "yes" or not owner else owner_tags, shape["area"], character)
        known = tagged_height(tags) or (tagged_height(owner_tags) if part else None)
        height = known or (mark["height"] if mark and mark["height"] else None)
        if height is None:
            height = default_height(tags if not part or value != "yes" else owner_tags or tags, shape["area"], use, character, style["heights"])
            height *= 0.92 + 0.16 * jitter(shape["id"])
        low = length_m(tags.get("min_height")) or (number(tags.get("building:min_level")) or 0) * 3.2
        if low >= height:
            return
        item = {"p": flat(shape["ring"], shift), "h": round(height, 1), "use": use, "roof": roof_of(tags, value, use, shape["area"], height, part)}
        if shape["holes"]:
            item["holes"] = [flat(hole, shift) for hole in shape["holes"]]
        if low > 0:
            item["min"] = round(low, 1)
        if part:
            item["part"] = True
        if hero:
            item["hero"] = True
        if mark and mark["shape"] and not part:
            item["shape"] = mark["shape"]
            if mark["shape"] == "dome":
                item["roof"] = "dome"
        wall = tag_color(tags.get("building:colour")) or (mark["wall"] if mark else None)
        top = tag_color(tags.get("roof:colour")) or (mark["roof"] if mark else None)
        if wall:
            item["wall"] = wall
        if top:
            item["top"] = top
        name = tags.get("name") or owner_tags.get("name")
        if name and (hero or mark or shape["area"] > 1500):
            item["name"] = name[:60]
        out.append(item)

    for b in feats["buildings"]:
        mark = marks.get(b["id"])
        hero = hero_building is not None and b["id"] == hero_building["id"]
        own = owns_parts(b, feats["parts"])
        if not own:
            emit(b, False, None, mark, hero)
            continue
        for part in own:
            if part["id"] in used_parts:
                continue
            used_parts.add(part["id"])
            emit(part, True, b, mark, hero)
    # parts whose outline is missing or was not replaced still belong on the map when nothing else stands there
    footprints = [b for b in feats["buildings"]]
    for part in feats["parts"]:
        if part["id"] in used_parts:
            continue
        if any(f["box"][0] <= part["c"][0] <= f["box"][2] and f["box"][1] <= part["c"][1] <= f["box"][3] and inside(part["c"], f["ring"]) for f in footprints):
            continue
        emit(part, True, None, None, False)

    out.sort(key=lambda item: math.hypot(item["p"][0], item["p"][1]))
    hero_height = max((item["h"] for item in out if item.get("hero")), default=0.0)
    hero_name = (hero_pick["name"] if hero_pick else "") or (by_key[hero_pick["key"]]["name"] if hero_pick else "") or place["name"]
    palette = {**style["palette"], "hero": {"wall": (hero_pick or {}).get("wall") or style["palette"]["civic"]["wall"], "roof": (hero_pick or {}).get("roof") or style["palette"]["civic"]["roof"]}}

    areas = []
    for a in sorted(feats["areas"], key=lambda a: -a["area"]):
        item = {"k": a["kind"], "p": flat(a["ring"], shift)}
        sport = a["tags"].get("sport") or ("running" if a["tags"].get("leisure") == "track" else None)
        if sport:
            item["sport"] = sport.split(";")[0]
        areas.append(item)

    scene = {
        "version": 1,
        "id": job.id,
        "name": hero_name,
        "attribution": ATTRIBUTION,
        "radius": config.LOCATION_BUILD_RADIUS,
        "contextRadius": config.LOCATION_CONTEXT_RADIUS,
        "character": character,
        "hero": {"name": hero_name, "height": hero_height},
        "palette": palette,
        "buildings": out,
        "roads": [{"k": r["k"], "w": r["w"], "p": flat(r["p"], shift)} for r in feats["roads"]],
        "areas": areas,
        "trees": flat(feats["trees"], shift),
    }
    counts = (usage["inputTokens"], usage["outputTokens"], usage["cacheReadTokens"], usage["cacheWriteTokens"])
    meta = {
        "id": job.id,
        "name": hero_name,
        "query": job.query,
        "address": place["address"],
        "lat": place["lat"],
        "lon": place["lon"],
        "createdAt": round(time.time() * 1000),
        "buildings": len(out),
        "hero": hero_name,
        "source": "agent" if raw_style else "heuristic",
        "note": style["note"],
        "costUsd": round(water.cost_usd(config.LOCATION_MODEL, *counts), 4),
        "waterMl": round(water.water_ml(config.LOCATION_MODEL, *counts), 1),
        "tokens": sum(counts),
    }
    return scene, meta


# ---------------------------------------------------------------------------------------------------------------
# saved locations and the HTTP surface
# ---------------------------------------------------------------------------------------------------------------


def saved_locations() -> list[dict]:
    if not LOCATIONS_DIR.is_dir():
        return []
    found = []
    for directory in LOCATIONS_DIR.iterdir():
        if not (directory / "scene.json").is_file():
            continue
        try:
            found.append(json.loads((directory / "meta.json").read_text()))
        except (OSError, ValueError):
            continue
    return sorted(found, key=lambda meta: -meta.get("createdAt", 0))


def location_dir(location_id: str):
    # ids are generated slugs; anything else (path tricks included) is simply not a saved location
    if not re.fullmatch(r"[a-z0-9-]{1,60}", location_id):
        return None
    directory = LOCATIONS_DIR / location_id
    return directory if (directory / "scene.json").is_file() else None


def active_location() -> str:
    value = store.settings().get("activeLocation")
    return value if isinstance(value, str) and location_dir(value) else EXAMPLE_ID


def estimate() -> dict:
    """What one build costs: the average of recent real builds, or the shipped expectation before the first one."""
    recent = [m for m in saved_locations() if m.get("tokens")][:5]
    if recent:
        return {key: round(sum(m[key] for m in recent) / len(recent), 4) for key in ("costUsd", "waterMl", "tokens")}
    tokens = config.LOCATION_EST_TOKENS
    counts = (tokens["input"], tokens["output"], tokens["cacheRead"], tokens["cacheWrite"])
    return {
        "costUsd": round(water.cost_usd(config.LOCATION_MODEL, *counts), 4),
        "waterMl": round(water.water_ml(config.LOCATION_MODEL, *counts), 1),
        "tokens": sum(counts),
    }


router = APIRouter()


class LocationBody(BaseModel):
    query: str


@router.post("/locations")
async def post_location(body: LocationBody) -> dict:
    query = " ".join(body.query.split())[:120]
    if not query:
        raise HTTPException(status_code=400, detail="type a place first")
    running = next((job for job in JOBS.values() if job.task is not None and not job.task.done()), None)
    if running is not None:
        raise HTTPException(status_code=409, detail=f'already building "{running.query}"')
    return {"id": start_job(query).id}


@router.get("/locations")
async def get_locations() -> dict:
    return {"locations": saved_locations(), "active": active_location(), "estimate": estimate()}


@router.get("/locations/{location_id}/events")
async def location_events(location_id: str) -> StreamingResponse:
    job = JOBS.get(location_id)
    if job is None:
        raise HTTPException(status_code=404, detail="no such build")

    async def gen() -> AsyncIterator[str]:
        yield ": connected\n\n"
        async for event in job.stream():
            yield ": heartbeat\n\n" if event is None else "data: " + json.dumps(event) + "\n\n"

    return StreamingResponse(gen(), media_type="text/event-stream", headers={"Cache-Control": "no-cache", "X-Accel-Buffering": "no"})


@router.post("/locations/{location_id}/cancel")
async def location_cancel(location_id: str) -> dict:
    job = JOBS.get(location_id)
    if job is None:
        raise HTTPException(status_code=404, detail="no such build")
    await cancel_job(job)
    return {"ok": True}


@router.get("/locations/{location_id}/scene")
async def location_scene(location_id: str) -> dict:
    directory = location_dir(location_id)
    if directory is None:
        raise HTTPException(status_code=404, detail="location not found")
    return json.loads((directory / "scene.json").read_text())


@router.delete("/locations/{location_id}")
async def delete_location(location_id: str) -> dict:
    directory = location_dir(location_id)
    if directory is None:
        raise HTTPException(status_code=404, detail="location not found")
    shutil.rmtree(directory)
    if store.settings().get("activeLocation") == location_id:
        store.save("settings.json", {**store.settings(), "activeLocation": EXAMPLE_ID})
    return {"ok": True}


@router.get("/settings")
async def get_settings() -> dict:
    return {"activeLocation": active_location()}


@router.put("/settings")
async def put_settings(body: dict) -> dict:
    if "activeLocation" in body:
        wanted = body["activeLocation"]
        if wanted != EXAMPLE_ID and (not isinstance(wanted, str) or location_dir(wanted) is None):
            raise HTTPException(status_code=404, detail="location not found")
        store.save("settings.json", {**store.settings(), "activeLocation": wanted})
    return {"activeLocation": active_location()}


# `python -m engine.locations "CN Tower, Toronto"` runs the map half of a build (no agent) and prints what it found.
async def _probe(query: str) -> None:
    headers = {"User-Agent": config.LOCATION_USER_AGENT, "Accept-Language": "en"}
    async with httpx.AsyncClient(headers=headers, timeout=httpx.Timeout(8.0, read=90.0)) as http:
        place = {**await geocode(http, query), "query": query}
        raw = await fetch_osm(http, place["lat"], place["lon"])
    feats = parse_osm(raw.get("elements") or [], place, data_extent(raw))
    print("source:", raw.get("source", "overpass"))
    candidates = hero_candidates(feats, place)
    scene, meta = compose(Job("probe", query), place, feats, candidates, None, {"inputTokens": 0, "outputTokens": 0, "cacheReadTokens": 0, "cacheWriteTokens": 0})
    print(style_prompt(place, feats, candidates))
    print(json.dumps({**meta, "raw_kb": len(json.dumps(raw)) // 1024, "scene_kb": len(json.dumps(scene, separators=(',', ':'))) // 1024, "roads": len(scene["roads"]), "areas": Counter(a["k"] for a in scene["areas"]), "parts": sum(1 for b in scene["buildings"] if b.get("part")), "trees": len(scene["trees"]) // 2}, indent=1, default=dict))


if __name__ == "__main__":
    asyncio.run(_probe(" ".join(sys.argv[1:]) or "CN Tower, Toronto"))
