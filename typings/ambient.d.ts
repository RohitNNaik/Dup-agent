// ─────────────────────────────────────────────────────────────────
// Ambient type stubs for external packages that may not be installed.
// These satisfy the TypeScript compiler until `pnpm install` succeeds.
// ─────────────────────────────────────────────────────────────────

declare module '@babel/parser' {
  function parse(code: string, options?: object): unknown;
  export { parse };
}

declare module '@babel/traverse' {
  function traverse(ast: unknown, visitors: object): void;
  export default traverse;
}

declare module 'openai' {
  interface EmbeddingCreateParams {
    model: string;
    input: string[];
    encoding_format?: string;
  }
  interface EmbeddingData {
    index: number;
    embedding: number[];
  }
  interface CreateEmbeddingResponse {
    data: EmbeddingData[];
  }
  interface Embeddings {
    create(params: EmbeddingCreateParams): Promise<CreateEmbeddingResponse>;
  }
  class OpenAI {
    constructor(options: { apiKey?: string });
    embeddings: Embeddings;
  }
  export default OpenAI;
}

declare module 'glob' {
  interface GlobOptions {
    cwd?: string;
    absolute?: boolean;
    ignore?: string[];
    [key: string]: unknown;
  }
  function glob(pattern: string, options?: GlobOptions): Promise<string[]>;
  export { glob };
}

declare module 'chalk' {
  interface ChalkChain {
    (...text: unknown[]): string;
    bold: ChalkChain;
    dim: ChalkChain;
    italic: ChalkChain;
    underline: ChalkChain;
    red: ChalkChain;
    green: ChalkChain;
    yellow: ChalkChain;
    blue: ChalkChain;
    cyan: ChalkChain;
    white: ChalkChain;
    gray: ChalkChain;
    grey: ChalkChain;
    bgRed: ChalkChain;
    bgGreen: ChalkChain;
    bgYellow: ChalkChain;
    bgBlue: ChalkChain;
  }
  const chalk: ChalkChain;
  export default chalk;
}

declare module 'commander' {
  type ActionHandler = (opts: Record<string, unknown>, ...args: unknown[]) => void | Promise<void>;
  class Command {
    constructor(name?: string);
    name(str: string): this;
    description(str: string): this;
    version(str: string): this;
    addCommand(cmd: Command): this;
    command(name: string): Command;
    requiredOption(flags: string, description: string, defaultValue?: string): this;
    option(flags: string, description: string, defaultValue?: unknown): this;
    action(fn: ActionHandler): this;
    parse(argv?: string[]): this;
  }
  export { Command };
}

declare module 'ora' {
  interface Ora {
    text: string;
    start(text?: string): this;
    succeed(text?: string): this;
    fail(text?: string): this;
    warn(text?: string): this;
    info(text?: string): this;
    stop(): this;
  }
  function ora(options?: string | { text?: string }): Ora;
  export default ora;
}
