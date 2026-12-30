---
title: Supported Languages
description: Built-in language aliases and VS Code language IDs supported by Embedded Languages for TextMate highlighting and interactive LSP tooling.
---

# Supported Languages

Embedded Languages ships build-time TextMate injection grammars covering 60+ language identifiers and aliases (50+ languages).

## Built-In Language Aliases

| Identifier / Alias            | VS Code Language ID | TextMate Scope            |
| ----------------------------- | ------------------- | ------------------------- |
| `bat`                         | `bat`               | `source.batchfile`        |
| `bibtex`                      | `bibtex`            | `text.bibtex`             |
| `c`                           | `c`                 | `source.c`                |
| `c#`, `csharp`                | `csharp`            | `source.cs`               |
| `c++`, `cpp`                  | `cpp`               | `source.cpp`              |
| `clojure`                     | `clojure`           | `source.clojure`          |
| `coffee`                      | `coffeescript`      | `source.coffee`           |
| `css`                         | `css`               | `source.css`              |
| `cuda`                        | `cuda-cpp`          | `source.cuda-cpp`         |
| `dart`                        | `dart`              | `source.dart`             |
| `diff`                        | `diff`              | `source.diff`             |
| `dockercompose`               | `dockercompose`     | `source.yaml`             |
| `dockerfile`                  | `dockerfile`        | `source.dockerfile`       |
| `f#`, `fsharp`                | `fsharp`            | `source.fsharp`           |
| `go`                          | `go`                | `source.go`               |
| `groovy`                      | `groovy`            | `source.groovy`           |
| `handlebars`                  | `handlebars`        | `text.html.handlebars`    |
| `hlsl`                        | `hlsl`              | `source.hlsl`             |
| `html`                        | `html`              | `text.html.derivative`    |
| `ini`, `properties`           | `ini`, `properties` | `source.ini`              |
| `jade`                        | `jade`              | `text.pug`                |
| `java`                        | `java`              | `source.java`             |
| `javascript`, `js`, `powerfx` | `javascript`        | `source.js`               |
| `json`                        | `json`              | `source.json`             |
| `jsonc`                       | `jsonc`             | `source.json.comments`    |
| `jsonl`                       | `jsonl`             | `source.json.lines`       |
| `jsx`                         | `javascriptreact`   | `source.js.jsx`           |
| `julia`                       | `julia`             | `source.julia`            |
| `latex`                       | `latex`             | `text.tex.latex`          |
| `less`                        | `less`              | `source.css.less`         |
| `log`                         | `log`               | `text.log`                |
| `lua`                         | `lua`               | `source.lua`              |
| `make`, `makefile`            | `makefile`          | `source.makefile`         |
| `markdown`                    | `markdown`          | `text.html.markdown`      |
| `math`                        | `markdown-math`     | `text.html.markdown.math` |
| `objc`                        | `objective-c`       | `source.objc`             |
| `objcpp`                      | `objective-cpp`     | `source.objcpp`           |
| `perl`                        | `perl`              | `source.perl`             |
| `php`                         | `php`               | `text.html.php`           |
| `pip`, `requirements`         | `pip-requirements`  | `source.pip-requirements` |
| `powershell`                  | `powershell`        | `source.powershell`       |
| `py`, `python`                | `python`            | `source.python`           |
| `r`                           | `r`                 | `source.r`                |
| `raku`                        | `raku`              | `source.perl.6`           |
| `razor`                       | `razor`             | `text.html.cshtml`        |
| `regex`                       | `regex`             | `source.js.regexp`        |
| `rst`                         | `restructuredtext`  | `source.rst`              |
| `ruby`                        | `ruby`              | `source.ruby`             |
| `rust`                        | `rust`              | `source.rust`             |
| `scss`                        | `scss`              | `source.css.scss`         |
| `shaderlab`                   | `shaderlab`         | `source.shaderlab`        |
| `shell`                       | `shellscript`       | `source.shell`            |
| `sql`                         | `sql`               | `source.sql`              |
| `swift`                       | `swift`             | `source.swift`            |
| `tex`                         | `tex`               | `text.tex`                |
| `ts`, `typescript`            | `typescript`        | `source.ts`               |
| `tsx`                         | `typescriptreact`   | `source.tsx`              |
| `vb`                          | `vb`                | `source.asp.vb.net`       |
| `xml`                         | `xml`               | `text.xml`                |
| `xsl`                         | `xsl`               | `text.xml.xsl`            |
| `yaml`                        | `yaml`              | `source.yaml`             |

## Adding Custom Languages at Runtime

Adding an entry to `embedded-languages.include` enables runtime language tooling (including LSP semantic highlighting when the installed provider supports it) without rebuilding the extension. Built-in TextMate grammars are generated at package build time.
