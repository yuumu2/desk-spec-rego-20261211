# L051 · `object.remove`, `object.filter`

`object.remove(obj, keys)` is the object `obj` without the given keys,
and `object.filter(obj, keys)` is `obj` holding only the given keys,
with OPA v1.23.0's semantics. Both work at the top level only: neither
descends into the values, so a kept or removed entry goes whole. The
keys operand is a set, an array or an object — a set or an array
contributes its elements as the keys, and an object contributes its
own keys, its values ignored (measured against the real binary:
`object.remove({"a": {"b": 1}}, {"a": {"b": 99}})` is `{}`, the whole
`"a"` entry goes, and `object.filter({"a": {"b": 1, "c": 2}},
{"a": {"b": 0}})` keeps `"a"` whole). Keys that `obj` does not hold are
simply absent from the result, keys compare by value so a key may be
any value (for example the array `[[7]]`), and `obj` itself is never
mutated.

The first operand must be an object and the second one of object, set
or array. A bad operand is OPA's type error — `object.remove: operand
1 must be object but got <type>` (operand 1 is checked first) and
`object.remove: operand 2 must be one of {object, set, array} but got
<type>`, and the same words for `object.filter`. These wordings were
measured against the real OPA v1.23.0 binary with
`--strict-builtin-errors` on dynamic values; literal bad operands are
caught earlier by the type checker as `<name>: invalid argument(s)`.
In non-strict mode any of these failures leaves the call undefined, as
usual.
