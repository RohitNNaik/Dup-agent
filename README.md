# 🤖 AI Duplicate Code Agent

An AI-powered monorepo tool that detects semantically duplicate or near-duplicate code across your codebase using embeddings and vector similarity. This agent goes beyond simple text matching to understand the semantic meaning of code, finding functionally similar code even when variable names, formatting, or minor logic differs.

## 🎯 Features

- **Semantic Detection**: Uses AI embeddings to find functionally similar code, not just text matches
- **Multi-Language Support**: JavaScript, TypeScript, Python, Java, Go (extensible)
- **Flexible Providers**: OpenAI API or local ONNX models for embeddings
- **Smart Clustering**: Groups related duplicates using Union-Find algorithm
- **Multiple Output Formats**: Console, JSON, HTML reports
- **Configurable Thresholds**: Adjustable similarity detection (0-100%)
- **Monorepo Architecture**: Modular, scalable design with TypeScript

## 🏗️ Architecture

```
ai-dup-code-agent/
├── apps/
│   ├── cli/          # CLI entry point & commands
│   └── web/          # React dashboard (future)
├── packages/
│   ├── parser/       # AST parsing & function extraction
│   ├── embeddings/   # Embedding generation (OpenAI/local)
│   ├── similarity/   # Cosine similarity & clustering
│   ├── scanner/      # Pipeline orchestration
│   ├── reporter/     # Multi-format output generation
│   └── types/        # Shared TypeScript interfaces
└── infra/            # Docker, CI, configuration
```

## 🔧 How It Works

The agent uses a **5-stage pipeline** to detect duplicate code:

### 1. **Chunking Stage**
- Recursively walks the repository using configurable glob patterns
- Filters files by extensions (`.ts`, `.tsx`, `.js`, `.jsx`, `.py`, etc.)
- Excludes directories like `node_modules`, `dist`, `build`
- Uses AST parsing (Babel) to extract individual functions, methods, and classes
- Creates `CodeChunk` objects with metadata (file path, line numbers, function names)

### 2. **Embedding Stage** 
- Converts each code chunk into high-dimensional vector embeddings
- **Two provider options:**
  - **OpenAI**: Uses `text-embedding-3-small` model (requires API key)
  - **Local**: Uses ONNX model for offline processing
- Processes in batches of 100 to respect API rate limits
- Vectors capture semantic meaning of code functionality

### 3. **Similarity Comparison**
- Computes pairwise cosine similarity between all chunk embeddings
- Default similarity threshold: **90%** (configurable 0-100%)
- Time complexity: O(n²) - optimized for repos up to ~10k chunks
- Creates `DuplicatePair` objects for chunks above threshold

### 4. **Clustering Stage**
- Groups duplicate pairs using **Union-Find (Disjoint Set Union)** algorithm
- Handles transitive relationships: if A≈B and B≈C, then {A,B,C} form one cluster
- Calculates average similarity score per cluster
- Ranks clusters by similarity strength

### 5. **Reporting Stage**
- Generates formatted output in multiple formats
- **Console**: Color-coded results with similarity percentages
- **JSON**: Machine-readable format for CI/CD integration  
- **HTML**: Rich web report with interactive features
- Shows clusters ranked by similarity: 🔴 EXACT (98%+), 🟡 HIGH (93%+), 🔵 SIMILAR

## 🚀 Quick Start

### Prerequisites
- Node.js 18+ 
- pnpm 9.0+
- OpenAI API key (optional - can use local embeddings)

### Installation

```bash
# Clone the repository
git clone https://github.com/RohitNNaik/ai-dup-code-agent.git
cd ai-dup-code-agent

# Install dependencies
pnpm install

# Build all packages
pnpm build
```

### Configuration

Create a `.env` file in the root directory:

```bash
# OpenAI API Configuration (required for OpenAI provider)
OPENAI_API_KEY=sk-proj-your-api-key-here

# Optional Configuration
EMBEDDING_PROVIDER=openai          # or 'local'
REPORTER_FORMAT=console            # console | json | html
INCLUDE_EXTENSIONS=.ts,.tsx,.js,.jsx,.py
EXCLUDE_DIRS=node_modules,dist,build,.git
MAX_FILE_SIZE_KB=500
```

### Usage Examples

```bash
# Basic scan with default settings
pnpm scan -- --path ./my-project

# Custom threshold and output format
pnpm scan -- --path ./src --threshold 0.85 --format json --output results.json

# Use local embeddings (no API key needed)
pnpm scan -- --path ./code --provider local --threshold 0.90

# Scan specific file types
pnpm scan -- --path ./src --extensions .ts,.tsx --exclude dist,node_modules

# Generate HTML report
pnpm scan -- --path ./project --format html --output duplicate-report.html
```

## 🔑 OpenAI API Key Usage

The OpenAI API key is used specifically for generating semantic embeddings:

```typescript
// packages/embeddings/src/providers/openai.ts
const client = new OpenAI({ apiKey: process.env.OPENAI_API_KEY });

export async function openAIEmbed(texts: string[]): Promise<number[][]> {
  const response = await client.embeddings.create({
    model: 'text-embedding-3-small',  // Optimized for code
    input: texts,                     // Array of code chunks
    encoding_format: 'float',         // Dense vector format
  });
  return response.data.map(item => item.embedding);
}
```

**API Usage Details:**
- **Model**: `text-embedding-3-small` (1536 dimensions, optimized for code)
- **Batch Processing**: Processes up to 100 code chunks per API call
- **Rate Limiting**: Built-in batching to respect OpenAI rate limits
- **Cost Efficient**: Only processes unique function/method bodies
- **Fallback**: Can switch to local ONNX model if API is unavailable

