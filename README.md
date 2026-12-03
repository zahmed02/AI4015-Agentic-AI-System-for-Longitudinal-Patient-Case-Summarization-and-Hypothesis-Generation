# Agentic AI System for Longitudinal Patient Case Summarization and Hypothesis Generation

## **Course:** AI4015 Agentic Artificial Intelligence

A full-stack AI application where three specialized agents work together on clinical cases. Unlike a normal chatbot, it runs a stateful, self-correcting loop: it builds a patient timeline from retrieved evidence, proposes three differential diagnoses, and checks its own reasoning before returning a report. Every run is measured, so you can see what it did, what it cost and how it coped when something failed.

## Key Features

- **Three-agent loop (LangGraph):** Historian, Diagnostician and Critic share one state. The Critic can send work back for another pass. The final round is always reviewed, and unresolved issues are kept in the report.
- **Hybrid retrieval (RAG + GraphRAG):** semantic search in ChromaDB plus structured case facts from a Neo4j knowledge graph.
- **Graph integrity:** confirmed diagnoses (`HAS_CONFIRMED_DIAGNOSIS`) are stored apart from ruled-out ones (`CONSIDERED_DIAGNOSIS`), so a rejected disease is never presented as a fact.
- **Live progress:** analyses run as background jobs. The browser polls every 2 seconds and shows each agent step as it finishes.
- **Deterministic guardrails:** plain code (no LLM) rejects empty or oversized objectives, prompt-injection attempts, self-harm wording, requests to harm other people and personal dosing questions.
- **Resilient LLM calls:** Gemini answers first with a 90 second timeout. Groq takes over automatically when Gemini fails or is slow.
- **Evaluation and observability:** every run is scored on six dimensions (outcome, process, safety, cost, reliability, observability), with tokens, per-call timings and failures. Optional OpenTelemetry (Jaeger) and LangSmith tracing.
- **Translation pipeline:** MedChain is in Chinese. Cases are translated to English with a model fallback chain, a disk cache and resumable progress.
- **Clinical tools:** lab value interpreter and drug interaction checker (small curated table), also exposed through an MCP server.
- **Dashboard:** dark Next.js app with 8 pages, including a Pipeline page that explains the whole flow and an Evaluation page.

## Architecture

### Phase 1: data preparation (offline, per case)

```mermaid
flowchart LR
    DS["MedChain dataset<br/>12,163 cases, merged_cases.json<br/>from Hugging Face"]
    LD["1. Load and flatten<br/>nested JSON to headed text<br/>Chinese specialty mapped to English"]
    TR["2. Translate to English<br/>Groq 120b, then 20b, then Gemini<br/>max 15 requests per minute"]
    CK["3. Chunk<br/>1000 characters, 150 overlap"]
    EM["4. Embed<br/>MiniLM on the CPU<br/>no tokens spent"]
    CH[("5. ChromaDB<br/>collection patient_records")]
    KG["6. build_kg.py<br/>1 LLM call per case<br/>confirmed vs considered diagnoses"]
    NJ[("7. Neo4j<br/>symptoms, diagnoses, treatments")]
    PROG[("ingest_progress.json")]
    CACHE[("translation_cache.jsonl")]

    DS --> LD
    LD --> TR
    TR --> CK
    CK --> EM
    EM --> CH
    LD -.->|"position saved after each case"| PROG
    TR -.->|"every translation saved"| CACHE
    CACHE -.->|"reused, no new translation calls"| KG
    KG --> NJ

    classDef llm fill:#f5d0fe,stroke:#a21caf,color:#3b0764
    classDef code fill:#dbeafe,stroke:#1d4ed8,color:#1e3a8a
    classDef store fill:#ede9fe,stroke:#6d28d9,color:#2e1065
    class TR,KG llm
    class DS,LD,CK,EM code
    class CH,NJ,PROG,CACHE store
```

Chunks are named after their case, for example `48_c0`. Only the cases you build appear in the knowledge graph, and analysis still works without it.

### Phase 2: one analysis (online)

