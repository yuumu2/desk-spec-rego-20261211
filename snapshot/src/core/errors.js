// What a spec-rego run throws (DESIGN.md "Errors"). RegoError is every error OPA itself reports: a compile error (its
// code one of rego_*) or an evaluation error (eval_*), with OPA's code and OPA's message, letter for letter, and no
// location. A compile can fail with several errors: `errors` lists them in OPA's order and `code` and `message` are
// the first's. InternalError is a wiring bug of this program (no evaluator for a node kind, a key registered twice):
// never one of OPA's, so it never matches a case. notImplemented() is a stub's one statement.

/** The error codes OPA v1.23.0 reports, by the name this design uses for each. */
export const CODES = Object.freeze({
  parse: 'rego_parse_error',
  compile: 'rego_compile_error',
  type: 'rego_type_error',
  unsafeVar: 'rego_unsafe_var_error',
  recursion: 'rego_recursion_error',
  evalConflict: 'eval_conflict_error',
  evalType: 'eval_type_error',
  evalBuiltin: 'eval_builtin_error',
  evalWithMerge: 'eval_with_merge_error',
  evalInternal: 'eval_internal_error',
  notImplemented: 'spec_rego_not_implemented',
});

const KNOWN = new Set(Object.values(CODES));

/** An error OPA reports: `errors` is [{code, message}, ...] in OPA's order, never empty. */
export class RegoError extends Error {
  constructor(errors) {
    if (!Array.isArray(errors) || errors.length === 0) throw new InternalError('a RegoError needs at least one error');
    for (const e of errors) {
      if (!KNOWN.has(e.code)) throw new InternalError(`no error code ${e.code}`);
      if (typeof e.message !== 'string') throw new InternalError(`error ${e.code} without a message`);
    }
    super(errors[0].message);
    this.name = 'RegoError';
    this.code = errors[0].code;
    this.errors = Object.freeze(errors.map((e) => Object.freeze({ code: e.code, message: e.message })));
  }
}

/** A wiring bug of this program, never an answer of OPA's. */
export class InternalError extends Error {
  constructor(message) {
    super(`spec-rego: internal: ${message}`);
    this.name = 'InternalError';
  }
}

/** The RegoError of one error: `regoError(CODES.evalConflict, 'object keys must be unique')`. */
export function regoError(code, message) {
  return new RegoError([{ code, message }]);
}

/** The RegoError of a compile that failed with each of `errors`, [{code, message}], in OPA's order. */
export function compileErrors(errors) {
  return new RegoError(errors);
}

/** The message of a stub's RegoError, before the leaf id: never a message of OPA's own. */
export const NOT_IMPLEMENTED = 'spec-rego: not implemented: ';

/** A stub's body: throws the not-implemented RegoError of `leaf`, a leaf id of design/dag.json. */
export function notImplemented(leaf) {
  throw regoError(CODES.notImplemented, `${NOT_IMPLEMENTED}${leaf}`);
}
