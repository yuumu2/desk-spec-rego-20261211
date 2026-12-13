# L056 · `startswith`, `endswith`, `strings.any_prefix_match`, `strings.any_suffix_match`

The four string affix builtins of OPA v1.23.0, measured
against the real binary.

`startswith(s, prefix)` and `endswith(s, suffix)` are
Go's `strings.HasPrefix` / `strings.HasSuffix`: a plain
prefix / suffix test on the whole string. The empty affix
always matches — `startswith("", "")` is `true` — and an
affix longer than the string never does. Both operands
must be strings, as in `startswith: operand 1 must be
string but got number`.

`strings.any_prefix_match(strings, prefixes)` is `true`
when some string in the first operand starts with some
prefix in the second; `strings.any_suffix_match` is the
suffix twin. Each operand may be a single string (a
one-element collection), an array, or a set; anything
else is refused with `operand <pos> must be one of
{string, set, array}`. Every element of a composite
operand must be a string, reported in iteration order
as in `strings.any_prefix_match: operand 1 must be
array of strings but got array containing number` (or
`set of strings ... set containing <type>` for a set).
Both operands are validated completely, operand 1 then
operand 2, before any matching happens: a bad element
errors even when another pair already matches, and even
when the other side is empty. The empty string is an
ordinary element — as a prefix or suffix it matches
every string — while an empty collection on either side
matches nothing.

In non-strict mode every error above leaves the call
undefined, and an undefined operand leaves the call
undefined in both modes, as usual. No operand is ever
mutated.
