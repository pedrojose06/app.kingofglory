import { describe, expect, it } from 'vitest'
import { formatPhone, normalizePhone, whatsappNumber } from './domain/phone'

describe('normalizePhone', () => {
  it('sem código do país vale +55', () => {
    expect(normalizePhone('14991286897')).toBe('+5514991286897')
    expect(normalizePhone('(14) 99128-6897')).toBe('+5514991286897')
    expect(normalizePhone('(14) 9881-5571')).toBe('+551498815571')
    expect(normalizePhone('014 99128-6897')).toBe('+5514991286897')
  })
  it('com +55 não duplica', () => {
    expect(normalizePhone('+55 14 99128-6897')).toBe('+5514991286897')
    expect(normalizePhone('+5514991286897')).toBe('+5514991286897')
    expect(normalizePhone('5514991286897')).toBe('+5514991286897')
    expect(normalizePhone('005514991286897')).toBe('+5514991286897')
    expect(normalizePhone(normalizePhone('14991286897'))).toBe('+5514991286897')
  })
  it('outro país fica com o código digitado', () => {
    expect(normalizePhone('+1 (305) 555-0123')).toBe('+13055550123')
    expect(normalizePhone('+351 912 345 678')).toBe('+351912345678')
  })
  it('vazio é null', () => {
    expect(normalizePhone('')).toBeNull()
    expect(normalizePhone('  ')).toBeNull()
    expect(normalizePhone(null)).toBeNull()
    expect(normalizePhone('-')).toBeNull()
  })
})

describe('formatPhone / whatsappNumber', () => {
  it('Brasil com DDD; outros com +', () => {
    expect(formatPhone('+5514991286897')).toBe('(14) 99128-6897')
    expect(formatPhone('14991286897')).toBe('(14) 99128-6897')
    expect(formatPhone('+551498815571')).toBe('(14) 9881-5571')
    expect(formatPhone('+13055550123')).toBe('+13055550123')
    expect(formatPhone(null)).toBe('')
  })
  it('link do WhatsApp com o código do país', () => {
    expect(whatsappNumber('(14) 99128-6897')).toBe('5514991286897')
    expect(whatsappNumber('+1 305 555 0123')).toBe('13055550123')
  })
})