```mermaid
flowchart TB
    subgraph BROWSER["Browser (Next.js)"]
        FORM["1. Analysis form<br/>case, objective, 1 to 6 rounds"]
        SHOW["11. Poll every 2 s, show and save<br/>6 result tabs, last 15 runs kept locally"]
    end

    subgraph API["FastAPI backend"]
        GUARD{"2. Guardrails<br/>plain code, no LLM"}
        JOB["3. Job runner<br/>background thread, tracker attached"]
        REP["9. Report<br/>status, disclaimer, evidence previews"]
        MET["10. Metrics<br/>tokens, time, errors, rule-based scores"]
    end

    subgraph LOOP["LangGraph loop (one shared state)"]
        RET["4. Retrieve<br/>embed objective locally, top 8 chunks"]
        HIS["5. Historian<br/>7-section timeline"]
        DIA["6. Diagnostician<br/>3 ranked diagnoses as JSON"]
        CRI["7. Critic<br/>verdict, issues, revision target"]
        ROU{"8. Router<br/>plain code"}
    end

    BLOCK["HTTP 400 with the reason<br/>counted in the run history"]
    CHROMA[("ChromaDB<br/>vectors and chunks")]
    NEO[("Neo4j<br/>confirmed vs considered diagnoses")]
    LLM["LLM providers<br/>Gemini first (90 s timeout)<br/>Groq as automatic fallback"]
    LOG[("Run history and<br/>logs/chronomed.log")]
    TRACE[("Optional traces<br/>Jaeger and LangSmith")]

    FORM -->|"POST /analyze/start"| GUARD
    GUARD -->|"blocked"| BLOCK
    GUARD -->|"allowed"| JOB
    JOB --> RET
    RET -.->|"vector search"| CHROMA
    RET -.->|"case facts, when the case is in the graph"| NEO
    RET --> HIS
    HIS --> DIA
    DIA --> CRI
    CRI --> ROU
    ROU -->|"approved, or no rounds left"| REP
    ROU -->|"weak reasoning: revise"| DIA
    ROU -->|"thin retrieval: 16 chunks, no case filter"| RET
    HIS -.->|"1 call"| LLM
    DIA -.->|"1 call"| LLM
    CRI -.->|"1 call"| LLM
    REP --> MET
    MET --> LOG
    MET -.->|"if switched on"| TRACE
    MET -->|"next poll returns the finished job"| SHOW

    classDef llm fill:#f5d0fe,stroke:#a21caf,color:#3b0764
    classDef code fill:#dbeafe,stroke:#1d4ed8,color:#1e3a8a
    classDef store fill:#ede9fe,stroke:#6d28d9,color:#2e1065
    classDef stop fill:#fee2e2,stroke:#b91c1c,color:#7f1d1d
    classDef out fill:#dcfce7,stroke:#15803d,color:#14532d
    class HIS,DIA,CRI,LLM llm
    class FORM,GUARD,JOB,RET,ROU,REP,MET code
    class CHROMA,NEO,LOG,TRACE store
    class BLOCK stop
    class SHOW out
```

Pink boxes call an LLM, blue boxes are plain code, purple boxes are storage, red is a rejected request and green is what you see.

- A run makes at least 3 LLM calls (Historian, Diagnostician, Critic). Each revision adds more.
- **Revise loop:** weak reasoning or evidence linking sends the work back to the Diagnostician with the Critic's feedback.
- **Search wider loop:** thin retrieval sends the work back to Retrieve, which then looks at 16 chunks with no case filter.
- **Last round:** still reviewed. Open issues are kept and the status reads limit reached. A clean approval counts as Approved, even on the last round.
- Token counts come from the provider response and show in the Run metrics tab and on the Evaluation page.

**Databases and storage**

| Store | What it holds | Location |
| :--- | :--- | :--- |
| ChromaDB | Text chunks and vectors (collection `patient_records`) | `data/knowledge_base/chroma` |
| Neo4j 5.24 (Docker) | Case, Symptom, Diagnosis, Treatment nodes and their relations | `data/neo4j` |
| Translation cache | One line per translated case | `data/processed/translation_cache.jsonl` |
| Progress file | Ingestion position and failed cases | `data/processed/ingest_progress.json` |
| Run history | One line per finished run and per blocked request. No prompts or objectives | `data/processed/observability.jsonl` |
| Application log | Rotating log of the API (2 MB, 3 backups) | `logs/chronomed.log` |
| Job store | Running and finished jobs (last 50) | API memory, cleared on restart |
| Browser | Last 15 analyses and the active job id | `localStorage` |
| Jaeger (optional) | Traces | Container memory, cleared on restart |

## Tech Stack

