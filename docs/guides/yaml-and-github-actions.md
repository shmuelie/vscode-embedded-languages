---
title: YAML & GitHub Actions
description: Use inline comments, directives, stop comments, and snippets to highlight and run language tooling inside YAML and GitHub Actions workflow block-scalars.
---

# YAML & GitHub Actions

Embedded Languages supports both `yaml` files and `github-actions-workflow` files.

## Inline Block-Scalar Comments

Place a comment containing a language identifier immediately after a YAML block-scalar indicator (`|` or `>`):

```yaml
script: | # python
  def greet(name: str) -> str:
      return f"Hello, {name}!"
```

Folded scalars (`>`), chomping indicators (`|-`, `|+`, `>-`, `>+`), and explicit indentation indicators (`|2`, `>2`) are supported. Explicit indentation is computed relative to sequence entry markers (`- `) as well as mapping keys.

## Directive Comments

To apply a language to multiple consecutive block-scalars without repeating inline comments, add a directive comment:

```yaml
# embedded-languages: typescript
build: |
  const version: string = "1.0.0";
  console.log(version);

test: |
  const passed: boolean = true;
```

An inline comment on an individual block overrides the active directive for that block only.

## Stop Comments

Place an empty directive comment to stop highlighting subsequent unlabeled block-scalars:

```yaml
# embedded-languages
notes: |
  Plain YAML text without embedded highlighting.
```

## Snippets

The extension contributes directive snippets for both `yaml` and `github-actions-workflow` documents so you can quickly insert start and stop `# embedded-languages` directives.
