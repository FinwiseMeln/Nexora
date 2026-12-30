# Vane Search API Documentation

## Overview

Nexora 1.12.2+nexora.1 supports JSON and newline-delimited JSON. The examples use the container port. The standard Nexora host port is 3030. See the [release checks and upgrade guide](../../../../docs/search-checks.md) for the isolated test setup on port 3131.

## Endpoints

### Get Available Providers and Models

Before making search requests, you'll need to get the available providers and their models.

#### **GET** `/api/providers`

**Full URL**: `http://localhost:3000/api/providers`

Returns providers in configuration order. An entry with `unavailable: true` indicates a temporary catalog failure. Retain a saved choice and retry before asking the user to change providers.

**Response Example:**

```json
{
  "providers": [
    {
      "id": "550e8400-e29b-41d4-a716-446655440000",
      "name": "OpenAI",
      "chatModels": [
        {
          "name": "GPT 4 Omni Mini",
          "key": "gpt-4o-mini"
        },
        {
          "name": "GPT 4 Omni",
          "key": "gpt-4o"
        }
      ],
      "embeddingModels": [
        {
          "name": "Text Embedding 3 Large",
          "key": "text-embedding-3-large"
        }
      ]
    }
  ]
}
```

Use the `id` field as the `providerId` and the `key` field from the models arrays when making search requests.

### Search Query

#### **POST** `/api/search`

**Full URL**: `http://localhost:3000/api/search`

**Note**: Replace `localhost:3000` with your Vane instance URL if running on a different host or port

### Request

The API accepts a JSON object in the request body, where you define the enabled search `sources`, chat models, embedding models, and your query.

#### Request Body Structure

```json
{
  "chatModel": {
    "providerId": "550e8400-e29b-41d4-a716-446655440000",
    "key": "gpt-4o-mini"
  },
  "embeddingModel": {
    "providerId": "550e8400-e29b-41d4-a716-446655440000",
    "key": "text-embedding-3-large"
  },
  "optimizationMode": "speed",
  "sources": ["web"],
  "query": "What is Vane",
  "history": [
    ["human", "Hi, how are you?"],
    ["assistant", "I am doing well, how can I help you today?"]
  ],
  "systemInstructions": "Focus on providing technical details about Vane's architecture.",
  "stream": false
}
```

Use the exact nonempty `providerId` from `/api/providers`. The example uses a sample UUID. Treat provider IDs as opaque strings.

### Request Parameters

- **`chatModel`** (object, required): Defines the chat model to be used for the query. To get available providers and models, send a GET request to `http://localhost:3000/api/providers`.

  - `providerId` (string) identifies the chat provider in `/api/providers`.
  - `key` (string): The model key/identifier (e.g., `gpt-4o-mini`, `llama3.1:latest`). Use the `key` value from the provider's `chatModels` array, not the display name.

- **`embeddingModel`** (object, required): Defines the embedding model for similarity-based searching. To get available providers and models, send a GET request to `http://localhost:3000/api/providers`.

  - `providerId` (string) identifies the embedding provider in `/api/providers`.
  - `key` (string): The embedding model key (e.g., `text-embedding-3-large`, `nomic-embed-text`). Use the `key` value from the provider's `embeddingModels` array, not the display name.

- **`sources`** (array, required): Which search sources to enable. Available values:

  - `web`, `academic`, `discussions` (Reddit only). An empty array disables search engines. Explicit HTTP(S) URLs in the question can still be read. File uploads use the chat endpoint.

- **`optimizationMode`** (string, optional): Specifies the optimization mode to control the balance between performance and quality. Available modes:

  - `speed` (default) and `balanced` use ranked search snippets with different research iteration limits.
    For explicit arXiv date requests, a matching paper may include its first submission date from the arXiv engine. If unavailable, the search can read the matching abstract page and return a located submission quote. A revision or journal publication can have a different date.
  - `quality` selects documents and extracts passages. Extraction can fail even when a search snippet was available.

