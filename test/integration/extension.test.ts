import assert from "node:assert/strict";
import vscode from "vscode";

const waitFor = async <T>(
  fn: () => PromiseLike<T | undefined> | T | undefined,
  predicate: (value: T | undefined) => boolean,
  timeoutMs = 15000,
  intervalMs = 250,
): Promise<T | undefined> => {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const value = await fn();
    if (predicate(value)) {
      return value;
    }
    await new Promise((resolve) => setTimeout(resolve, intervalMs));
  }
  return fn();
};

suite("Embedded Languages Extension Host", () => {
  test("forwards hover, completion, definition, and mirrored diagnostics in Markdown TypeScript blocks", async () => {
    const doc = await vscode.workspace.openTextDocument({
      language: "markdown",
      content: [
        "# Test",
        "",
        "```ts",
        "const greet = 'hi';",
        "const copy = greet;",
        "const upper = greet.",
        "```",
      ].join("\n"),
    });
    await vscode.window.showTextDocument(doc);

    const ext = vscode.extensions.getExtension("shmuelie.embedded-languages");
    assert.ok(ext, "Extension shmuelie.embedded-languages should be found");
    await ext.activate();

    const hovers = await waitFor(
      () =>
        vscode.commands.executeCommand<vscode.Hover[]>(
          "vscode.executeHoverProvider",
          doc.uri,
          new vscode.Position(3, 7),
        ),
      (res) => Array.isArray(res) && res.length > 0,
    );
    assert.ok(hovers && hovers.length > 0, "Expected hover inside Markdown ts");

    const completions = await waitFor(
      () =>
        vscode.commands.executeCommand<vscode.CompletionList>(
          "vscode.executeCompletionItemProvider",
          doc.uri,
          new vscode.Position(5, 20),
          ".",
        ),
      (res) => Boolean(res && res.items.length > 0),
    );
    assert.ok(
      completions &&
        completions.items.some((item) => item.label === "toUpperCase"),
      "Expected string completion inside Markdown ts block",
    );

    const definitions = await waitFor(
      () =>
        vscode.commands.executeCommand<
          (vscode.Location | vscode.LocationLink)[]
        >(
          "vscode.executeDefinitionProvider",
          doc.uri,
          new vscode.Position(4, 15),
        ),
      (res) => Array.isArray(res) && res.length > 0,
    );
    assert.ok(
      definitions && definitions.length > 0,
      "Expected go-to-definition result inside Markdown ts block",
    );
    const firstDef = definitions[0];
    const defUri = "targetUri" in firstDef ? firstDef.targetUri : firstDef.uri;
    const defRange =
      "targetRange" in firstDef ? firstDef.targetRange : firstDef.range;
    assert.equal(defUri.toString(), doc.uri.toString());
    assert.equal(defRange.start.line, 3);

    const rangeTokens = await waitFor(
      () =>
        vscode.commands.executeCommand<vscode.SemanticTokens>(
          "vscode.provideDocumentRangeSemanticTokens",
          doc.uri,
          new vscode.Range(3, 0, 5, 20),
        ),
      (res) => Boolean(res && res.data.length > 0),
    );
    assert.ok(
      rangeTokens && rangeTokens.data.length > 0,
      "Expected semantic tokens inside Markdown ts block",
    );
    assert.equal(
      rangeTokens.data[0],
      3,
      "Expected first semantic token to be remapped to host line 3",
    );

    const virtualDoc = await waitFor(
      () =>
        vscode.workspace.textDocuments.find(
          (d) =>
            d.languageId === "typescript" &&
            d.uri.fsPath.includes("region-0-typescript"),
        ),
      (d) => Boolean(d),
    );
    assert.ok(virtualDoc, "Expected virtual TypeScript document to be opened");

    const testDiagnostics =
      vscode.languages.createDiagnosticCollection("test-embedded-lsp");
    try {
      testDiagnostics.set(virtualDoc.uri, [
        new vscode.Diagnostic(
          new vscode.Range(0, 6, 0, 11),
          "Simulated embedded TS diagnostic",
          vscode.DiagnosticSeverity.Error,
        ),
      ]);

      const mirrored = await waitFor(
        () => vscode.languages.getDiagnostics(doc.uri),
        (res) =>
          Array.isArray(res) &&
          res.some((d) => d.message === "Simulated embedded TS diagnostic"),
      );
      assert.ok(mirrored, "Expected mirrored diagnostic on host document");
      const diag = mirrored.find(
        (d) => d.message === "Simulated embedded TS diagnostic",
      );
      assert.ok(diag);
      assert.equal(diag.range.start.line, 3);
      assert.equal(diag.range.start.character, 6);
    } finally {
      testDiagnostics.dispose();
    }
  });

  test("forwards hover in YAML block scalars and supports inMemory strategy", async () => {
    const doc = await vscode.workspace.openTextDocument({
      language: "yaml",
      content: [
        "script: | # ts",
        "  const num = 42;",
        "  const doubled = num * 2;",
      ].join("\n"),
    });
    await vscode.window.showTextDocument(doc);

    const hovers = await waitFor(
      () =>
        vscode.commands.executeCommand<vscode.Hover[]>(
          "vscode.executeHoverProvider",
          doc.uri,
          new vscode.Position(1, 9),
        ),
      (res) => Array.isArray(res) && res.length > 0,
    );
    assert.ok(
      hovers && hovers.length > 0,
      "Expected hover inside YAML ts block scalar under tempFiles strategy",
    );

    const yamlTokens = await waitFor(
      () =>
        vscode.commands.executeCommand<vscode.SemanticTokens>(
          "vscode.provideDocumentSemanticTokens",
          doc.uri,
        ),
      (res) => Boolean(res && res.data.length > 0),
    );
    assert.ok(
      yamlTokens && yamlTokens.data.length > 0,
      "Expected semantic tokens inside YAML ts block scalar",
    );
    assert.ok(
      yamlTokens.data[0] >= 1 && yamlTokens.data[1] >= 2,
      "Expected YAML semantic token coordinates to include line offset and block-scalar indentation",
    );

    const config = vscode.workspace.getConfiguration("embedded-languages");
    const priorStrategy = config.inspect<string>(
      "virtualDocumentStrategy",
    )?.globalValue;

    try {
      await config.update(
        "virtualDocumentStrategy",
        "inMemory",
        vscode.ConfigurationTarget.Global,
      );

      const mdDoc = await vscode.workspace.openTextDocument({
        language: "markdown",
        content: ["```css", ".box { color: red; }", "```"].join("\n"),
      });
      await vscode.window.showTextDocument(mdDoc);

      const mdHover = await waitFor(
        () =>
          vscode.commands.executeCommand<vscode.Hover[]>(
            "vscode.executeHoverProvider",
            mdDoc.uri,
            new vscode.Position(1, 8),
          ),
        (res) => Array.isArray(res) && res.length > 0,
      );
      assert.ok(
        mdHover && mdHover.length > 0,
        "Expected CSS hover forwarding under inMemory strategy",
      );

      const inMemoryDoc = await waitFor(
        () =>
          vscode.workspace.textDocuments.find(
            (d) =>
              d.uri.scheme === "embedded-languages" && d.languageId === "css",
          ),
        (d) => Boolean(d),
      );
      assert.ok(
        inMemoryDoc,
        "Expected virtual document with embedded-languages:// scheme under inMemory strategy",
      );

      const testDiagnostics =
        vscode.languages.createDiagnosticCollection("test-embedded-css");
      try {
        testDiagnostics.set(inMemoryDoc.uri, [
          new vscode.Diagnostic(
            new vscode.Range(0, 7, 0, 12),
            "Simulated CSS diagnostic",
            vscode.DiagnosticSeverity.Warning,
          ),
        ]);

        const mirrored = await waitFor(
          () => vscode.languages.getDiagnostics(mdDoc.uri),
          (res) =>
            Array.isArray(res) &&
            res.some((d) => d.message === "Simulated CSS diagnostic"),
        );
        assert.ok(
          mirrored,
          "Expected mirrored diagnostic under inMemory strategy",
        );
        const diag = mirrored.find(
          (d) => d.message === "Simulated CSS diagnostic",
        );
        assert.ok(diag);
        assert.equal(diag.range.start.line, 1);
      } finally {
        testDiagnostics.dispose();
      }
    } finally {
      await config.update(
        "virtualDocumentStrategy",
        priorStrategy,
        vscode.ConfigurationTarget.Global,
      );
    }
  });
});