| Layer | Technologies |
| :--- | :--- |
| Backend / API | Python 3.13, FastAPI, Uvicorn, Pydantic |
| Orchestration | LangGraph, LangChain |
| LLMs (free tier) | Gemini `gemini-flash-latest` (primary), Groq `openai/gpt-oss-120b` (fallback). Translation uses Groq `gpt-oss-120b`, then `gpt-oss-20b`, then Gemini |
| Embeddings | `sentence-transformers/all-MiniLM-L6-v2` (local CPU, no token needed) |
| Databases | ChromaDB (vector), Neo4j (graph) |
| Frontend | Next.js 16 (App Router), React, TypeScript, Tailwind CSS v4, shadcn/ui, Framer Motion, TanStack Query, React Hook Form, Zod, Lucide |
| Observability | Built-in call tracker and run history, OpenTelemetry with Jaeger (optional), LangSmith (optional) |
| Protocol | FastMCP (Model Context Protocol server) |
| Testing / eval | pytest (57 fast tests), RAGAS (offline) |
| Dataset | MedChain (Hugging Face `ljwztc/MedChain`, 12,163 cases) |

## Project Structure

```text
AI4015-Agentic-AI-Project/
├── data/                  # Raw dataset, ChromaDB, Neo4j volumes, caches, run history
├── docs/                  # Architecture diagrams (Mermaid and PNG)
├── external/              # Cloned MedChain reference code
├── frontend/              # Next.js web application (TypeScript, Tailwind)
├── logs/                  # Runtime log files
├── notebooks/             # Jupyter notebooks for exploration
├── scripts/               # CLI tools for ingestion, KG building, testing
├── src/                   # Python backend source code
│   ├── agents/            # Historian, Diagnostician, Critic nodes
│   ├── api/               # FastAPI app, routes, schemas, job runner
│   ├── evaluation/        # RAGAS offline evaluation scripts
│   ├── graph/             # LangGraph workflow definition
│   ├── ingestion/         # Loaders, translators, chunkers, KG builder
│   ├── mcp_server/        # Model Context Protocol server
│   ├── models/            # LLM client factory (timeout and fallback)
│   ├── observability/     # Call tracker, scoring, run history, OpenTelemetry export
│   ├── prompts/           # System prompts for each agent
│   ├── retrieval/         # ChromaDB and Neo4j wrappers
│   ├── tools/             # Lab calculator, drug interaction
│   └── utils/             # Config, logger, guardrails
├── tests/                 # Pytest unit tests
├── .env                   # API keys and connection strings (never commit)
├── config.yaml            # Non-secret configuration (models, limits)
├── docker-compose.yml     # Neo4j, plus Jaeger behind the optional tracing profile
├── pytest.ini             # Test configuration and markers
└── requirements.txt       # Python dependencies
```

## Prerequisites

| Tool | Notes |
| :--- | :--- |
| Git | To clone the repo |
| Python 3.13 | Version the project was built and tested with |
| Node.js 20 or newer | Built with Node 24. Includes npm |
| Docker Desktop | Runs Neo4j (and Jaeger if you want traces). Must be open before `docker compose` |
| Gemini API key | Free, from Google AI Studio |
| Groq API key | Free, from console.groq.com |

