// The house's ESLint flat config for the static gate (gate.mjs), from the image's own /base: never a contributor's
// config (an ESLint config is JavaScript, so a submitted one would run contributor code in the trusted stage). gate.mjs
// hands it to ESLint as `overrideConfig` with `overrideConfigFile: true`, so no config file in the linted tree is read.
// Option names checked against eslint 10.15.0 (lib/config/flat-config-schema.js linterOptions; lib/linter/linter.js).
//
//   every .js file      @eslint/js recommended; inline configuration off (`noInlineConfig`: a directive comment is
//                       ignored and reported, which the gate counts as a failure), an unused disable directive an error,
//                       `complexity` <= 20, `max-lines` <= 300, and no `@ts-*` silencer comment (gate/no-ts-silencer)
//   src/**/*.js         the import and global ban list: relative imports only (`./` or `../`; dependency-cruiser then
//                       holds them inside src/), no dynamic `import()`, no `import.meta`, none of BANNED_GLOBALS (no
//                       node or browser global is declared, so `no-undef` refuses the rest), none of BANNED_PROPERTIES
//                       (the constructor and prototype reflection routes), and no string, template or regular
//                       expression literal over 1 KiB of UTF-8 (gate/no-long-literal)
//
// spec-rego bans three globals spec-jq allows (DESIGN.md "What a pull request must meet"): `crypto`, `Intl` and
// `Date`, since each would hand a leaf a ready-made answer that is not Go's (hashes and HMAC are leaves written in
// plain JavaScript, case maps and time arithmetic are written to Go's rules, in UTC). `Intl` and `Date` are ES
// builtins `no-undef` knows; `crypto` is not one, and is named here so its refusal reads as a ban.
//
// The ban list is a code-quality rule, not a sandbox: it reads the text, so a key built at run time
// (`x['con' + 'structor']`, a name from a table) is out of its reach. The trust boundary is stage two, which never runs
// contributor code and holds the expected outputs.

import js from '@eslint/js';

/** Over this many UTF-8 bytes a literal in src/ is refused: a blob is no code. */
export const LITERAL_MAX_BYTES = 1024;
export const COMPLEXITY_MAX = 20;
export const MAX_LINES = 300;

/** The globals src/ may not name, even under `typeof`: ambient authority, code from text, blob decoders, and the
 *  host's own hashes, locale tables and clock. */
export const BANNED_GLOBALS = [
  'process', 'globalThis', 'global', 'self', 'window', 'eval', 'Function', 'Worker', 'SharedWorker', 'WebAssembly',
  'atob', 'btoa', 'Buffer', 'require', 'module', 'exports', '__dirname', '__filename', 'fetch', 'XMLHttpRequest',
  'Reflect', 'crypto', 'Intl', 'Date',
];

/**
 * The property names src/ may not reach: any `constructor` leads to Function (`[].constructor.constructor('…')()`,
 * past the banned global and `no-new-func`, which match the name `Function` alone), and the rest reach the prototype
 * that holds one (`prototype` itself: `Object.prototype`, `F.prototype.constructor`; DESIGN.md "What a pull request
 * must meet" names it beside `constructor` and `__proto__`). Refused as a member name (`x.constructor`), a destructured
 * key (`const { constructor: F } = x`) and
 * any string or expression-free template literal (`x['constructor']`, `` x[`constructor`] ``,
 * `getOwnPropertyDescriptor(p, 'constructor')`). A class's own `constructor() {}` is a method definition, none of these.
 * `Reflect` (BANNED_GLOBALS) is the same reflection under other names. `Proxy` reaches no constructor (it intercepts an
 * object already held) and `Symbol.unscopables` serves only `with`, which a module's strict code cannot parse.
 */
export const BANNED_PROPERTIES = [
  'constructor', '__proto__', 'prototype', '__defineGetter__', '__defineSetter__', '__lookupGetter__', '__lookupSetter__',
  'getPrototypeOf', 'setPrototypeOf', 'getOwnPropertyDescriptor', 'getOwnPropertyDescriptors', 'getOwnPropertyNames',
];

/** A comment naming a TypeScript silencer (`@ts-ignore`, `@ts-expect-error`, `@ts-nocheck`, any `@ts-` pragma). */
export const TS_SILENCER_RE = /@ts-[a-z]/i;

