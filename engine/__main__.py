import asyncio

import uvicorn

from engine import config


class Server(uvicorn.Server):
    def handle_exit(self, sig, frame) -> None:
        # Stop live runs immediately (interrupt opencode sessions) so open SSE streams end and shutdown is not blocked.
        if not self.should_exit:
            from engine.runs import stop_all

            try:
                loop = asyncio.get_running_loop()
            except RuntimeError:
                loop = None
            if loop is not None:
                loop.call_soon_threadsafe(lambda: loop.create_task(stop_all()))
        super().handle_exit(sig, frame)


Server(uvicorn.Config("engine.server:app", host=config.ENGINE_HOST, port=config.ENGINE_PORT, log_level="info")).run()
