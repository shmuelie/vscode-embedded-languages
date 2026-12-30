---
title: Markdown
description: Enable interactive language tooling and directive-based syntax highlighting inside Markdown fenced code blocks, indented blocks, blockquotes, and YAML frontmatter.
---

# Markdown

Embedded Languages provides language-feature forwarding and directive support inside `markdown` files.

## Fenced Code Blocks

Place a language identifier after an opening backtick (` ``` `) or tilde (`~~~`) fence. Closing fences longer than the opening fence and info-string attributes are handled cleanly:

````markdown
```typescript
interface Greeting {
  message: string;
}

const greeting: Greeting = { message: "Hello, World!" };
```
````

## HTML Directive Comments

Use an HTML directive comment to assign a language to unlabeled fenced code blocks and indented code blocks:

````markdown
<!-- embedded-languages: python -->

```
print("Highlighted via HTML directive")
```

    print("Indented block highlighted via HTML directive")
````

Stop applying the directive to subsequent unlabeled blocks with an empty HTML directive comment:

````markdown
<!-- embedded-languages -->

```
Plain unlabeled code block
```
````

## Blockquotes & Nested YAML

- Directives and fenced code blocks prefixed with blockquote markers (`> `) strip the blockquote prefix before extracting embedded content and map coordinates back accurately.
- YAML code blocks inside Markdown (` ```yaml `) also support nested `# embedded-languages` regions inside their block-scalars.
- YAML frontmatter (`---` at the top of a Markdown file) supports embedded YAML block-scalar directives as well.

## Snippets

The extension contributes Markdown directive snippets for inserting `<!-- embedded-languages: ... -->` start and stop comments.