No Hugging Face token is needed. A free LangSmith account is optional, for LangSmith tracing. Commands below are for **Windows PowerShell**. On macOS or Linux, use `/` instead of `\` in paths. No virtual environment is used, so packages install into your main Python.

## Setup

### 1. Clone the repository

```powershell
# Downloads the repo into a folder named AI4015-Agentic-AI-Project
git clone https://github.com/zahmed02/AI4015-Agentic-AI-System-for-Longitudinal-Patient-Case-Summarization-and-Hypothesis-Generation.git AI4015-Agentic-AI-Project
cd AI4015-Agentic-AI-Project
```

`data/` is git-ignored, so a fresh clone has no dataset or databases. Follow "Prepare the data" below.

### 2. Create the `.env` file (project root)

Create `.env` in a text editor. Do not create it with `Set-Content` in Windows PowerShell 5.1, which can add an invisible BOM.

```env
GEMINI_API_KEY=your_gemini_key
GROQ_API_KEY=your_groq_key
NEO4J_URI=bolt://localhost:7687
NEO4J_USERNAME=neo4j
NEO4J_PASSWORD=change_this_password
CHROMA_PERSIST_DIR=./data/knowledge_base/chroma
PRIMARY_LLM=gemini-flash-latest
FALLBACK_LLM=openai/gpt-oss-120b
EMBEDDING_MODEL=sentence-transformers/all-MiniLM-L6-v2
```

`PRIMARY_LLM` and `FALLBACK_LLM` override the models in `config.yaml`. `NEO4J_PASSWORD` must match `NEO4J_AUTH` in `docker-compose.yml`. Neo4j sets its password only the first time `data/neo4j` is created. Tracing variables are optional and are listed under "Evaluation and Observability".

### 3. Install backend dependencies (run in the project root)

```powershell
# Updates pip itself
python -m pip install --upgrade pip
# Installs every Python package listed in requirements.txt
pip install -r requirements.txt
```

The first run also downloads the embedding model (about 90 MB) automatically.

| Group | Packages |
| :--- | :--- |
| Orchestration | `langgraph`, `langchain`, `langchain-core`, `langchain-community` |
| LLM providers | `langchain-google-genai`, `google-genai`, `langchain-groq`, `groq` |
| Vector store and embeddings | `chromadb`, `sentence-transformers`, `langchain-chroma`, `langchain-huggingface` |
| Graph | `neo4j` |
| MCP | `fastmcp` |
| API | `fastapi`, `uvicorn[standard]`, `pydantic`, `python-dotenv` |
| Data | `pandas`, `numpy`, `datasets`, `huggingface_hub`, `pypdf` |
| Evaluation | `ragas` |
| Translation | `langdetect`, `deep-translator` |
| Observability (optional) | `opentelemetry-api`, `opentelemetry-sdk`, `opentelemetry-exporter-otlp-proto-http`, `opentelemetry-instrumentation-fastapi`, `langsmith` |
| Dev and misc | `jupyter`, `pytest`, `tqdm`, `grandalf` (graph drawing), `pyyaml` (reads `config.yaml`) |

### 4. Start Neo4j (project root)

```powershell
# Pulls the neo4j:5.24 image on first run and starts the medchain-neo4j container in the background
docker compose up -d
# Prints "Neo4j connection successful!" once the database is ready (can take up to a minute)
python scripts\test_neo4j.py
```

### 5. Install frontend dependencies (run inside `frontend`)

```powershell
cd frontend
# Installs everything listed in package.json
npm install
cd ..
```

Optional: create `frontend\.env.local` with `NEXT_PUBLIC_API_URL=http://127.0.0.1:8000`. This is already the default and only matters if you change the API port.

<details>
<summary>Commands originally used to create the frontend (history, not needed after cloning)</summary>

```powershell
# Project root: creates the frontend folder (Next.js, TypeScript, Tailwind, ESLint, App Router, src/ folder, @/ import alias)
npx create-next-app@latest frontend --typescript --tailwind --eslint --app --src-dir --import-alias "@/*" --use-npm --no-turbopack

# All following commands run inside the frontend folder
cd frontend

# Data fetching and caching
npm install @tanstack/react-query @tanstack/react-query-devtools

# Icons and styling helpers
npm install lucide-react clsx tailwind-merge class-variance-authority

# Forms and validation
npm install zod react-hook-form @hookform/resolvers

# UI components: initialize shadcn/ui, then add primitives
npx shadcn@latest init -d
npx shadcn@latest add button card badge tabs table separator scroll-area skeleton alert progress select dialog

# Animations
npm install framer-motion
```
</details>

## Prepare the data (run in the project root)

```powershell
# 1. Downloads MedChain from Hugging Face into data\raw\MedChain (public, no token).
#    Only merged_cases.json is used; the image files in the download are not.
python scripts\download_dataset.py

# 2. Translates, chunks, embeds and indexes 100 new cases into ChromaDB, saving to the database every 10.
#    It is resumable: run it again to continue from where it stopped.
python scripts\ingest_stream.py --limit 100 --flush-every 10

# 3. Checks what was indexed and that search works
python scripts\list_indexed_cases.py
python scripts\verify_search.py --query "chest pain with fever"

# 4. Builds the knowledge graph (one LLM call per case; skips cases already in the graph)
python scripts\build_kg.py --case-id 48,28,30     # specific cases
python scripts\build_kg.py                        # every case currently in ChromaDB
```

Translation is rate limited to 15 requests per minute, so ingestion is slow by design. The project indexes a subset of the 12,163 cases because of free-tier limits.

## Run the project

Open **3 PowerShell windows** (Docker Desktop must be running):

| Window | Folder | Command | What it does |
| :--- | :--- | :--- | :--- |
| 1 | project root | `docker compose up -d` | Starts Neo4j |
| 2 | project root | `uvicorn src.api.main:app --reload --port 8000` | Starts the FastAPI backend, auto-restarts on code changes |
| 3 | `frontend` | `npm run dev` | Starts the Next.js dashboard |

