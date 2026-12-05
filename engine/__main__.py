import os

import uvicorn

if __name__ == "__main__":
    uvicorn.run(
        "engine.app:app",
        host=os.environ.get("ENGINE_HOST", "127.0.0.1"),
        port=int(os.environ.get("ENGINE_PORT", "8787")),
        log_level="info",
    )
