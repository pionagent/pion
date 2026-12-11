/**
 * A count with its noun in singular or plural: plural(1, "hour") -> "1 hour", plural(5, "hour") -> "5 hours".
 * `shown` lets the caller print a formatted number (e.g. "30.5") while choosing the noun from the value.
 */
export function plural(n: number, one: string, many: string = `${one}s`, shown: string = String(n)): string {
  return `${shown} ${n === 1 ? one : many}`;
}
