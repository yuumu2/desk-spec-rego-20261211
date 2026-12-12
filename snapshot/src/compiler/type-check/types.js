import { typeText } from '../../core/types.js';
import { isNumber, typeName } from '../../core/value.js';

export const ANY = { kind: 'any', of: [] };
export const BOOLEAN = { kind: 'boolean' };
export const NUMBER = { kind: 'number' };
const STRING = { kind: 'string' };

export const scalar = (value) => ({ kind: typeName(value) });
export const array = (dynamic) => ({ kind: 'array', static: null, dynamic });
export const tuple = (items) => items.length ? { kind: 'array', static: items, dynamic: null } : array(ANY);
export const set = (of) => ({ kind: 'set', of });
export const object = (fields, dynamic) => ({ kind: 'object', static: fields, dynamic });
const unknown = (t) => t.kind === 'any' && !t.of.length;
const members = (t) => t.kind === 'any' && t.of.length ? t.of : [t];

export function union(types) {
  const all = types.flatMap(members);
  if (!all.length || all.some(unknown)) return ANY;
  const unique = new Map(all.map((type) => [typeText(type), type]));
  if (new Set(all.map((type) => type.kind)).size === 7) return ANY;
  if (unique.size === 1) return unique.values().next().value;
  return { kind: 'any', of: [...unique.keys()].sort().map((key) => unique.get(key)) };
}

// A null intersection means incompatible evidence. Unknown is a real, unconstrained type.
export function intersection(a, b) {
  if (unknown(a)) return b;
  if (unknown(b)) return a;
  if (a.kind === 'any' || b.kind === 'any') {
    const common = members(a).flatMap((left) => members(b).map((right) => intersection(left, right))).filter(Boolean);
    return common.length ? union(common) : null;
  }
  if (a.kind !== b.kind) return null;
  switch (a.kind) {
    case 'array': {
      if (a.static && b.static && a.static.length !== b.static.length) return null;
      const slots = a.static ?? b.static;
      if (slots) {
        const items = slots.map((_, i) => intersection(a.static?.[i] ?? a.dynamic, b.static?.[i] ?? b.dynamic));
        return items.every(Boolean) ? tuple(items) : null;
      }
      const item = intersection(a.dynamic, b.dynamic);
      return item && array(item);
    }
    case 'set': {
      const item = intersection(a.of, b.of);
      return item && set(item);
    }
    case 'object':
      return intersectObjects(a, b);
    default:
      return a;
  }
}

function intersectObjects(a, b) {
  const fields = new Map((a.static ?? []).map(({ key, value }) => [key, value]));
  for (const { key, value } of b.static ?? []) {
    const common = intersection(fields.get(key) ?? ANY, value);
    if (!common) return null;
    fields.set(key, common);
  }
  for (const [left, right] of [[a, b], [b, a]]) {
    if (!right.dynamic) continue;
    for (const { key } of left.static ?? []) {
      if (!intersection(STRING, right.dynamic.key)) return null;
      const common = intersection(fields.get(key), right.dynamic.value);
      if (!common) return null;
      fields.set(key, common);
    }
  }
  let dynamic = a.dynamic ?? b.dynamic;
  if (a.dynamic && b.dynamic) {
    const key = intersection(a.dynamic.key, b.dynamic.key);
    const value = intersection(a.dynamic.value, b.dynamic.value);
    if (!key || !value) return null;
    dynamic = { key, value };
  }
  return object(fields.size ? [...fields].map(([key, value]) => ({ key, value })) : a.static ?? b.static, dynamic);
}

export function lookup(type, ground, key) {
  if (type.kind === 'any') return type.of.length ? union(type.of.map((t) => lookup(t, ground, key))) : ANY;
  if (type.kind === 'array') {
    if (!type.static) return type.dynamic;
    if (!ground) return union(type.static);
    const index = isNumber(key) ? Number(key.text) : key;
    return Number.isInteger(index) ? type.static[index] ?? ANY : ANY;
  }
  if (type.kind === 'set') return type.of;
  if (type.kind === 'object') {
    if (ground) return type.static?.find((field) => field.key === key)?.value ?? type.dynamic?.value ?? ANY;
    return union([...(type.static ?? []).map((field) => field.value), ...(type.dynamic ? [type.dynamic.value] : [])]);
  }
  return ANY;
}

export function keysOf(type) {
  switch (type.kind) {
    case 'any': return union(type.of.map(keysOf));
    case 'array': return NUMBER;
    case 'set': return type.of;
    case 'object': return union([...(type.static ?? []).map(({ key }) => scalar(key)),
      ...(type.dynamic ? [type.dynamic.key] : [])]);
    default: return ANY;
  }
}
