import hashlib
import io
import json
import os
import re
import threading
import uuid
from datetime import datetime, timezone
from pathlib import Path

import uvicorn
from dotenv import load_dotenv
from groq import APIError, AuthenticationError, RateLimitError
from langchain_core.output_parsers import StrOutputParser
from langchain_core.prompts import ChatPromptTemplate
from langchain_groq import ChatGroq
from pypdf import PdfReader
from starlette.applications import Starlette
from starlette.concurrency import run_in_threadpool
from starlette.requests import Request
from starlette.responses import FileResponse, JSONResponse
from starlette.routing import Mount, Route
from starlette.staticfiles import StaticFiles

from helper import get_chunks, get_vector_store, load_pdf

load_dotenv()

BASE_DIR = Path(__file__).resolve().parent
STATIC_DIR = BASE_DIR / "static"
DATA_DIR = BASE_DIR / ".pdf_ai_data"
PDF_DIR = DATA_DIR / "pdfs"
STATE_FILE = DATA_DIR / "state.json"

DATA_DIR.mkdir(parents=True, exist_ok=True)
PDF_DIR.mkdir(parents=True, exist_ok=True)

DEFAULT_MODEL = os.getenv("GROQ_MODEL", "openai/gpt-oss-20b")
AVAILABLE_MODELS = [
    {"id": "openai/gpt-oss-20b", "label": "GPT-OSS 20B", "description": "Fast & balanced default"},
    {"id": "openai/gpt-oss-120b", "label": "GPT-OSS 120B", "description": "Deeper reasoning"},
    {"id": "qwen/qwen3.8-27b", "label": "Qwen 3.8 27B", "description": "Strong multilingual & synthesis"},
]
MAX_UPLOAD_BYTES = 50 * 1024 * 1024  # 50 MB
HEX_ID_RE = re.compile(r"^[0-9a-f]{64}$")
UUID_RE = re.compile(r"^[0-9a-f-]{36}$")

PROMPT = ChatPromptTemplate.from_template(
    "You are PDF AI, a concise and helpful document assistant. "
    "Answer the question using only the context below. "
    "Format your answer with clean Markdown (headings, bullet points, bold key terms, "
    "code blocks, or tables) when it improves readability. "
    "If the answer is not in the context, say you don't know based on the uploaded document.\n\n"
    "Context:\n{context}\n\n"
    "Question: {question}"
)

_state_lock = threading.Lock()
_vector_lock = threading.Lock()
_vector_stores: dict = {}


def _now_iso() -> str:
    return datetime.now(timezone.utc).isoformat()


def _default_state() -> dict:
    return {
        "documents": {},
        "conversations": {},
        "settings": {
            "model": DEFAULT_MODEL,
            "temperature": 0.0,
            "top_k": 4,
        },
    }


def _load_state() -> dict:
    if not STATE_FILE.exists():
        return _default_state()
    try:
        data = json.loads(STATE_FILE.read_text(encoding="utf-8"))
    except (OSError, json.JSONDecodeError):
        return _default_state()

    merged = _default_state()
    if isinstance(data.get("documents"), dict):
        merged["documents"] = data["documents"]
    if isinstance(data.get("conversations"), dict):
        merged["conversations"] = data["conversations"]
    if isinstance(data.get("settings"), dict):
        merged["settings"].update(data["settings"])
    return merged


def _save_state(state: dict) -> None:
    tmp = STATE_FILE.with_suffix(".tmp")
    tmp.write_text(json.dumps(state, indent=2), encoding="utf-8")
    tmp.replace(STATE_FILE)


def _get_status(state: dict | None = None) -> dict:
    if state is None:
        with _state_lock:
            state = _load_state()
    settings = state["settings"]
    return {
        "configured": bool(os.getenv("GROQ_API_KEY")),
        "model": settings.get("model") or DEFAULT_MODEL,
        "default_model": DEFAULT_MODEL,
        "available_models": AVAILABLE_MODELS,
        "embedding_model": "BAAI/bge-small-en-v1.5",
        "doc_count": len(state["documents"]),
        "conversation_count": len(state["conversations"]),
    }


def _sorted_documents(state: dict) -> list[dict]:
    docs = list(state["documents"].values())
    docs.sort(key=lambda d: d.get("uploaded_at", ""), reverse=True)
    return docs


def _sorted_conversations(state: dict) -> list[dict]:
    convs = list(state["conversations"].values())
    convs.sort(key=lambda c: c.get("updated_at", ""), reverse=True)
    return convs


def _safe_display_name(raw_name: str) -> str:
    name = os.path.basename(raw_name or "document.pdf").strip()
    name = re.sub(r"[\x00-\x1f\x7f]+", "", name)
    return name or "document.pdf"


