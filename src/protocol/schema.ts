import { PublicError } from './errors.ts';

/** Checks data from outside once, at the edge, so that the rest can trust its types. */
export interface Schema<T> {
  parse(value: unknown, path: string): T;
}
export type Infer<S> = S extends Schema<infer T> ? T : never;

const fail = (path: string, wanted: string): never => {
  throw new PublicError('bad_request', `"${path}" must be ${wanted}.`);
};

export const string = (limit: { max?: number; min?: number; pattern?: RegExp } = {}): Schema<string> => ({
  parse(v, path) {
    if (typeof v !== 'string') return fail(path, 'text');
    if (v.length < (limit.min ?? 0)) return fail(path, 'filled in');
    if (v.length > (limit.max ?? 1000)) return fail(path, `at most ${limit.max ?? 1000} characters`);
    if (limit.pattern && !limit.pattern.test(v)) return fail(path, 'in the expected form');
    return v;
  },
});

export const integer = (min: number, max: number): Schema<number> => ({
  parse: (v, path) =>
    Number.isInteger(v) && (v as number) >= min && (v as number) <= max
      ? (v as number)
      : fail(path, `a whole number from ${min} to ${max}`),
});

export const boolean: Schema<boolean> = { parse: (v, path) => (typeof v === 'boolean' ? v : fail(path, 'true or false')) };

export const oneOf = <const T extends string>(...choices: T[]): Schema<T> => ({
  parse: (v, path) => choices.find((c) => c === v) ?? fail(path, `one of ${choices.join(', ')}`),
});

export const array = <T>(item: Schema<T>, max: number): Schema<T[]> => ({
  parse(v, path) {
    if (!Array.isArray(v) || v.length > max) return fail(path, `a list of at most ${max}`);
    return v.map((x, i) => item.parse(x, `${path}[${i}]`));
  },
});

/** Missing and null both mean "not given": JSON from other programs uses either. */
export const optional = <T>(inner: Schema<T>): Schema<T | undefined> => ({
  parse: (v, path) => (v === undefined || v === null ? undefined : inner.parse(v, path)),
});

type Shape = Record<string, Schema<unknown>>;
type OptionalKeys<S extends Shape> = { [K in keyof S]: undefined extends Infer<S[K]> ? K : never }[keyof S];
type ObjectOf<S extends Shape> = { [K in Exclude<keyof S, OptionalKeys<S>>]: Infer<S[K]> } & {
  [K in OptionalKeys<S>]?: Infer<S[K]>;
};

/** Keeps only the fields it knows. */
export const object = <S extends Shape>(shape: S): Schema<ObjectOf<S>> => ({
  parse(v, path) {
    if (typeof v !== 'object' || v === null || Array.isArray(v)) return fail(path, 'an object');
    const out: Record<string, unknown> = {};
    for (const [key, schema] of Object.entries(shape)) {
      const value = schema.parse((v as Record<string, unknown>)[key], path === '' ? key : `${path}.${key}`);
      if (value !== undefined) out[key] = value;
    }
    return out as ObjectOf<S>;
  },
});
