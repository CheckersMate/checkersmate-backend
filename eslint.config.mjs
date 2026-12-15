import globals from "globals";
import tseslint from "typescript-eslint";

// typescript-eslint loads the TypeScript compiler as a library, and
// TypeScript 7.0 has no stable programmatic API yet. The
// "typescript" dependency is therefore @typescript/typescript6
// (6.0.2) for lint tooling only; typecheck and build run the
// pinned TypeScript 7.0.2 compiler via the "typescript7" alias.
// See the app system prompt, Section 3.

export default tseslint.config(
  {
    ignores: ["**/node_modules/**", "**/dist/**", "**/coverage/**"],
  },
  ...tseslint.configs.recommended,
  {
    files: ["**/*.ts"],
    languageOptions: {
      globals: { ...globals.node },
    },
    rules: {
      "no-console": "error",
      "@typescript-eslint/no-explicit-any": "error",
      "@typescript-eslint/no-unused-vars": [
        "error",
        { argsIgnorePattern: "^_", varsIgnorePattern: "^_" },
      ],
    },
  },
);