def _ensure_vector_store(doc_id: str):
    if not HEX_ID_RE.match(doc_id):
        raise ValueError("Invalid document ID")

    with _vector_lock:
        if doc_id in _vector_stores:
            return _vector_stores[doc_id]

    pdf_path = PDF_DIR / f"{doc_id}.pdf"
    if not pdf_path.exists():
        raise FileNotFoundError("Document file not found")

    text = load_pdf(str(pdf_path))
    if not text.strip():
        raise ValueError("Could not extract any text from this PDF.")
    chunks = get_chunks(text)
    vectorstore = get_vector_store(chunks)

    with _vector_lock:
        _vector_stores[doc_id] = vectorstore
    return vectorstore


def _make_title(text: str) -> str:
    clean = " ".join((text or "").strip().split())
    if not clean:
        return "New Chat"
    return clean if len(clean) <= 52 else clean[:49].rstrip() + "..."


def _index_document_bytes(pdf_bytes: bytes, doc_id: str) -> tuple[int, int]:
    reader = PdfReader(io.BytesIO(pdf_bytes))
    page_count = len(reader.pages)
    text = load_pdf(io.BytesIO(pdf_bytes))
    if not text.strip():
        raise ValueError("Could not extract any text from this PDF. Scanned/image-only PDFs are not supported yet.")
    chunks = get_chunks(text)
    vectorstore = get_vector_store(chunks)
    with _vector_lock:
        _vector_stores[doc_id] = vectorstore
    return page_count, len(chunks)


async def index_page(request: Request):
    return FileResponse(STATIC_DIR / "index.html")


async def api_status(request: Request):
    return JSONResponse(_get_status())


async def api_bootstrap(request: Request):
    with _state_lock:
        state = _load_state()
    return JSONResponse(
        {
            "status": _get_status(state),
            "documents": _sorted_documents(state),
            "conversations": _sorted_conversations(state),
            "settings": state["settings"],
        }
    )


async def api_upload_document(request: Request):
    form = await request.form()
    upload = form.get("file")
    if upload is None or not hasattr(upload, "read"):
        return JSONResponse({"error": "No PDF file provided."}, status_code=400)

    filename = _safe_display_name(getattr(upload, "filename", "document.pdf"))
    if not filename.lower().endswith(".pdf"):
        return JSONResponse({"error": "Please upload a valid .pdf file."}, status_code=400)

    pdf_bytes = await upload.read()
    if not pdf_bytes:
        return JSONResponse({"error": "The uploaded file is empty."}, status_code=400)
    if len(pdf_bytes) > MAX_UPLOAD_BYTES:
        return JSONResponse({"error": "PDF exceeds the 50 MB size limit."}, status_code=413)
    if not pdf_bytes.startswith(b"%PDF"):
        return JSONResponse({"error": "Invalid PDF file header."}, status_code=400)

    doc_id = hashlib.sha256(pdf_bytes).hexdigest()
    pdf_path = PDF_DIR / f"{doc_id}.pdf"

    with _state_lock:
        state = _load_state()
        existing = state["documents"].get(doc_id)

    if existing and pdf_path.exists():
        try:
            await run_in_threadpool(_ensure_vector_store, doc_id)
        except Exception as err:
            return JSONResponse({"error": str(err)}, status_code=400)
        return JSONResponse({"document": existing, "duplicate": True})

    try:
        page_count, chunk_count = await run_in_threadpool(_index_document_bytes, pdf_bytes, doc_id)
    except ValueError as err:
        return JSONResponse({"error": str(err)}, status_code=400)
    except Exception as err:
        return JSONResponse({"error": f"Failed to process PDF: {err}"}, status_code=500)

    pdf_path.write_bytes(pdf_bytes)

    doc_record = {
        "id": doc_id,
        "name": filename,
        "size": len(pdf_bytes),
        "pages": page_count,
        "chunks": chunk_count,
        "status": "ready",
        "uploaded_at": _now_iso(),
    }

    with _state_lock:
        state = _load_state()
        state["documents"][doc_id] = doc_record
        _save_state(state)

    return JSONResponse({"document": doc_record, "duplicate": False}, status_code=201)


async def api_get_document_file(request: Request):
    doc_id = request.path_params["doc_id"]
    if not HEX_ID_RE.match(doc_id):
        return JSONResponse({"error": "Invalid document ID."}, status_code=400)

    with _state_lock:
        state = _load_state()
        doc = state["documents"].get(doc_id)

    pdf_path = PDF_DIR / f"{doc_id}.pdf"
    if not doc or not pdf_path.exists():
        return JSONResponse({"error": "Document not found."}, status_code=404)

    download = request.query_params.get("download") == "1"
    disposition = "attachment" if download else "inline"
    safe_name = doc["name"].replace('"', "")
    return FileResponse(
        pdf_path,
        media_type="application/pdf",
        headers={"Content-Disposition": f'{disposition}; filename="{safe_name}"'},
    )


