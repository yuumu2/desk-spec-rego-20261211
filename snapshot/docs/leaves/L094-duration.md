# L094-duration

`time.parse_duration_ns(text)` parses a duration and returns its length in
nanoseconds. It is OPA v1.23.0's parser: Go's `time.ParseDuration` grammar
with three extensions — the extra units `d`, `w` and `y`, a magnitude limit
of 2^63 during the parse (so the negative minimum is reachable), and a final
range check that a positive result fits an int64.

The text is an optional sign (`-` or `+`), then one or more components, or
exactly `0` after the sign for zero (`00` without a unit is an error). A
component is a decimal number and a unit: an integer part and an optional
fraction (`.` then digits), either side of the point possibly empty but not
both (`.5s` and `1.s` are fine, `.s` is not). Units and their lengths in
nanoseconds:

| unit | `ns` | `us`, `µs`, `μs` | `ms` | `s` | `m` | `h` | `d` | `w` | `y` |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| ns | 1 | 1,000 | 1,000,000 | 10⁹ | 6·10¹⁰ | 3.6·10¹² | 8.64·10¹³ | 6.048·10¹⁴ | 3.1536·10¹⁶ |

(`µs` is U+00B5, `μs` is U+03BC; a year is exactly 365 days, a week 7 days.)
The unit is the longest run of characters that are neither digits nor `.`,
so in `1h-30m` the first unit is reported as `h-`.

The fraction is Go's float64 computation, not exact arithmetic: the
fraction digits are accumulated as an integer with a decimal scale
(accumulation freezes once the next digit would pass 2^63−1 and the
remaining digits are dropped), and the contribution is
`trunc(float64(f) · (float64(unit) / scale))`. Fractions therefore round:
`0.999999999999999999999999999s` is a full second and `1.999999999ns` is 2,
while `2.5ns` truncates to 2.

## Errors

A non-string operand is `eval_type_error`
`time.parse_duration_ns: operand 1 must be string but got <type>`.

Everything else is `eval_builtin_error`, quoting the text and the unit
byte-wise (printable ASCII as-is, `"` and `\` escaped, every other UTF-8
byte as `\xNN`):

- `time.parse_duration_ns: time: invalid duration "<text>"` — empty or
  sign-only text, a component with no digits, a component not starting
  with a digit or `.`, and every overflow (see below);
- `time.parse_duration_ns: time: missing unit in duration "<text>"` — a
  number with no unit after it;
- `time.parse_duration_ns: time: unknown unit "<unit>" in duration "<text>"`.

Overflow is `invalid duration`, checked in this order: a component's
integer part past 2^63 fails before its unit is read; once the unit is
known, an integer part past 2^63/unit fails before later components are
read; the running total past 2^63 fails after that component; and a
positive total of exactly 2^63 fails at the end (a negative one is the
int64 minimum, −9223372036854775808). The extremes that pass are
`2562047h47m16.854775807s` (9223372036854775807) and its negative twin
with `.854775808s`.

In non-strict mode any of these errors leaves the call undefined; a missing
operand is undefined in both modes.
