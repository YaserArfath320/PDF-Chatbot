# PDF AI — Modern PDF Q&A Chatbot

Upload a PDF, preview it side by side, and ask questions powered by local embeddings (**FastEmbed + FAISS**) and fast **Groq** LLM inference.

## Screenshots

### Welcome Screen (Dark Theme)
![PDF AI Welcome Screen - Dark Theme](assets/welcome-dark.jpg)

### Chat View (Dark Theme)
![PDF AI Chat View - Dark Theme](assets/chat-dark.png)

### Chat View (Light Theme)
![PDF AI Chat View - Light Theme](assets/chat-light.png)

## Features

- **Modern 3-Column SaaS UI (`server.py` + `static/`)**
  - Collapsible left sidebar with **New Chat**, **Upload PDF**, recent conversations (rename/delete), uploaded document cards, and settings.
  - Welcome screen with drag-and-drop upload zone, animated indexing progress, and suggested prompt cards.
  - Rich Markdown chat answers (headings, lists, tables, code blocks with copy buttons) plus collapsible **Sources** excerpts from FAISS.
  - Resizable right **PDF.js** viewer with page navigation, zoom controls, fit-to-width, download, and full-screen preview modal.
  - **Dark / Light theme toggle** persisted in `localStorage` (respects system preference on first load).
  - Responsive layout with slide-over drawers on tablet and mobile.
- **Free/Local RAG Pipeline (`helper.py`)**
  - PDF text extraction via `pypdf` and recursive chunking via `langchain-text-splitters`.
  - Local CPU embeddings with `BAAI/bge-small-en-v1.5` via `fastembed` (no OpenAI credits or PyTorch required).
  - Fast similarity search with `faiss-cpu`.
  - Grounded answers via `langchain-groq` (defaults to `openai/gpt-oss-20b`, configurable in Settings or `.env`).
- **Streamlit Fallback (`app.py`)**
  - Classic single-page Streamlit interface remains available if preferred.

## Project Structure

```text
pdf-chatbot/
├── server.py           # Starlette + Uvicorn backend API & static server
├── helper.py           # PDF loading, chunking, local FastEmbed + FAISS indexing
├── app.py              # Optional Streamlit UI fallback
├── static/
│   ├── index.html      # Application shell & modals
│   ├── styles.css      # Light/dark SaaS design system & responsive styles
│   └── app.js          # Chat, upload, history, settings & PDF.js viewer logic
├── requirements.txt    # Python dependencies
├── .env.example        # Environment variable template
├── .gitignore
└── sample.pdf          # Sample PDF for testing
```

## Getting Started

### 1. Clone and create a virtual environment

```bash
git clone https://github.com/YaserArfath320/PDF-Chatbot.git
cd PDF-Chatbot
python -m venv venv
```

Activate the virtual environment:

- **Windows (PowerShell):**
  ```powershell
  .\venv\Scripts\Activate.ps1
  ```
- **macOS / Linux:**
  ```bash
  source venv/bin/activate
  ```

### 2. Install dependencies

```bash
pip install -r requirements.txt
```

### 3. Configure environment variables

Copy `.env.example` to `.env` and add your free Groq API key from [console.groq.com/keys](https://console.groq.com/keys):

```env
GROQ_API_KEY=gsk_your_key_here
# Optional: override the default model
# GROQ_MODEL=openai/gpt-oss-20b
```

### 4. Run the app

**Modern SaaS Web App (recommended):**

```bash
python server.py
```

Then open [http://127.0.0.1:8000](http://127.0.0.1:8000) in your browser.

**Optional Streamlit UI:**

```bash
streamlit run app.py
```

## Notes

- Uploaded PDFs and local conversation state are stored in `.pdf_ai_data/` (ignored by Git).
- The first time a PDF is indexed, `fastembed` downloads the compact `BAAI/bge-small-en-v1.5` ONNX model locally.
- `.env` is ignored by Git so your API key is never committed.