async def api_delete_document(request: Request):
    doc_id = request.path_params["doc_id"]
    if not HEX_ID_RE.match(doc_id):
        return JSONResponse({"error": "Invalid document ID."}, status_code=400)

    with _state_lock:
        state = _load_state()
        if doc_id not in state["documents"]:
            return JSONResponse({"error": "Document not found."}, status_code=404)
        del state["documents"][doc_id]
        for conv in state["conversations"].values():
            if conv.get("doc_id") == doc_id:
                conv["doc_id"] = None
                conv["updated_at"] = _now_iso()
        _save_state(state)

    with _vector_lock:
        _vector_stores.pop(doc_id, None)

    pdf_path = PDF_DIR / f"{doc_id}.pdf"
    if pdf_path.exists():
        pdf_path.unlink(missing_ok=True)

    return JSONResponse({"deleted": doc_id})


async def api_create_conversation(request: Request):
    try:
        body = await request.json()
    except Exception:
        body = {}

    doc_id = body.get("doc_id")
    if doc_id is not None and not HEX_ID_RE.match(str(doc_id)):
        doc_id = None

    title = (body.get("title") or "New Chat").strip()[:120] or "New Chat"
    conv_id = str(uuid.uuid4())
    now = _now_iso()
    conv = {
        "id": conv_id,
        "title": title,
        "doc_id": doc_id,
        "messages": [],
        "created_at": now,
        "updated_at": now,
    }

    with _state_lock:
        state = _load_state()
        state["conversations"][conv_id] = conv
        _save_state(state)

    return JSONResponse({"conversation": conv}, status_code=201)


async def api_update_conversation(request: Request):
    conv_id = request.path_params["conv_id"]
    if not UUID_RE.match(conv_id):
        return JSONResponse({"error": "Invalid conversation ID."}, status_code=400)

    try:
        body = await request.json()
    except Exception:
        return JSONResponse({"error": "Invalid JSON body."}, status_code=400)

    with _state_lock:
        state = _load_state()
        conv = state["conversations"].get(conv_id)
        if not conv:
            return JSONResponse({"error": "Conversation not found."}, status_code=404)

        if "title" in body and isinstance(body["title"], str):
            trimmed = body["title"].strip()[:120]
            if trimmed:
                conv["title"] = trimmed

        if "doc_id" in body:
            doc_id = body["doc_id"]
            if doc_id is None:
                conv["doc_id"] = None
            elif HEX_ID_RE.match(str(doc_id)) and doc_id in state["documents"]:
                conv["doc_id"] = doc_id

        conv["updated_at"] = _now_iso()
        _save_state(state)

    return JSONResponse({"conversation": conv})


async def api_delete_conversation(request: Request):
    conv_id = request.path_params["conv_id"]
    if not UUID_RE.match(conv_id):
        return JSONResponse({"error": "Invalid conversation ID."}, status_code=400)

    with _state_lock:
        state = _load_state()
        if conv_id not in state["conversations"]:
            return JSONResponse({"error": "Conversation not found."}, status_code=404)
        del state["conversations"][conv_id]
        _save_state(state)

    return JSONResponse({"deleted": conv_id})


def _run_rag_query(doc_id: str, question: str, model: str, temperature: float, top_k: int) -> tuple[str, list[dict]]:
    vectorstore = _ensure_vector_store(doc_id)
    docs = vectorstore.similarity_search(question, k=top_k)
    context = "\n\n".join(doc.page_content for doc in docs)

    llm = ChatGroq(model=model, temperature=temperature)
    chain = PROMPT | llm | StrOutputParser()
    answer = chain.invoke({"context": context, "question": question})

    sources = [
        {
            "index": idx + 1,
            "preview": " ".join(doc.page_content.strip().split())[:260],
        }
        for idx, doc in enumerate(docs)
    ]
    return answer, sources


