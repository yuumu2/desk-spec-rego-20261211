// L044-sum-product: choose one arithmetic path for the entire collection.
import { decimalOf, isInteger, num } from '../core/number.js';
import { operandElementError, operandOf } from '../core/operands.js';
import { defineBuiltin } from '../core/registry.js';
import { isNumber, isSet } from '../core/value.js';
import { add, mul, parseFloat } from './arith/bigfloat.js';
import { floatText } from './arith/format.js';

function integer(n) {
  const { sign, digits, exp } = decimalOf(n);
  if (sign === 0) return 0n;
  const magnitude = BigInt(digits) * 10n ** (exp - BigInt(digits.length));
  return sign < 0 ? -magnitude : magnitude;
}

function aggregate(name, v) {
  operandOf(name, 1, v, 'set', 'array');
  const values = isSet(v) ? v.values() : v;
  for (const el of values) {
    if (!isNumber(el)) throw operandElementError(name, 1, v, el, 'number');
  }

  const product = name === 'product';
  if (values.every(isInteger)) {
    let acc = product ? 1n : 0n;
    for (const el of values) acc = product ? acc * integer(el) : acc + integer(el);
    return num(acc);
  }

  // Go's big.NewFloat(1) fixes the product precision at 53 bits throughout.
  let acc = product ? parseFloat('1', 53) : parseFloat('0', 64);
  for (const el of values) {
    const x = parseFloat(el.text, 64);
    acc = product ? mul(acc, x, 53) : add(acc, x);
  }
  return num(floatText(acc));
}

export const sumOf = (v) => aggregate('sum', v);
export const productOf = (v) => aggregate('product', v);

defineBuiltin('sum', { fn: ([v]) => sumOf(v) });
defineBuiltin('product', { fn: ([v]) => productOf(v) });
