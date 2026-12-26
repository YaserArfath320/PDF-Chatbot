import hashlib
import io
import os

import streamlit as st
from dotenv import load_dotenv
from groq import APIError, AuthenticationError, RateLimitError
from langchain_core.output_parsers import StrOutputParser
from langchain_core.prompts import ChatPromptTemplate
from langchain_groq import ChatGroq

from helper import get_chunks, get_vector_store, load_pdf

load_dotenv()

st.set_page_config(page_title="PDF Q&A Bot")
st.title("Ask Questions from your PDF 📄🤖")

if not os.getenv("GROQ_API_KEY"):
    st.error(
        "Missing GROQ_API_KEY. Create a free key at https://console.groq.com/keys "
        "and add GROQ_API_KEY=... to your .env file in the project root."
    )
    st.stop()

PROMPT = ChatPromptTemplate.from_template(
    "Answer the question using only the context below. "
    "If the answer is not in the context, say you don't know.\n\n"
    "Context:\n{context}\n\n"
    "Question: {question}"
)

MODEL = os.getenv("GROQ_MODEL", "openai/gpt-oss-20b")

pdf = st.file_uploader("Upload your PDF", type="pdf")

if pdf is not None:
    pdf_bytes = pdf.getvalue()
    pdf_id = hashlib.sha256(pdf_bytes).hexdigest()

    if st.session_state.get("pdf_id") != pdf_id:
        text = load_pdf(io.BytesIO(pdf_bytes))
        if not text.strip():
            st.error("Could not extract any text from this PDF.")
            st.stop()

        chunks = get_chunks(text)
        with st.spinner("Indexing PDF locally (first run downloads the embedding model)..."):
            vectorstore = get_vector_store(chunks)

        st.session_state["pdf_id"] = pdf_id
        st.session_state["vectorstore"] = vectorstore

    query = st.text_input("Ask a question about the PDF:")

    if query:
        vectorstore = st.session_state["vectorstore"]
        docs = vectorstore.similarity_search(query, k=4)
        context = "\n\n".join(doc.page_content for doc in docs)

        llm = ChatGroq(model=MODEL, temperature=0)
        chain = PROMPT | llm | StrOutputParser()

        try:
            with st.spinner("Thinking..."):
                answer = chain.invoke({"context": context, "question": query})
            st.write("Answer:", answer)
        except RateLimitError:
            st.error("Groq rate limit reached. Wait a moment and try again.")
        except AuthenticationError:
            st.error("Invalid GROQ_API_KEY. Check your .env file.")
        except APIError as err:
            st.error(f"Groq API error: {err}")
