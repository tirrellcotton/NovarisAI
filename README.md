# Novaris AI

Novaris AI is a local-first AI workspace built with ASP.NET Core MVC and [Ollama](https://ollama.com/). Use it to write, analyze data, compare documents, plan projects, study, and develop software without sending prompts to a hosted AI provider.

The app uses the Novaris Software Style, with the circular network logo, Aurelius Light and Orbital Dark themes, and locally served Space Grotesk, Inter, and JetBrains Mono fonts.

## Features

- Runs against local Ollama models.
- Streams responses into the chat interface.
- Optionally searches nine built-in public MCP providers or trusted custom servers while Ollama generates the reply.
- Persists conversations and messages in a local SQLite database.
- Renders model responses as sanitized Markdown with syntax highlighting.
- Automatically uses the recommended model for each assistant mode.
- Follows the system color theme until the user chooses a theme, then remembers that choice in browser storage.
- Uses a responsive ASP.NET Core MVC interface.

## Hybrid workspace

Chat opens with a searchable sidebar of saved conversations, grouped by date. The first 80 characters of the first user prompt form the searchable title. Use **New chat** to start a separate conversation. Hover over a saved chat or focus it with the keyboard to reveal its **Delete chat** button on the right. On touchscreens the button stays visible. The header trash button targets the current chat. Both controls show the chat title and ask for confirmation before permanently deleting it and its saved attachments. Press **Escape** or choose **Cancel** to keep the chat.

When session storage is available, the current browser tab remembers unsent text separately for each saved chat and for **New chat**. Sending the prompt or deleting its chat clears that draft. Selected files are never stored in browser drafts. Reselect them after navigating away.

Hover over a layout button or press **Tab** to focus it and see a tooltip. Press **Escape** to dismiss the tooltip.

### Chat

New chats start in **General** with **Gemma 4 E2B**. Open the assistant picker in the composer to search 39 modes or browse seven categories. Star assistants to save them as favorites. The browser remembers favorites and your five most recent selections in local storage.

After stopping a response or encountering a model error, select **Retry** to reuse the saved prompt and its attachments. This also works when you reopen an unanswered chat. With the composer empty, **Send** or **Enter** with **Enter to send** enabled does the same thing. You can type a different prompt and send it instead.

The welcome screen offers six starters. Select **Summarize a document**, **Analyze data**, **Improve writing**, **Plan a project**, **Explain a concept**, or **Review code** to activate the matching assistant and its assigned model. If the composer contains text, choose **Insert starter** to put the suggestion above your text, **Replace draft** to start over, or **Cancel** to keep your draft and current assistant. Nothing is sent until you submit it.

![Chat in Aurelius Light with six starter prompts and the General assistant](Documentation/screenshots/chat-general.png)

### Optional MCP research

Open **MCP servers** in the sidebar or choose **Manage MCP servers** in the research menu beside the assistant picker. Enable a trusted server, then choose a mode. Server permissions and mode persist in this browser across chats. All servers start disabled.

| Mode | Chat behavior |
| --- | --- |
| Offline (default) | Makes no MCP requests for answers. You can still explicitly test a server. |
| Hybrid | Looks up recognized topics and requests for current information, documentation or sources. Other questions go straight to Ollama. |
| Online | Attempts research for each eligible question. If no compatible server is enabled or a lookup fails, the response includes a local-answer notice. |

If a lookup fails, the **Local answer** notice names the provider and suggests a next step. For a rate limit (HTTP 429), try again later or choose another provider. For an access denial (HTTP 401 or 403), check whether the provider still accepts anonymous requests. Use **Test connection** to check tool availability without sending a question. A successful test does not guarantee a later search will succeed.

Hybrid uses keywords to select one provider per question. Try these examples after enabling the corresponding server.

| Provider | Example question |
| --- | --- |
| [Microsoft Learn](https://learn.microsoft.com/en-us/training/support/mcp-developer-reference) | Which .NET SDK does dotnet use? |
| [Cloudflare Docs](https://github.com/cloudflare/mcp-server-cloudflare) | What are Cloudflare Workers? |
| [OpenAI Docs](https://developers.openai.com/learn/docs-mcp) | How do I stream responses from the OpenAI API? |
| [Exa Web Search](https://exa.ai/mcp) | Search the web for NASA Artemis |
| [Open-Meteo weather](https://github.com/cyanheads/open-meteo-mcp-server) | What is the weather in Chicago today? |
| [Wikipedia](https://github.com/cyanheads/wikipedia-mcp-server) | Search Wikipedia for Ada Lovelace |
| [Wikidata](https://github.com/cyanheads/wikidata-mcp-server) | Search Wikidata for Chicago |
| [arXiv](https://github.com/cyanheads/arxiv-mcp-server) | Find arXiv papers on transformers |
| [Hacker News](https://github.com/cyanheads/hn-mcp-server) | Hacker News about Rust |

The last five servers are community-hosted by cyanheads. Public servers may rate-limit requests. Check each provider's terms before commercial use. For weather, include the city explicitly. Forecasts use the first geocoding match and cover seven days.

Use **Add server** for anonymous public HTTPS MCP endpoints with Streamable HTTP. Enter a name and URL, test the connection, and approve the search tools you trust. Custom tools must advertise read-only access and accept one string query field (`query`, `search`, `q`, `search_query`, `searchTerm` or `question`). Tool descriptions and read-only declarations come from the server. Use **Edit** to retest and change permissions. Credentials, query strings, redirects, private networks and local processes are unsupported.

**Privacy.** A lookup can send your entire current question to one enabled provider, including when retrying a message. Questions longer than 1,024 characters skip research. MCP receives no previous messages or attachment data. Weather lookups send a location and forecast parameters only to the enabled weather provider. For other queries, if the selected provider is disabled, routing tries enabled Exa, the first enabled custom provider, or a sole enabled non-weather provider, in that order. A failed request falls back to Ollama locally. Ollama receives results as untrusted context. The provider and available source links are saved with the answer. Review the links before relying on generated claims.

### Split View

Split View follows the latest completed reply. Select **Open in workspace** on a particular reply to keep it in view during follow-up questions.

Here, the model comparison stays open on the right while the conversation continues on the left. On screens up to 900 px wide, switch between **Chat** and **Response** in the header. Expand the response from its toolbar for more reading space.

![Split View in Orbital Dark with a pinned comparison chart](Documentation/screenshots/split-code-review.png)

### Workspace

Use **Workspace** to read the selected response at full width. Press **Escape** to return to Chat once any tooltip is dismissed.

![Workspace in Aurelius Light with the same comparison chart expanded to full width](Documentation/screenshots/workspace.png)

The workspace displays sanitized Markdown and supports copying or inspecting the source. **Show chart** is available for simple two-column tables with 2–20 rows of nonnegative quantities in the same unit and at least one positive value. **Show table** restores the original data.

## Supported models

Install the Ollama models assigned to the [assistant modes](#assistant-modes) you plan to use. Install all five to use every mode.

| Model | Ollama tag | Best for |
| --- | --- | --- |
| Qwen Coder 7B | `qwen2.5-coder:7b` | Fast, lightweight coding questions and snippets. |
| Qwen Coder 14B | `qwen2.5-coder:14b` | More involved implementation, debugging, and code reasoning. |
| Gemma 4 E2B | `gemma4:e2b` | Everyday questions, explanations, drafting, and summaries. Used by General mode. |
| Phi-4 | `phi4` | Math, analysis, logic, and technical problem solving. |
| Phi-4 mini Reasoning | `phi4-mini-reasoning:3.8b` | Lightweight reasoning for multi-step math and logic problems. |

### Reasoning

**Gemma 4 E2B** has a **Reasoning** checkbox beside **Enter to send**. It starts checked. Leave it on for complex questions or turn it off to skip the extra thinking step. Hover over the label or focus the checkbox for an explanation. The setting lasts until you reload or open another chat.

Among the supported models, only Gemma 4 E2B offers an [Ollama thinking switch](https://docs.ollama.com/capabilities/thinking). The Phi-4 and Qwen models omit this control, including Phi-4 mini Reasoning.

![Reasoning enabled for Gemma 4 E2B with its tooltip in Orbital Dark](Documentation/screenshots/reasoning.png)

## Assistant modes

The assistant determines the model shown in the header. See the [assistant prompt reference](Documentation/Assistant-Prompts.md) for the shared instructions, specialized system prompts, model assignments, and temperatures for all 39 assistants.

![Writing assistants with two favorites in Aurelius Light](Documentation/screenshots/assistant-picker.png)

| Category | Assistant modes | Assigned model |
| --- | --- | --- |
| General | General, Brainstorming | Gemma 4 E2B |
| General | Planning, Decision Making | Phi-4 |
| Writing | Professional Writing, Creative Writing, Proofreading, Email Assistant, Summarization | Gemma 4 E2B |
| Writing | Technical Writing | Qwen Coder 7B |
| Analysis | Data Analysis, Analytical Reasoning, Technical Problem Solving | Phi-4 |
| Analysis | Math, Logical Reasoning | Phi-4 mini Reasoning |
| Documents | Document Analysis, Document Comparison | Phi-4 |
| Documents | Document Summarization, Information Extraction | Gemma 4 E2B |
| Business | Business Analyst, Project Management, Requirements Analysis, SWOT Analysis | Phi-4 |
| Business | Meeting Notes, Marketing Assistant | Gemma 4 E2B |
| Learning | Personal Tutor, Study Guide, Quiz Generator, Explain a Concept | Gemma 4 E2B |
| Learning | Research Assistant | Phi-4 |
| Development | .NET Developer, Front End Developer, Python Developer, Unit Tests, Databases, Documentation | Qwen Coder 7B |
| Development | Code Review, Software Architecture, Debugging | Qwen Coder 14B |

You can paste text or attach files in any assistant mode. For **Document Comparison**, give each version a distinct filename. Audio transcription is unavailable.

## Attach files

Hover over, focus or tap the question mark beside the paperclip to see supported file types, upload limits and the remaining extracted-text allowance. The allowance updates after the server saves the files.

Use the paperclip or drop files onto the composer. Review the names and sizes, remove any files you don't want to send, then type a question and send it. For example, attach `report.py` and `input.csv` and ask which columns the script requires.

- Text and source files must use UTF-8. Supported extensions are `.txt`, `.md`, `.cs`, `.cshtml`, `.py`, `.js`, `.ts`, `.html`, `.css`, `.json`, `.sql`, `.xml` and `.csv`.
- Documents can be text PDFs (up to 200 pages), Word `.docx`, Excel `.xlsx` or PowerPoint `.pptx`. The reader extracts body paragraphs, worksheet values and slide text. It uses saved formula results without recalculating them. PDF layout and complex tables can lose formatting. Scans, images, encrypted documents and macro-enabled formats are unsupported.
- Send up to five files per message, 10 MiB each and 25 MiB combined. The chat accepts 16,000 extracted characters across its files. If a batch exceeds the limit, send a shorter excerpt or start a new chat. Actual model context depends on the Ollama configuration and conversation length.
- Files are read as reference material. Novaris AI does not run uploaded code. Only use trusted documents and review model answers, since file contents may contain misleading instructions.
- Novaris AI saves filenames, sizes and extracted text with the message for follow-ups and retries. It sends filenames and text to the configured Ollama endpoint with chat history. The original upload is not retained. Deleting a chat removes its attachment records from the active database. Older backups may still contain the text.

## Standalone Windows installation

Follow the [Windows installation guide](Documentation/Windows-Installation.md) to install Novaris AI outside the repository, migrate saved conversations, update the desktop shortcut, or roll back an update.

Reserve port `5118` for the installed app and use a different port for development. Run one setup operation at a time and wait for it to finish before opening the desktop shortcut. For installer changes, run the [Windows regression suite](Documentation/Windows-Installation.md#test-changes-to-the-installer).

## Prerequisites

- [.NET 11 SDK](https://dotnet.microsoft.com/download)
- [Ollama](https://ollama.com/) running locally

## Getting started

1. Clone the repository and enter the project folder.

   ```bash
   git clone <your-repository-url>
   cd NovarisAI
   ```

2. Start Ollama. The desktop app normally starts its local server automatically. To confirm that it is available, run:

   ```bash
   ollama list
   ```

3. Download one or more supported models. For example:

   ```bash
   ollama pull qwen2.5-coder:7b
   ollama pull qwen2.5-coder:14b
   ollama pull gemma4:e2b
   ollama pull phi4
   ollama pull phi4-mini-reasoning:3.8b
   ```

4. Restore and run the web application:

   ```bash
   dotnet restore
   dotnet run --project NovarisAI.Web
   ```

5. Open the HTTPS URL shown in the console, choose an assistant mode, and check that the model shown in the header is installed.

## Configuration

Ollama connection settings live in [`NovarisAI.Web/appsettings.json`](NovarisAI.Web/appsettings.json):

```json
"Ollama": {
  "BaseUrl": "http://localhost:11434"
}
```

`BaseUrl` is used to reach the local Ollama server. The server determines the model for each request from the assistant catalog.

## Project structure

```text
NovarisAI.Core/       Shared models, configuration, and interfaces
NovarisAI.Services/   Ollama client and assistant catalog
NovarisAI.Web/        ASP.NET Core MVC application, UI, SQLite data access
Documentation/        Project notes and setup guide
```

[`AssistantCatalog.cs`](NovarisAI.Services/AssistantCatalog.cs) defines mode names, categories, descriptions, suggested prompts, model assignments, temperatures, and system instructions. [`PromptPreset.cs`](NovarisAI.Core/Models/PromptPreset.cs) defines the mode identifiers.

At startup, the web app creates its SQLite database automatically at `NovarisAI.Web/Data/novaris.db`. This data stays on the local machine and is excluded from source control.

## Development

The shared [Novaris theme tokens and SVG assets](NovarisAI.Web/wwwroot/novaris) come from the Novaris UI Starter Kit v1.0. Use those tokens in site components and verify visual changes in both themes at desktop and mobile sizes.

Build the full solution:

```bash
dotnet build NovarisAI.slnx
dotnet run --project Tests/ResearchChecks
```

Run the TypeScript check and client tests from `NovarisAI.Web` with the project's development dependencies available.

```bash
npm run typecheck
npm run test:client
```

After building, run `node NovarisAI.Web/tests/workspace.playwright.cjs` from the repository root. The smoke test uses an existing Playwright installation and Chromium. Set `PLAYWRIGHT_MODULE` and `PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH` if they are outside the default search paths. Set `NOVARIS_VERIFY_ASSEMBLY` for a custom web DLL location. The test launches the MVC app with a temporary SQLite database via `Novaris__DataDirectory`, simulates Ollama on loopback and saves screenshots under `.artifacts/HybridQA`.

Run the application with hot reload:

```bash
dotnet watch --project NovarisAI.Web
```

## Notes

- Novaris AI sends prompts and conversation context to the configured Ollama endpoint. With the default configuration, this is `localhost`.
- Model availability, response quality, and speed depend on the models installed locally and the machine's available CPU, memory, and GPU resources.
- The application sanitizes rendered Markdown, but model output should still be reviewed before use in production code or operational decisions.

## License

Novaris AI is licensed under the [MIT License](LICENSE). Third-party libraries and fonts retain their original licenses.

PDF extraction uses [PdfPig](https://github.com/UglyToad/PdfPig) under [Apache 2.0](NovarisAI.Web/ThirdParty/PdfPig/LICENSE) with [third-party notices](NovarisAI.Web/ThirdParty/PdfPig/NOTICES.txt). The pinned prerelease contains the [upstream recursion fix](https://github.com/UglyToad/PdfPig/commit/d1d74b19f2b4714ead5eef364fea51ee51a21e0b). Review the pin when a stable release includes the fix. The app reads PDFs in a child process with a 15-second timeout and 256 MiB managed heap limit. This is a reliability precaution, not an OS sandbox.
