// L042-bits: bits.and, bits.or, bits.xor, bits.negate, bits.lsh, bits.rsh over arbitrary-precision integers. Its row
// is in DESIGN.md "Leaves". The seed's stub: everything it registers throws this leaf's not-implemented RegoError;
// the leaf's pull request replaces it whole.

import { notImplemented } from '../core/errors.js';
import { defineBuiltin } from '../core/registry.js';

const LEAF = 'L042-bits';
const stub = () => notImplemented(LEAF);

defineBuiltin('bits.and', { fn: stub });
defineBuiltin('bits.or', { fn: stub });
defineBuiltin('bits.xor', { fn: stub });
defineBuiltin('bits.negate', { fn: stub });
defineBuiltin('bits.lsh', { fn: stub });
defineBuiltin('bits.rsh', { fn: stub });
