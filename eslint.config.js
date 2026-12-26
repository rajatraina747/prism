import js from "@eslint/js";
import { defineConfig } from "eslint/config";
import globals from "globals";
import reactHooks from "eslint-plugin-react-hooks";
import reactRefresh from "eslint-plugin-react-refresh";
import tseslint from "typescript-eslint";
import i18next from "eslint-plugin-i18next";

/** Refuses a class name, in a plain string and in a template one. */
const refuse = (pattern, message) => ["Literal[value", "TemplateElement[value.raw"]
  .map(where => ({ selector: `${where}=/${pattern}/]`, message }));
// A pattern can't hold a slash.
const SLASH = "[^\\w\\s-]";

// The design language (ROADMAP) in every file: sizes come from the type scale
// in src/index.css, and muted text is never faded below 80%, as the 40–70%
// variants failed contrast on the dark theme.
const TEXT = [
  ...refuse("\\btext-\\[\\d+(px|rem)\\]", "Use the type scale (text-xs … text-2xl), not an arbitrary size."),
  ...refuse(`\\btext-muted-foreground${SLASH}[1-7]0\\b`, "Muted text stays at 80% or more: use text-muted-foreground or /80."),
];

// The rest of it, in what has been redone.
const LOOK = [
  ...refuse("(^|\\s)(glass-strong|surface-row|panel|panel-header)(\\s|$)", "No boxes round content: a heading and some room, or a row from common/list.tsx."),
  ...refuse("\\brounded-([a-z]{1,2}-)?(xl|2xl|3xl|\\[\\d)", "Three corners: rounded-sm for pictures, rounded-md for controls, rounded-lg for what floats."),
  ...refuse(`\\bbg-(primary|success|warning|destructive)${SLASH}[1-4]?\\d\\b`, "No tinted boxes. Colour goes on the words, or fills a button."),
  ...refuse(`\\b(border|divide)-[a-z]+${SLASH}\\d+\\b`, "Borders have one colour, at full strength."),
  ...refuse("\\b(bg-(linear|radial|conic|gradient)-|blur-|backdrop-blur|drop-shadow)", "No gradients, blur or glow."),
  ...refuse("\\banimate-fade-in\\b", "Pages don't animate in. Motion shows what has just changed: common/motion.tsx."),
  ...refuse("\\bactive:scale-", "Use Button or IconButton. Nothing shrinks when it's pressed."),
  ...refuse("\\bopacity-0\\b.*\\bgroup-hover[^ ]*:opacity-100\\b", "What can be clicked shows before it's pointed at."),
];
// Not redone yet. A file leaves this list when it is; the list goes with the
// last of them, and so do `panel`, `glass-strong` and `surface-row`.
const OLD_LOOK = [
  "src/pages/Subscriptions.tsx",
  "src/pages/Settings.tsx", "src/pages/settings/**",
  "src/pages/About.tsx", "src/pages/AboutWindow.tsx",
  "src/pages/OpenSourceLicenses.tsx", "src/pages/PrivacyPolicy.tsx", "src/pages/TermsOfService.tsx",
  "src/components/common/Panel.tsx",
  // The Add sheet and the other dialogs.
  "src/components/add/{AddOptionsFields,AddSheet,AudioQualitySelect,BatchOptions,CreateTorrentDialog,PresetPicker}.tsx",
  "src/components/media-details/**", "src/components/convert/**", "src/components/queue/BulkEditDialog.tsx",
  // A row's details; the first launch.
  "src/components/queue/DetailPanel.tsx",
  "src/components/add/SetupCard.tsx", "src/components/SplashScreen.tsx",
];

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
      "no-restricted-syntax": ["error", ...TEXT],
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
  {
    files: ["src/**/*.tsx"],
    // The player draws its controls over a film, and has rules of its own.
    ignores: ["**/*.test.tsx", "src/pages/Player.tsx", ...OLD_LOOK],
    rules: { "no-restricted-syntax": ["error", ...TEXT, ...LOOK] },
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
