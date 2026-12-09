import packageJson from "@package";

export const SUB_INCLUDE_CONFIG = "include";
export const INCLUDE_CONFIG = `${packageJson.name}.${SUB_INCLUDE_CONFIG}`;
export const SUB_VIRTUAL_DOCUMENT_STRATEGY_CONFIG = "virtualDocumentStrategy";
export const VIRTUAL_DOCUMENT_STRATEGY_CONFIG = `${packageJson.name}.${SUB_VIRTUAL_DOCUMENT_STRATEGY_CONFIG}`;
export const SUB_LANGUAGE_FEATURES_CONFIG = "languageFeatures";
export const LANGUAGE_FEATURES_CONFIG = `${packageJson.name}.${SUB_LANGUAGE_FEATURES_CONFIG}`;
export const VIRTUAL_DOCUMENT_SCHEME = "embedded-languages";
export const PRE_RELEASE = process.env.PRE_RELEASE === "true";

export type HostParserFamily = "yaml" | "markdown";

export interface HostLanguageSpec {
  languageId: string;
  scopeName: string;
  parserFamily: HostParserFamily;
}

export const HOST_LANGUAGES: readonly HostLanguageSpec[] = [
  { languageId: "yaml", parserFamily: "yaml", scopeName: "source.yaml" },
  {
    languageId: "github-actions-workflow",
    parserFamily: "yaml",
    scopeName: "source.github-actions-workflow",
  },
  {
    languageId: "markdown",
    parserFamily: "markdown",
    scopeName: "text.html.markdown",
  },
];

export const HOST_LANGUAGE_IDS = HOST_LANGUAGES.map((h) => h.languageId);

export const getHostLanguageSpec = (
  languageId: string,
): HostLanguageSpec | undefined =>
  HOST_LANGUAGES.find((h) => h.languageId === languageId);

export type VirtualDocumentStrategy = "tempFiles" | "inMemory";

export const DEFAULT_VIRTUAL_DOCUMENT_STRATEGY: VirtualDocumentStrategy =
  "tempFiles";

export type Languages = {
  [key: string]: {
    name: string;
    scopeName: string;
    stripIndent: boolean;
    languageId?: string;
  };
};

export interface LanguageFeaturesConfig {
  enabled: boolean;
  completion: boolean;
  hover: boolean;
  signatureHelp: boolean;
  formatting: boolean;
  navigation: boolean;
  codeActions: boolean;
  inlayHints: boolean;
  semanticTokens: boolean;
  diagnostics: boolean;
}

export const DEFAULT_LANGUAGE_FEATURES_CONFIG: LanguageFeaturesConfig = {
  codeActions: true,
  completion: true,
  diagnostics: true,
  enabled: true,
  formatting: true,
  hover: true,
  inlayHints: true,
  navigation: true,
  semanticTokens: true,
  signatureHelp: true,
};

export const STANDARD_SEMANTIC_TOKEN_TYPES: readonly string[] = [
  "namespace",
  "type",
  "class",
  "enum",
  "interface",
  "struct",
  "typeParameter",
  "parameter",
  "variable",
  "property",
  "enumMember",
  "event",
  "function",
  "method",
  "macro",
  "keyword",
  "modifier",
  "comment",
  "string",
  "number",
  "regexp",
  "operator",
  "decorator",
];

export const STANDARD_SEMANTIC_TOKEN_MODIFIERS: readonly string[] = [
  "declaration",
  "definition",
  "readonly",
  "static",
  "deprecated",
  "abstract",
  "async",
  "modification",
  "documentation",
  "defaultLibrary",
];

export const LANGUAGE_EXTENSIONS: Record<string, string> = {
  bat: "bat",
  bibtex: "bib",
  c: "c",
  clojure: "clj",
  coffeescript: "coffee",
  cpp: "cpp",
  csharp: "cs",
  css: "css",
  "cuda-cpp": "cu",
  dart: "dart",
  diff: "diff",
  dockercompose: "yaml",
  dockerfile: "dockerfile",
  fsharp: "fs",
  "github-actions-workflow": "yaml",
  go: "go",
  groovy: "groovy",
  handlebars: "hbs",
  hlsl: "hlsl",
  html: "html",
  ini: "ini",
  jade: "pug",
  java: "java",
  javascript: "js",
  javascriptreact: "jsx",
  json: "json",
  jsonc: "jsonc",
  jsonl: "jsonl",
  julia: "jl",
  latex: "tex",
  less: "less",
  log: "log",
  lua: "lua",
  makefile: "mk",
  markdown: "md",
  "markdown-math": "md",
  "objective-c": "m",
  "objective-cpp": "mm",
  perl: "pl",
  php: "php",
  "pip-requirements": "txt",
  powershell: "ps1",
  properties: "properties",
  python: "py",
  r: "r",
  raku: "raku",
  razor: "cshtml",
  restructuredtext: "rst",
  ruby: "rb",
  rust: "rs",
  scss: "scss",
  shaderlab: "shader",
  shellscript: "sh",
  sql: "sql",
  swift: "swift",
  tex: "tex",
  typescript: "ts",
  typescriptreact: "tsx",
  vb: "vb",
  xml: "xml",
  xsl: "xsl",
  yaml: "yaml",
};