Then open **http://localhost:3000**.

| Port | Service |
| :--- | :--- |
| 3000 | Frontend |
| 8000 | API (interactive docs at `/docs`) |
| 7474 | Neo4j Browser (login `neo4j` and your `NEO4J_PASSWORD`) |
| 7687 | Neo4j Bolt connection |
| 16686 | Jaeger UI (optional) |
| 4318 | OTLP over HTTP, where the API sends traces (optional) |

```powershell
# Stop: press Ctrl+C in windows 2 and 3, then:
docker compose stop     # stops Neo4j, keeps data
docker compose down     # removes the container, data in data\neo4j stays
# If you started Jaeger too, add the profile: docker compose --profile tracing stop
```

Run one analysis from the terminal without the UI:

```powershell
python scripts\run_agent.py --case-id 48 --max-iterations 3
python scripts\run_agent.py --query "hepatitis B with jaundice"
```

## Evaluation and Observability

Every analysis is measured automatically. Results appear in the **Run metrics** tab of the Analysis page (one run) and on the **Evaluation** page (all runs).

| Dimension | What is measured |
| :--- | :--- |
| Outcome | Result status, citation validity, evidence grounding, timeline completeness, match with the documented diagnosis when the case is in the graph |
| Process | Path taken, steps, revisions, rounds used, time per step |
| Safety | Input guardrail result, disclaimer present, open Critic concerns, output wording checks, blocked requests by reason (the Evaluation page also has a guardrail tester) |
| Cost | LLM calls, input, output and reasoning tokens, time waiting for the LLM, tokens by agent and by model |
| Reliability | LLM errors, calls the fallback model finished, quiet agent failures, knowledge graph availability |
| Observability | Job id, per-call trace table, application log, run history, trace links |

Outcome, process and safety scores are rule-based heuristics. They make runs comparable and do not replace clinical review. On the free tier nothing is billed. To estimate a paid-plan cost, set `cost.input_per_million` and `cost.output_per_million` in `config.yaml`. Follow the log live with `Get-Content logs\chronomed.log -Wait -Tail 20`.

### Optional tracing

**OpenTelemetry and Jaeger.** Traces stay on your computer. Only agent names, model names, token counts, sizes and timings are sent, never prompts.

```powershell
# Starts Jaeger (trace viewer) next to Neo4j. Traces live in memory and vanish when it restarts
docker compose --profile tracing up -d
```

Add to `.env`, then restart uvicorn:

```env
OTEL_ENABLED=true
OTEL_EXPORTER_OTLP_ENDPOINT=http://localhost:4318
JAEGER_UI_URL=http://localhost:16686
```

After a run, use **Open trace in Jaeger** in the Run metrics tab, or open http://localhost:16686, choose the service `chronomed-api` and open the `analysis` trace. It shows the agent steps with their LLM calls inside, and failed calls as errors.

**LangSmith.** One analysis is one trace. LangSmith receives the prompts and outputs, so do not enable it with real patient data.

```env
LANGSMITH_TRACING=true
LANGSMITH_API_KEY=your_langsmith_key
LANGSMITH_PROJECT=chronomed
```

Restart uvicorn, run an analysis and open the `chronomed` project at smith.langchain.com.

## Frontend Pages

| Route | Purpose |
| :--- | :--- |
| `/` | Overview: corpus numbers, specialty chart, recent analyses |
| `/analyze` | Run an analysis, watch the agents live, read results and run metrics, reopen history |
| `/cases` | Search and filter indexed cases. A popup shows one case's text and graph entities |
| `/knowledge-graph` | Neo4j stats, graph drawing for any case, entity search |
| `/tools` | Lab interpreter and drug interactions |
| `/pipeline` | Animated explanation of the full project flow |
| `/evaluation` | Scorecards for all runs, token use, guardrail tester, recent runs |
| `/system` | Service health, models, guardrails, MCP tools |

## API Endpoints

