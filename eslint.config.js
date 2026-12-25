import js from "@eslint/js";
import { defineConfig } from "eslint/config";
import globals from "globals";
import reactHooks from "eslint-plugin-react-hooks";
import reactRefresh from "eslint-plugin-react-refresh";
import tseslint from "typescript-eslint";
import i18next from "eslint-plugin-i18next";

export default defineConfig(
  { ignores: ["dist", "src-tauri", "test-results", "playwright-report"] },
  {
    extends: [js.configs.recommended, ...tseslint.configs.recommended],
    files: ["**/*.{ts,tsx}"],
    languageOptions: {
      ecmaVersion: 2020,
      globals: globals.browser,
    },
    plugins: {
      "react-hooks": reactHooks,
      "react-refresh": reactRefresh,
    },
    rules: {
      ...reactHooks.configs.recommended.rules,
      // Rules for the React Compiler, which Prism doesn't use. The code keeps
      // the latest value in a ref on purpose, so long-lived callbacks don't
      // change on every progress tick and re-render the whole queue.
      "react-hooks/refs": "off",
      "react-hooks/set-state-in-effect": "off",
      "react-hooks/incompatible-library": "off",
      // Fast refresh is a dev-only nicety. These files deliberately export a
      // hook, constant or helper beside their component (a context provider
      // and its hook; shadcn's buttonVariants; sonner's toast), and splitting
      // them would churn imports across the app for no user-facing gain.
      "react-refresh/only-export-components": ["warn", {
        allowConstantExport: true,
        allowExportNames: [
          "useQueue", "useQueueActions", "useHistory", "useSettings", "useCookieBrowser", "useStats", "useSubscriptions", "useService",
          "useMinuteClock", "MOD_KEY", "buttonVariants", "toast",
        ],
      }],
      // The design system (2.5): sizes come from the type scale in
      // tailwind.config.ts, and muted text is never faded below 80% — the
      // 40–70% variants failed contrast on the dark theme.
      "no-restricted-syntax": ["error",
        { selector: "Literal[value=/\\btext-\\[\\d+(px|rem)\\]/]", message: "Use the type scale (text-xs … text-2xl), not an arbitrary size." },
        { selector: "TemplateElement[value.raw=/\\btext-\\[\\d+(px|rem)\\]/]", message: "Use the type scale (text-xs … text-2xl), not an arbitrary size." },
        { selector: "Literal[value=/\\btext-muted-foreground.[1-7]0\\b/]", message: "Muted text stays at 80% or more: use text-muted-foreground or /80." },
        { selector: "TemplateElement[value.raw=/\\btext-muted-foreground.[1-7]0\\b/]", message: "Muted text stays at 80% or more: use text-muted-foreground or /80." },
      ],
      // `_`-prefixed names are deliberate discards (e.g. destructuring a
      // field out of an object before persisting the rest).
      "@typescript-eslint/no-unused-vars": ["error", {
        argsIgnorePattern: "^_",
        varsIgnorePattern: "^_",
        caughtErrors: "none",
        ignoreRestSiblings: true,
      }],
      "@typescript-eslint/no-explicit-any": "error",
      "@typescript-eslint/no-empty-object-type": "off",
      "@typescript-eslint/no-require-imports": "off",
      "no-empty": ["error", { "allowEmptyCatch": true }],
    },
  },
  // i18n (2.7): visible text goes through t() and src/locales. JSX text only;
  // attributes, toasts and helpers are reviewed by hand. shadcn primitives
  // and tests are exempt, and so are the legal pages: a translated privacy
  // policy or licence is a legal text of its own, not a UI string.
  {
    files: ["src/**/*.tsx"],
    ignores: [
      "**/*.test.tsx", "src/components/ui/**",
      "src/pages/PrivacyPolicy.tsx", "src/pages/TermsOfService.tsx", "src/pages/OpenSourceLicenses.tsx",
    ],
    plugins: { i18next },
    rules: {
      "i18next/no-literal-string": ["error", { mode: "jsx-text-only" }],
    },
  },
);