## 📦 Package Details

| Package | Description | Key Dependencies |
|---------|-------------|------------------|
| **`@ai-dup-code-agent/cli`** | Command-line interface and entry point | `commander`, `chalk`, `ora` |
| **`@ai-dup-code-agent/parser`** | AST parsing and function extraction | `@babel/parser`, `@babel/traverse` |
| **`@ai-dup-code-agent/embeddings`** | Vector embedding generation | `openai@^4.47.0` |
| **`@ai-dup-code-agent/similarity`** | Cosine similarity and clustering algorithms | Pure TypeScript |
| **`@ai-dup-code-agent/scanner`** | Pipeline orchestration and workflow management | `glob` |
| **`@ai-dup-code-agent/reporter`** | Multi-format output generation | `chalk` for console formatting |
| **`@ai-dup-code-agent/types`** | Shared TypeScript interfaces and types | Type definitions only |

## 🎛️ Configuration Options

### Command Line Options

| Option | Description | Default | Example |
|--------|-------------|---------|---------|
| `--path <path>` | Repository path to scan | `process.cwd()` | `--path ./src` |
| `--threshold <number>` | Similarity threshold (0-1) | `0.90` | `--threshold 0.85` |
| `--format <format>` | Output format | `console` | `--format json` |
| `--output <path>` | Output file path | `stdout` | `--output report.html` |
| `--extensions <list>` | File extensions to scan | `.ts,.tsx,.js,.jsx` | `--extensions .py,.java` |
| `--exclude <dirs>` | Directories to exclude | `node_modules,dist,build` | `--exclude tests,docs` |
| `--provider <provider>` | Embedding provider | `openai` | `--provider local` |

### Environment Variables

| Variable | Description | Default | 
|----------|-------------|---------|
| `OPENAI_API_KEY` | OpenAI API key for embeddings | Required for OpenAI provider |
| `EMBEDDING_PROVIDER` | Default embedding provider | `openai` |
| `REPORTER_FORMAT` | Default output format | `console` |
| `INCLUDE_EXTENSIONS` | Default file extensions | `.ts,.tsx,.js,.jsx` |
| `EXCLUDE_DIRS` | Default excluded directories | `node_modules,dist,build,.git` |
| `MAX_FILE_SIZE_KB` | Maximum file size to process | `500` |

## 🏆 Benefits & Use Cases

### What It Detects
- **Copy-Paste Code**: Functions copied with minor variable name changes
- **Template Patterns**: Similar code generated from templates or scaffolding
- **Algorithm Variations**: Same logic implemented with different approaches
- **Refactored Code**: Code that was moved/renamed but maintains same functionality
- **Library Patterns**: Repeated implementation of similar utility functions

### What Makes It Better
- **Semantic Understanding**: Detects functional similarity, not just text matching
- **Language Agnostic**: Works across multiple programming languages
- **Configurable Sensitivity**: Adjustable thresholds from exact matches to loose similarity
- **Performance Optimized**: Efficient algorithms for large codebases
- **CI/CD Integration**: JSON output format for automated quality gates

### Example Detection

```typescript
// These functions would be detected as duplicates (90%+ similarity):

// File A: utils/formatters.ts
function formatUserName(firstName: string, lastName: string): string {
  if (!firstName || !lastName) return 'Anonymous';
  return `${firstName} ${lastName}`.trim();
}

// File B: helpers/display.ts  
function createDisplayName(first: string, last: string): string {
  if (!first || !last) return 'Unknown User';
  return `${first} ${last}`.trim();
}
```

## 🛠️ Development

### Project Structure
```bash
# Development commands
pnpm dev          # Watch mode for all packages
pnpm build        # Build all packages
pnpm test         # Run test suites
pnpm lint         # ESLint + Prettier
pnpm clean        # Clean build artifacts

# Package-specific development
cd packages/embeddings
pnpm dev          # Watch mode for single package
pnpm test         # Test single package
```

### Adding New Language Support
1. Extend `detectLanguage()` in `packages/parser/src/parse.ts`
2. Add parser logic in `packages/parser/src/extractFunctions.ts`
3. Update type definitions in `packages/types/src/index.ts`

### Adding New Embedding Providers
1. Create provider in `packages/embeddings/src/providers/`
2. Update `embedChunks()` dispatcher in `packages/embeddings/src/embed.ts`
3. Add provider type to `packages/types/src/index.ts`

## 📊 Performance & Scaling

- **Small Projects** (<1k functions): ~30 seconds
- **Medium Projects** (1k-5k functions): 2-5 minutes  
- **Large Projects** (5k-10k functions): 10-15 minutes
- **Memory Usage**: ~100MB + (embedding_count * 1536 * 4 bytes)
- **API Costs**: ~$0.10 per 10k functions (OpenAI text-embedding-3-small)

## 🤝 Contributing

1. Fork the repository
2. Create a feature branch: `git checkout -b feature/new-feature`
3. Make your changes and add tests
4. Run the test suite: `pnpm test`
5. Commit your changes: `git commit -m 'Add new feature'`
6. Push to the branch: `git push origin feature/new-feature`
7. Submit a pull request

## 📄 License

MIT License - see [LICENSE](LICENSE) file for details.

## 🙏 Acknowledgments

- OpenAI for the text-embedding-3-small model
- Babel team for excellent AST parsing tools
- TypeScript and Node.js communities

---

**Built with ❤️ by RohitNNaik** | [GitHub](https://github.com/RohitNNaik) | [Issues](https://github.com/RohitNNaik/ai-dup-code-agent/issues)
