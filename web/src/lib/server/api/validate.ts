/**
 * Valibot request/response validation helpers producing uniform ApiError payloads.
 */
import * as v from 'valibot';
import type { ApiError } from '../../protocol-v1.ts';

export type ValidationResult<T> =
	{ ok: true; data: T } | { ok: false; status: 400; error: ApiError };

export function validate<TSchema extends v.BaseSchema<unknown, unknown, v.BaseIssue<unknown>>>(
	schema: TSchema,
	input: unknown
): ValidationResult<v.InferOutput<TSchema>> {
	const parsed = v.safeParse(schema, input);
	if (parsed.success) {
		return { ok: true, data: parsed.output };
	}
	const first = parsed.issues[0];
	const path = first?.path?.map((item) => String(item.key)).join('.');
	const detail = first?.message ?? 'Invalid request payload';
	return {
		ok: false,
		status: 400,
		error: {
			code: 'bad_request',
			message: path ? `${path}: ${detail}` : detail
		}
	};
}
