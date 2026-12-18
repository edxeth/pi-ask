import { defineConfig } from "oxlint";

const agentToolingPatterns = [
	".agent/**",
	".agents/**",
	".claude/**",
	".codex/**",
	".continue/**",
	".cursor/**",
	".gemini/**",
	".opencode/**",
	".pi/**",
	".roo/**",
	".windsurf/**",
];

export default defineConfig({
	plugins: ["eslint", "typescript", "unicorn", "oxc", "import"],
	ignorePatterns: [
		...agentToolingPatterns,
		".landmine/**",
		"tools/oxlint/anti-slop/**",
	],
	jsPlugins: [
		{ name: "anti-slop", specifier: "./tools/oxlint/anti-slop/index.ts" },
	],
	rules: {
		// Carried over from the former Biome configuration.
		"max-lines-per-function": [
			"warn",
			{ max: 70, skipBlankLines: true, IIFEs: false },
		],
		"no-unused-vars": [
			"error",
			{ args: "all", argsIgnorePattern: "^_", caughtErrors: "none" },
		],
		"import/no-default-export": "error",
		"no-nested-ternary": "error",
		"typescript/no-non-null-assertion": "error",
		"no-param-reassign": "error",
		"typescript/prefer-as-const": "error",
		"prefer-const": "error",
		"typescript/consistent-type-imports": "error",
		"unicorn/prefer-node-protocol": "error",

		// Anti-slop plugin and its native companion rule.
		"oxc/no-accumulating-spread": "error",
		"anti-slop/no-array-filter-map": "error",
		"anti-slop/no-reduce-accumulator-copy": "error",
		"anti-slop/no-chained-type-assertions": "error",
		"anti-slop/no-conditional-empty-object-spread": "error",
		"anti-slop/no-known-value-widening": "error",
		"anti-slop/no-module-mocking": "error",
		"anti-slop/no-object-parameters": "error",
		"anti-slop/no-reflect-apply": "error",
		"anti-slop/no-reflect-get": "error",
		"anti-slop/no-runtime-typeof": "error",
		"anti-slop/no-shape-in-symbol-names": "error",
		"anti-slop/no-unknown-parameters": "error",
		"anti-slop/no-unknown-returns": "error",
		"anti-slop/no-unknown-type-aliases": "error",
		"anti-slop/no-unsafe-dictionary-type": "error",
		"anti-slop/no-widen-then-assert": "error",
		"anti-slop/require-readable-spacing": "error",
		"anti-slop/require-safety-comment-for-type-assertion": "error",
	},
	overrides: [
		{
			files: ["tests/**/*.ts"],
			rules: { "max-lines-per-function": "off" },
		},
		{
			// Pi loads the extension's default export; oxlint loads the config's.
			files: ["src/index.ts", "oxlint.config.ts"],
			rules: { "import/no-default-export": "off" },
		},
	],
});
