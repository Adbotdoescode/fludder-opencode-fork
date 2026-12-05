import uvicorn

from engine import config

uvicorn.run("engine.server:app", host=config.ENGINE_HOST, port=config.ENGINE_PORT, log_level="info")
