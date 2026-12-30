// @ts-check

import globals from "globals";
import eslint from "@eslint/js";
import tseslint from "typescript-eslint";
import eslintPluginPrettierRecommended from "eslint-plugin-prettier/recommended";

export default tseslint.config(
  eslint.configs.recommended,
  ...tseslint.configs.recommended,
  {
    ignores: [
      "dist/*",
      "out-test/*",
      ".vscode-test/*",
      "docs/_site/**",
      "_site/**",
      "docs/template/**",
    ],
  },
  {
    languageOptions: {
      globals: globals.node,
    },
  },
  eslintPluginPrettierRecommended,
);