const noTsSilencer = {
  meta: { type: 'problem', schema: [], messages: { silencer: 'a `@ts-*` comment silences a checker; the gate refuses it' } },
  create(context) {
    return {
      Program() {
        for (const c of context.sourceCode.getAllComments()) {
          if (TS_SILENCER_RE.test(c.value)) context.report({ loc: c.loc, messageId: 'silencer' });
        }
      },
    };
  },
};

const utf8Bytes = (s) => new TextEncoder().encode(s).length;

const noLongLiteral = {
  meta: { type: 'problem', schema: [], messages: { long: 'a literal of {{bytes}} bytes, over the {{max}}-byte cap: a blob is no code' } },
  create(context) {
    const check = (node, text) => {
      const bytes = utf8Bytes(text);
      if (bytes > LITERAL_MAX_BYTES) context.report({ node, messageId: 'long', data: { bytes: String(bytes), max: String(LITERAL_MAX_BYTES) } });
    };
    return {
      Literal(node) {
        if (typeof node.value === 'string') check(node, node.value);
        else if (node.regex) check(node, node.regex.pattern);
      },
      TemplateElement(node) {
        check(node, node.value.raw);
      },
    };
  },
};

/** The relative-import test: a specifier opening `./` or `../`. */
const NOT_RELATIVE = '/^(?!\\.{1,2}\\/)/';
/** A name of BANNED_PROPERTIES, whole (esquery matches a regular expression on strings only). */
const BANNED_PROPERTY = `/^(?:${BANNED_PROPERTIES.join('|')})$/`;
const REFLECTION = 'no constructor or prototype reflection in src/ (a constructor reaches Function: code from text)';

export const gatePlugin = { meta: { name: 'spec-rego-gate' }, rules: { 'no-ts-silencer': noTsSilencer, 'no-long-literal': noLongLiteral } };

export default [
  { files: ['**/*.js'], ...js.configs.recommended },
  {
    files: ['**/*.js'],
    languageOptions: { ecmaVersion: 'latest', sourceType: 'module', globals: {} },
    linterOptions: { noInlineConfig: true, reportUnusedDisableDirectives: 'error', reportUnusedInlineConfigs: 'error' },
    plugins: { gate: gatePlugin },
    rules: {
      complexity: ['error', COMPLEXITY_MAX],
      'max-lines': ['error', { max: MAX_LINES, skipBlankLines: false, skipComments: false }],
      'gate/no-ts-silencer': 'error',
      'no-undef': ['error', { typeof: true }],
      'no-unused-vars': ['error', { args: 'after-used', argsIgnorePattern: '^_', caughtErrors: 'none' }],
      // A JSON and Rego lexer matches control characters by design.
      'no-control-regex': 'off',
    },
  },
  {
    files: ['src/**/*.js'],
    rules: {
      'gate/no-long-literal': 'error',
      'no-eval': 'error',
      'no-implied-eval': 'error',
      'no-new-func': 'error',
      'no-restricted-globals': ['error', ...BANNED_GLOBALS],
      'no-restricted-syntax': [
        'error',
        { selector: 'ImportExpression', message: 'no dynamic import(): every module is a static, relative import inside src/' },
        { selector: "MetaProperty[meta.name='import']", message: 'no import.meta: src/ reads nothing of its location' },
        { selector: `ImportDeclaration[source.value=${NOT_RELATIVE}]`, message: 'only relative imports inside src/: no node: builtin and no package' },
        { selector: `ExportAllDeclaration[source.value=${NOT_RELATIVE}]`, message: 'only relative imports inside src/: no node: builtin and no package' },
        { selector: `ExportNamedDeclaration[source.value=${NOT_RELATIVE}]`, message: 'only relative imports inside src/: no node: builtin and no package' },
        { selector: `MemberExpression[computed=false][property.name=${BANNED_PROPERTY}]`, message: `${REFLECTION}: a banned member name` },
        { selector: `ObjectPattern > Property[computed=false][key.name=${BANNED_PROPERTY}]`, message: `${REFLECTION}: a banned destructured key` },
        { selector: `Literal[value=${BANNED_PROPERTY}]`, message: `${REFLECTION}: a banned name as a string` },
        { selector: `TemplateLiteral[expressions.length=0][quasis.0.value.cooked=${BANNED_PROPERTY}]`, message: `${REFLECTION}: a banned name as a template` },
      ],
    },
  },
];
