import { validationError } from './http.ts'

/** 拒绝 body 里未声明的字段（SPEC §3：非法字段 -> 400 validation）。 */
export function rejectUnknownKeys(body: Record<string, unknown>, allowed: readonly string[]): void {
  const allowedSet = new Set(allowed)
  for (const key of Object.keys(body)) {
    if (!allowedSet.has(key)) {
      throw validationError({ [key]: 'unknown_field' })
    }
  }
}

interface StringOptions {
  name: string
  required?: boolean
  min?: number
  max?: number
  trim?: boolean
}

export function stringValue(value: unknown, options: StringOptions): string | null {
  const { name, required = false, min = 1, max = 5000, trim = true } = options

  if (value === undefined || value === null || value === '') {
    if (required) throw validationError({ [name]: 'required' })
    return null
  }
  if (typeof value !== 'string') {
    throw validationError({ [name]: 'expected_string' })
  }
  const normalized = trim ? value.trim() : value
  if (normalized.length < min) {
    throw validationError({ [name]: 'too_short' })
  }
  if (normalized.length > max) {
    throw validationError({ [name]: 'too_long' })
  }
  return normalized
}

export function requiredString(value: unknown, name: string, min = 1, max = 5000): string {
  const result = stringValue(value, { name, required: true, min, max })
  if (result === null) throw validationError({ [name]: 'required' })
  return result
}

interface BooleanOptions {
  name: string
  defaultValue?: boolean
}

export function booleanValue(value: unknown, options: BooleanOptions): boolean {
  const { name, defaultValue = false } = options
  if (value === undefined || value === null) return defaultValue
  if (typeof value === 'boolean') return value
  if (value === 1 || value === 0) return value === 1
  if (value === '1' || value === '0') return value === '1'
  if (value === 'true' || value === 'false') return value === 'true'
  throw validationError({ [name]: 'expected_boolean' })
}

export function integerValue(value: unknown, name: string, min: number, max: number): number {
  const parsed =
    typeof value === 'number'
      ? value
      : typeof value === 'string' && value.trim() !== ''
        ? Number(value)
        : Number.NaN
  if (!Number.isInteger(parsed) || parsed < min || parsed > max) {
    throw validationError({ [name]: 'expected_integer' })
  }
  return parsed
}

export function enumValue<T extends string>(
  value: unknown,
  name: string,
  allowed: readonly T[],
): T {
  if (typeof value !== 'string' || !(allowed as readonly string[]).includes(value)) {
    throw validationError({ [name]: `expected_one_of:${allowed.join('|')}` })
  }
  return value as T
}

export function emailValue(value: unknown): string | null {
  if (value === undefined || value === null || value === '') return null
  if (typeof value !== 'string') throw validationError({ email: 'expected_string' })
  const email = value.trim()
  if (email.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    throw validationError({ email: 'invalid_email' })
  }
  return email
}