/* eslint sort-keys: ["error", "asc"] */
export const LANGUAGES = {
  bat: "source.batchfile",
  bibtex: "text.bibtex",
  c: "source.c",
  "c#": {
    name: "csharp",
    scopeName: "source.cs",
  },
  "c\\+\\+": {
    name: "cpp",
    scopeName: "source.cpp",
  },
  clojure: "source.clojure",
  coffee: {
    name: "coffeescript",
    scopeName: "source.coffee",
  },
  cpp: "source.cpp",
  csharp: "source.cs",
  css: "source.css",
  cuda: {
    name: "cuda-cpp",
    scopeName: "source.cuda-cpp",
  },
  dart: "source.dart",
  diff: {
    scopeName: "source.diff",
    stripIndent: true,
  },
  dockercompose: {
    scopeName: "source.yaml",
    stripIndent: true,
  },
  dockerfile: "source.dockerfile",
  "f#": {
    name: "fsharp",
    scopeName: "source.fsharp",
  },
  fsharp: "source.fsharp",
  go: "source.go",
  groovy: "source.groovy",
  handlebars: "text.html.handlebars",
  hlsl: "source.hlsl",
  html: "text.html.derivative",
  ini: "source.ini",
  jade: "text.pug",
  java: "source.java",
  javascript: "source.js",
  js: {
    name: "javascript",
    scopeName: "source.js",
  },
  json: "source.json",
  jsonc: "source.json.comments",
  jsonl: "source.json.lines",
  jsx: {
    name: "javascriptreact",
    scopeName: "source.js.jsx",
  },
  julia: "source.julia",
  latex: {
    scopeName: "text.tex.latex",
    stripIndent: true,
  },
  less: "source.css.less",
  log: "text.log",
  lua: "source.lua",
  make: {
    name: "makefile",
    scopeName: "source.makefile",
  },
  makefile: "source.makefile",
  markdown: {
    scopeName: "text.html.markdown",
    stripIndent: true,
  },
  math: {
    name: "markdown-math",
    scopeName: "text.html.markdown.math",
  },
  objc: {
    name: "objective-c",
    scopeName: "source.objc",
  },
  objcpp: {
    name: "objective-cpp",
    scopeName: "source.objcpp",
  },
  perl: "source.perl",
  php: "text.html.php",
  pip: {
    name: "pip-requirements",
    scopeName: "source.pip-requirements",
  },
  powerfx: {
    name: "javascript",
    scopeName: "source.js",
  },
  powershell: "source.powershell",
  properties: "source.ini",
  py: {
    name: "python",
    scopeName: "source.python",
  },
  python: "source.python",
  r: "source.r",
  raku: "source.perl.6",
  razor: "text.html.cshtml",
  regex: "source.js.regexp",
  requirements: {
    name: "pip-requirements",
    scopeName: "source.pip-requirements",
  },
  rst: {
    name: "restructuredtext",
    scopeName: "source.rst",
  },
  ruby: "source.ruby",
  rust: "source.rust",
  scss: "source.css.scss",
  shaderlab: "source.shaderlab",
  shell: {
    name: "shellscript",
    scopeName: "source.shell",
  },
  sql: "source.sql",
  swift: "source.swift",
  tex: "text.tex",
  ts: {
    name: "typescript",
    scopeName: "source.ts",
  },
  tsx: {
    name: "typescriptreact",
    scopeName: "source.tsx",
  },
  typescript: "source.ts",
  vb: "source.asp.vb.net",
  xml: "text.xml",
  xsl: "text.xml.xsl",
  yaml: {
    scopeName: "source.yaml",
    stripIndent: true,
  },
};
