// L054-types: is_array, is_boolean, is_null, is_number, is_object, is_set, is_string, type_name. Its row is in
// DESIGN.md "Leaves". The seed's stub: everything it registers throws this leaf's not-implemented RegoError; the
// leaf's pull request replaces it whole.

import { notImplemented } from '../core/errors.js';
import { defineBuiltin } from '../core/registry.js';

const LEAF = 'L054-types';
const stub = () => notImplemented(LEAF);

defineBuiltin('is_array', { fn: stub });
defineBuiltin('is_boolean', { fn: stub });
defineBuiltin('is_null', { fn: stub });
defineBuiltin('is_number', { fn: stub });
defineBuiltin('is_object', { fn: stub });
defineBuiltin('is_set', { fn: stub });
defineBuiltin('is_string', { fn: stub });
defineBuiltin('type_name', { fn: stub });