- **`query`** (string, required): The search query or question.

- **`systemInstructions`** (string, optional): Custom instructions provided by the user to guide the AI's response. These instructions are treated as user preferences and have lower priority than the system's core instructions. For example, you can specify a particular writing style, format, or focus area.

- **`history`** (array, optional): An array of message pairs representing the conversation history. Each pair consists of a role (either 'human' or 'assistant') and the message content. This allows the system to use the context of the conversation to refine results. Example:

  ```json
  [
    ["human", "What is Vane?"],
    ["assistant", "Vane is an AI-powered search engine..."]
  ]
  ```

- **`stream`** (boolean, optional): When set to `true`, enables streaming responses. Default is `false`.

### Response

A search returns one outcome. Read `status` even when the HTTP response is successful.

| Status | Meaning |
| --- | --- |
| `completed` | Generation finished and the basic reference checks passed. This does not establish the truth of every claim. |
| `partial` | Check `reason` for `length`, `interrupted`, `invalid_citation`, `missing_citation`, `conflicting_evidence` or `sources_unavailable`. |
| `stopped` | The caller cancelled the request. A disconnected caller may receive no further bytes. |
| `error` | The request failed, timed out or produced no text. |

#### JSON response

```json
{
  "status": "completed",
  "message": "The limit is 10 kg [1].",
  "sources": [
    {
      "content": "Limit: 10 kg.",
      "metadata": {
        "title": "Example",
        "url": "https://example.org/limits.pdf",
        "kind": "extracted_fact",
        "page": 3,
        "excerpt": "Limit: 10 kg.",
        "start": 0,
        "end": 13
      }
    }
  ],
  "failedSources": []
}
```

Citation numbers start at one and refer to positions in `sources`. The array can include uncited material. A search snippet has kind `snippet`. For located quotations, `start` and exclusive `end` count UTF-16 code units within the extracted page or document. `version` identifies the extracted input and `chunkId` identifies the passage. The source URL may be shared by multiple pages.

`failedSources` includes retrieval and selection diagnostics. `search_error` can identify an individual engine failure even when the search service returned HTTP 200. `embedding_error` indicates that some scores could not be computed. `no_match` means no passage was selected, `rejected_quote` marks an unverifiable quotation, and `extract_error` indicates a failed extraction. A completed answer can still include diagnostics when other sources succeeded. None of these proves that a fact is absent.

If the provider disconnects after returning text, the final message retains the checked fragment with `partial/interrupted`. Invalid or conflicting citations are replaced with `〔не подтверждено источником〕`. A detected weight or percentage without a citation can produce `missing_citation` when retrieved sources exist. The checks are heuristic and do not cover every unit or establish semantic support.

#### Streaming response

Set `stream` to `true`. The response uses `application/x-ndjson; charset=utf-8`. Buffer incomplete lines between reads and parse each complete line as JSON.

```jsonl
{"type":"init","data":"Stream connected"}
{"type":"sources","data":[],"failedSources":[]}
{"type":"response","data":"Draft [99]","provisional":true}
{"type":"done","status":"partial","reason":"invalid_citation","message":"Draft 〔не подтверждено источником〕"}
```

The `sources` event is optional. Append `response.data` to a provisional draft. Replace the draft with `done.message` before saving or copying. A terminal `error` event replaces `done` on failure. Treat a stream ending without either event as interrupted.

### Error handling

Invalid JSON, empty queries, malformed model choices, unsupported source names, modes or history pairs produce HTTP 400. For non-streaming outcomes, a known context overflow (`context_limit`) returns 413, cancellation returns 499 if the caller is still connected, server or empty-response errors return 500 and the five-minute deadline returns 504. Model initialization can fail before a stream opens. After streaming starts, HTTP 200 only confirms a connection. Check the terminal event to determine the outcome.
