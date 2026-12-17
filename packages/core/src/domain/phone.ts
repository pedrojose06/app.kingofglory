// Telefone/WhatsApp do aluno, guardado no formato internacional (+5514991286897).
// Sem código do país vale o Brasil (+55); quem digita "+" e outro código (ex.: +1) fica com o dele.
// A mesma regra está no banco (`public.normalize_phone`), que normaliza tudo o que é gravado.

/** Formato guardado: "+" e só dígitos. Vazio = null. Número que não dá para entender fica só com os dígitos. */
export function normalizePhone(raw: string | null | undefined): string | null {
  const text = (raw ?? '').trim()
  let digits = text.replace(/\D/g, '')
  if (!digits) return null
  // Digitou o código do país: mantém o que veio (só tira espaços e traços), sem acrescentar +55.
  if (text.startsWith('+')) return `+${digits}`
  if (digits.startsWith('00') && digits.length > 4) return `+${digits.slice(2)}`
  digits = digits.replace(/^0+/, '') // 014… (zero da operadora)
  if (digits.length === 10 || digits.length === 11) return `+55${digits}`
  if (digits.startsWith('55') && (digits.length === 12 || digits.length === 13)) return `+${digits}`
  return digits
}

/** Para mostrar: Brasil como (14) 99128-6897; outros países com o "+". */
export function formatPhone(phone: string | null | undefined): string {
  const normalized = normalizePhone(phone)
  if (!normalized) return ''
  const m = /^\+55(\d{2})(\d{4,5})(\d{4})$/.exec(normalized)
  if (m) return `(${m[1]}) ${m[2]}-${m[3]}`
  return normalized
}

/** Número para o link do WhatsApp (wa.me): só dígitos, com o código do país. */
export function whatsappNumber(phone: string | null | undefined): string {
  return (normalizePhone(phone) ?? '').replace(/\D/g, '')
}

/** Link para abrir a conversa no WhatsApp, com texto opcional. */
export function whatsappUrl(phone: string | null | undefined, text?: string): string {
  const query = text ? `?text=${encodeURIComponent(text)}` : ''
  return `https://wa.me/${whatsappNumber(phone)}${query}`
}
