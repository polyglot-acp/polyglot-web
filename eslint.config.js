import tseslint from "typescript-eslint";
import importX from "eslint-plugin-import-x";
import { createTypeScriptImportResolver } from "eslint-import-resolver-typescript";

export default tseslint.config(
  {
    ignores: ["dist/**", "node_modules/**", "coverage/**"],
  },
  {
    files: ["src/**/*.{ts,tsx}"],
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
      // Structural DAG invariant: permanently lock zero circular imports (zero waivers/allowlists).
      "import-x/no-cycle": ["error", { maxDepth: Infinity, ignoreExternal: true }],
      // Advisory complexity signal only (warn, never blocks CI; zero inline disable waivers).
      complexity: ["warn", { max: 30, variant: "modified" }],
    },
  },
);