async def api_chat(request: Request):
    if not os.getenv("GROQ_API_KEY"):
        return JSONResponse(
            {
                "error": "Missing GROQ_API_KEY. Create a free key at https://console.groq.com/keys and add GROQ_API_KEY=... to your .env file."
            },
            status_code=503,
        )

    try:
        body = await request.json()
    except Exception:
        return JSONResponse({"error": "Invalid JSON body."}, status_code=400)

    question = (body.get("message") or "").strip()
    doc_id = (body.get("doc_id") or "").strip()
    conv_id = body.get("conversation_id")

    if not question:
        return JSONResponse({"error": "Please enter a question."}, status_code=400)
    if not HEX_ID_RE.match(doc_id):
        return JSONResponse({"error": "Please upload or select a PDF document first."}, status_code=400)

    with _state_lock:
        state = _load_state()
        if doc_id not in state["documents"]:
            return JSONResponse({"error": "Selected PDF document was not found."}, status_code=404)
        settings = dict(state["settings"])
        conv = state["conversations"].get(conv_id) if conv_id else None

    model = settings.get("model") or DEFAULT_MODEL
    temperature = float(settings.get("temperature", 0.0))
    top_k = max(1, min(8, int(settings.get("top_k", 4))))

    try:
        answer, sources = await run_in_threadpool(
            _run_rag_query, doc_id, question, model, temperature, top_k
        )
    except RateLimitError:
        return JSONResponse(
            {"error": "Groq rate limit reached. Wait a moment and try again."},
            status_code=429,
        )
    except AuthenticationError:
        return JSONResponse(
            {"error": "Invalid GROQ_API_KEY. Check your .env file."},
            status_code=401,
        )
    except APIError as err:
        return JSONResponse({"error": f"Groq API error: {err}"}, status_code=502)
    except Exception as err:
        return JSONResponse({"error": f"Failed to generate answer: {err}"}, status_code=500)

    now = _now_iso()
    user_msg = {
        "id": str(uuid.uuid4()),
        "role": "user",
        "content": question,
        "created_at": now,
    }
    assistant_msg = {
        "id": str(uuid.uuid4()),
        "role": "assistant",
        "content": answer,
        "model": model,
        "sources": sources,
        "created_at": _now_iso(),
    }

    with _state_lock:
        state = _load_state()
        if conv is not None and conv["id"] in state["conversations"]:
            target = state["conversations"][conv["id"]]
        else:
            new_id = str(uuid.uuid4())
            target = {
                "id": new_id,
                "title": _make_title(question),
                "doc_id": doc_id,
                "messages": [],
                "created_at": now,
                "updated_at": now,
            }
            state["conversations"][new_id] = target

        if not target["messages"] and target.get("title") in ("New Chat", "", None):
            target["title"] = _make_title(question)
        target["doc_id"] = doc_id
        target["messages"].append(user_msg)
        target["messages"].append(assistant_msg)
        target["updated_at"] = assistant_msg["created_at"]
        _save_state(state)

    return JSONResponse(
        {
            "conversation": target,
            "user_message": user_msg,
            "assistant_message": assistant_msg,
        }
    )


async def api_update_settings(request: Request):
    try:
        body = await request.json()
    except Exception:
        return JSONResponse({"error": "Invalid JSON body."}, status_code=400)

    with _state_lock:
        state = _load_state()
        settings = state["settings"]

        if "model" in body and isinstance(body["model"], str) and body["model"].strip():
            settings["model"] = body["model"].strip()[:100]

        if "temperature" in body:
            try:
                temp = float(body["temperature"])
                settings["temperature"] = max(0.0, min(1.0, round(temp, 2)))
            except (TypeError, ValueError):
                return JSONResponse({"error": "Temperature must be a number between 0 and 1."}, status_code=400)

        if "top_k" in body:
            try:
                top_k = int(body["top_k"])
                settings["top_k"] = max(1, min(8, top_k))
            except (TypeError, ValueError):
                return JSONResponse({"error": "Retrieved chunks must be an integer between 1 and 8."}, status_code=400)

        _save_state(state)

    return JSONResponse({"settings": settings, "status": _get_status(state)})


routes = [
    Route("/", index_page, methods=["GET"]),
    Route("/api/status", api_status, methods=["GET"]),
    Route("/api/bootstrap", api_bootstrap, methods=["GET"]),
    Route("/api/documents", api_upload_document, methods=["POST"]),
    Route("/api/documents/{doc_id}/file", api_get_document_file, methods=["GET"]),
    Route("/api/documents/{doc_id}", api_delete_document, methods=["DELETE"]),
    Route("/api/conversations", api_create_conversation, methods=["POST"]),
    Route("/api/conversations/{conv_id}", api_update_conversation, methods=["PATCH"]),
    Route("/api/conversations/{conv_id}", api_delete_conversation, methods=["DELETE"]),
    Route("/api/chat", api_chat, methods=["POST"]),
    Route("/api/settings", api_update_settings, methods=["PATCH"]),
    Mount("/static", StaticFiles(directory=str(STATIC_DIR)), name="static"),
]

app = Starlette(debug=False, routes=routes)

if __name__ == "__main__":
    host = os.getenv("HOST", "127.0.0.1")
    port = int(os.getenv("PORT", "8000"))
    print(f"PDF AI running at http://{host}:{port}")
    uvicorn.run(app, host=host, port=port)
