import tseslint from "typescript-eslint";
import importX from "eslint-plugin-import-x";
import { createTypeScriptImportResolver } from "eslint-import-resolver-typescript";

export default tseslint.config(
  {
    ignores: ["dist/**", "node_modules/**", "coverage/**"],
  },
  {
    files: ["src/**/*.{ts,tsx}"],
    linterOptions: {
      // Automatically fail if a refactored function no longer needs a legacy waiver.
      reportUnusedDisableDirectives: "error",
    },
    languageOptions: {
      parser: tseslint.parser,
      parserOptions: {
        ecmaVersion: "latest",
        sourceType: "module",
        ecmaFeatures: {
          jsx: true,
        },
      },
    },
    plugins: {
      "import-x": importX,
    },
    settings: {
      "import-x/resolver-next": [
        createTypeScriptImportResolver({
          alwaysTryTypes: true,
          project: "./tsconfig.json",
        }),
      ],
    },
    rules: {
      // Structural DAG invariant: permanently lock zero circular imports (zero file allowlists).
      "import-x/no-cycle": ["error", { maxDepth: Infinity, ignoreExternal: true }],
      // Modified cyclomatic complexity guard (switch counts as +1; new functions strictly <= 30).
      complexity: ["error", { max: 30, variant: "modified" }],
    },
  },
);
