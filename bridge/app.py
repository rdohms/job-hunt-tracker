"""Minimal local REST wrapper around notebooklm-py (unofficial; uses your saved Google session).

Bound to localhost only. Run `npm run bridge:login` once to authenticate.
"""
import asyncio
from contextlib import asynccontextmanager

from fastapi import FastAPI, HTTPException
from pydantic import BaseModel

from notebooklm import AuthError, ChatError, NotebookLMClient

app = FastAPI(title="notebooklm-bridge")

# NotebookLM keeps one running conversation per notebook, so only one question runs at a time. A second one is
# refused rather than queued: waiting would count against the caller's (and any proxy's) request timeout.
_ask_lock = asyncio.Lock()
# Slightly shorter than the tracker's own timeout, so an abandoned call can't keep the bridge busy.
ASK_TIMEOUT_SECONDS = 115

LOGIN_HINT = "Run `npm run bridge:login`."


class Ask(BaseModel):
    question: str


@asynccontextmanager
async def _client():
    """Open a client, mapping missing/expired auth to a clear 503 instead of a 500."""
    try:
        async with NotebookLMClient.from_storage() as client:
            yield client
    except FileNotFoundError as e:
        raise HTTPException(503, f"Not logged in to NotebookLM. {LOGIN_HINT} ({e})")
    except AuthError:
        raise HTTPException(503, f"NotebookLM login expired or was refused. {LOGIN_HINT}")
    except ValueError as e:
        # notebooklm-py reports a stale or incomplete session as a ValueError that says to log in again.
        # Its text can include URLs, so it is not passed on.
        if "notebooklm login" not in str(e):
            raise
        raise HTTPException(503, f"NotebookLM login expired. {LOGIN_HINT}")
    except ChatError as e:
        raise HTTPException(502, str(e))


@app.get("/health")
async def health():
    return {"ok": True}


@app.get("/notebooks")
async def notebooks():
    async with _client() as client:
        items = await client.notebooks.list()
        return [{"id": n.id, "title": getattr(n, "title", "")} for n in items]


@app.post("/notebooks/{notebook_id}/ask")
async def ask(notebook_id: str, body: Ask):
    # No await between the check and acquiring the free lock, so two requests can't both pass.
    if _ask_lock.locked():
        raise HTTPException(429, "NotebookLM is busy, try again shortly")
    async with _ask_lock:
        try:
            return await asyncio.wait_for(_answer(notebook_id, body.question), ASK_TIMEOUT_SECONDS)
        except asyncio.TimeoutError:
            raise HTTPException(504, "NotebookLM took too long to answer, try again")


async def _answer(notebook_id: str, question: str):
    async with _client() as client:
        result = await client.chat.ask(notebook_id, question)
        return {"answer": result.answer}