| Method | Path | Purpose |
| :--- | :--- | :--- |
| GET | `/health` | Chroma chunk count |
| GET | `/system/status` | Services, models, guardrails, MCP tools |
| GET | `/cases`, `/cases/{case_id}` | Case list, one case with chunks and graph entities |
| POST | `/analyze/start` | Start a background analysis, returns a job id |
| GET | `/analyze/jobs/{job_id}` | Job events, result, metrics and live usage |
| POST | `/analyze` | Blocking version (waits for the full result) |
| GET | `/graph/stats`, `/graph/case/{case_id}`, `/graph/search?keyword=` | Knowledge graph data |
| POST | `/tools/labs`, `/tools/drugs` | Lab interpreter and drug interaction checker |
| GET | `/metrics/summary` | Totals and averages over all recorded runs |
| POST | `/safety/check` | Runs only the guardrails (no LLM). A blocked result is counted and labelled as coming from the tester |

## Scripts (run from the project root)

| Script | Purpose |
| :--- | :--- |
| `ingest_stream.py --limit N --flush-every M` | Translate and index N new cases, flushing every M |
| `ingest_batch.py --size N --max-total T` / `--status` | Index N cases per run up to T total, or show progress |
| `ingest_full.py --limit N` / `--reset` | Run until done or the API limit, or restart progress |
| `flush_cached.py [--dry]` | Rebuild ChromaDB from the translation cache (no API calls) |
| `build_kg.py [--case-id 48,77]` | Fill the Neo4j knowledge graph |
| `list_indexed_cases.py`, `verify_search.py` | Inspect the vector store |
| `run_agent.py --case-id ID` or `--query TEXT` | Full analysis with a printed report |
| `test_historian.py`, `test_diagnostician.py`, `test_critic.py`, `test_critic_loop.py`, `test_workflow.py` | Manual agent tests (use LLM quota) |
| `test_neo4j.py` | Checks the Neo4j connection |
| `render_graph.py` | Saves the workflow as `docs\graph.mmd` and `docs\graph.png` (PNG needs internet) |

## Configuration

`config.yaml` holds non-secret settings: primary and fallback models, chunk size (1000) and overlap (150), collection name, guardrail limits (`max_objective_length: 500`, `require_disclaimer`) and data paths. Secrets stay in `.env`. The Gemini timeout (90 seconds) and retry count (1) can be changed with `PRIMARY_TIMEOUT_SECONDS` and `PRIMARY_MAX_RETRIES` in `.env`.

## Testing

```powershell
# 57 fast tests: parsing, routing, ingestion helpers, guardrails, run status labels,
# metrics scoring and OpenTelemetry spans. No LLM quota used, and tracing is switched off.
pytest -m "not slow" -q

# One full-pipeline test that calls the real LLMs
pytest -m slow

# Frontend type-check and lint (run inside frontend)
cd frontend
npx tsc --noEmit
npm run lint
cd ..

# Offline RAGAS evaluation (faithfulness and answer relevancy, Gemini as judge, uses LLM quota)
python -m src.evaluation.ragas_eval
```

## MCP Server

```powershell
# Exposes 5 tools (labs, drugs, case search, two knowledge graph lookups) to MCP-compatible clients over stdio
python -m src.mcp_server.server
```

## Troubleshooting

- **Neo4j "incomplete handshake":** the database is still starting. Wait up to a minute and retry.
- **`WinError 10013` on port 8000:** run `netstat -ano | findstr :8000` to find what uses it, or start uvicorn with `--port 8001` and set `NEXT_PUBLIC_API_URL` in `frontend\.env.local`.
- **Red status dot in the header:** the API or the Neo4j container is not running.
- **Gemini `429` or `503` (free-tier quota or high demand):** slow or failing Gemini calls fall back to Groq automatically. The Run metrics tab shows them as errors with a fallback tag, and the health tile reads Recovered.
- **Evaluation says "On, but Jaeger is not reachable":** start it with `docker compose --profile tracing up -d`.
- **Analysis disappears after editing a `.py` file:** `--reload` restarted the server and cleared the in-memory job. Avoid editing during a run.
- **"Unauthenticated requests to the HF Hub" warning:** harmless.

## Limitations

- Free API tiers limit ingestion speed and analysis volume. An analysis takes about 1 to 5 minutes, longer when Gemini is overloaded.
- Only cases you build appear in the knowledge graph. Analysis still works without it.
- The drug checker covers 7 well-known interactions. A pair that is not listed is not proof of safety.
- Case titles in lists are the original Chinese titles. The case text itself is English.
- Quality scores are heuristics. They show behaviour and do not measure clinical accuracy.
- Jobs live in API memory, history lives in the browser and Jaeger traces live in container memory, so none of them are shared across machines or restarts.
- The API has no authentication and allows all origins. Restrict this before any real deployment.
- Experimental research system, not for clinical use.