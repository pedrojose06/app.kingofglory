'use client'

import { formatDayShort, formatTime, PLAN_REVIEW_LABEL, STATUS_LABEL, type AttendanceStatus, type PlanReviewStatus, type ClassRow, type Gym, type Student } from '@kog/core'
import { Badge, Card, Chip, cn } from '@kog/ui'
import { Check, ChevronRight, Repeat } from 'lucide-react'
import Link from 'next/link'
import { useSearchParams } from 'next/navigation'
import { useCallback, useState, type ReactNode } from 'react'
import { useUserId } from '@/lib/auth'
import { useInstructors } from '@/lib/queries'

export const useParam = (name: string) => useSearchParams().get(name) ?? ''

/** Início do aluno; o cache offline pode ter alunos salvos antes de started_on existir. */
export const studentSince = (s: Pick<Student, 'started_on' | 'created_at'>) => s.started_on ?? s.created_at.slice(0, 10)

/** Filtro de academia em chips; `null` = todas. Some quando há só uma academia. */
export function GymChips({ gyms, value, onChange, all = true }: { gyms: readonly Gym[]; value: string | null; onChange: (id: string | null) => void; all?: boolean }) {
  if (gyms.length < 2) return null
  return (
    <div className="-mx-4 mb-3 flex gap-2 overflow-x-auto px-4 pb-1">
      {all ? (
        <Chip active={value === null} onPress={() => onChange(null)}>Todas</Chip>
      ) : null}
      {gyms.map((g) => (
        <Chip key={g.id} active={value === g.id} onPress={() => onChange(g.id)}>{g.name}</Chip>
      ))}
    </div>
  )
}

const STATUS_TONE: Record<AttendanceStatus, 'success' | 'danger' | 'warning' | 'neutral'> = {
  present: 'success',
  absent: 'danger',
  late: 'warning',
  justified: 'neutral',
}

export function StatusBadge({ status }: { status: AttendanceStatus }) {
  return <Badge tone={STATUS_TONE[status]}>{STATUS_LABEL[status]}</Badge>
}

/** Selo da revisão do mestre no plano compartilhado. */
export function PlanReviewBadge({ status }: { status: PlanReviewStatus }) {
  return <Badge tone={status === 'approved' ? 'success' : 'warning'}>{PLAN_REVIEW_LABEL[status]}</Badge>
}

/**
 * Texto da substituição de uma aula, do ponto de vista de quem está logado:
 * "Substituindo Fulano" (recebi a aula) ou "Com Ciclano" (passei a aula). Sem substituto: null.
 */
export function useSubstituteLabel() {
  const userId = useUserId()
  const instructors = useInstructors()
  return useCallback(
    (klass: Pick<ClassRow, 'instructor_id' | 'substitute_id'>): string | null => {
      if (!klass.substitute_id) return null
      const name = (id: string) => instructors.data?.find((i) => i.id === id)?.name || 'outro professor'
      return klass.substitute_id === userId ? `Substituindo ${name(klass.instructor_id)}` : `Com ${name(klass.substitute_id)}`
    },
    [instructors.data, userId],
  )
}

/** Linha "Substituindo Fulano" / "Com Ciclano" nas listas de aulas. */
export function SubstituteLine({ label }: { label: string | null }) {
  if (!label) return null
  return (
    <p className="flex items-center gap-1 truncate text-xs font-medium text-accent">
      <Repeat className="size-3 shrink-0" /> {label}
    </p>
  )
}

export function ClassCard({ klass, gymName, present, href, showDate, review }: { klass: ClassRow; gymName: string; present?: number; href: string; showDate?: boolean; review?: PlanReviewStatus }) {
  const substituteLabel = useSubstituteLabel()
  return (
    <Link href={href} className="block">
      <Card className="flex items-center gap-3 p-4 active:bg-tint">
        <div className="w-14 shrink-0 text-center font-display text-xl text-accent">{formatTime(klass.start_time) || '—'}</div>
        <div className="min-w-0 flex-1">
          <p className="truncate font-bold text-text">{gymName}</p>
          <p className="truncate text-sm text-dim">
            {showDate ? `${formatDayShort(klass.date)} · ` : ''}
            {klass.title}
            {present != null && present > 0 ? ` · ${present} presentes` : ''}
          </p>
          <SubstituteLine label={substituteLabel(klass)} />
        </div>
        <div className="flex shrink-0 flex-col items-end gap-1">
          {klass.status === 'done' ? <Badge tone="success">Concluída</Badge> : klass.status === 'cancelled' ? <Badge>Cancelada</Badge> : <Badge tone="gold">Em aberto</Badge>}
          {review ? <PlanReviewBadge status={review} /> : null}
        </div>
        <ChevronRight className="size-4 shrink-0 text-faint" />
      </Card>
    </Link>
  )
}

/** Linha grande e tocável com marca de seleção — usada em chamada e presença avulsa. */
export function CheckRow({ checked, onPress, title, subtitle, leading, trailing, tone = 'success' }: { checked: boolean; onPress: () => void; title: string; subtitle?: ReactNode; leading?: ReactNode; trailing?: ReactNode; tone?: 'success' | 'warning' | 'neutral' }) {
  const toneCls = tone === 'warning' ? 'border-warning bg-warning text-ink' : tone === 'neutral' ? 'border-dim bg-dim text-bg' : 'border-success bg-success text-bg'
  return (
    <div className={cn('flex items-stretch rounded-lg border', checked ? 'border-line-strong bg-surface' : 'border-line')}>
      <button type="button" onClick={onPress} aria-pressed={checked} className="flex min-h-14 min-w-0 flex-1 items-center gap-3 px-3 py-2 text-left">
        <span className={cn('flex size-7 shrink-0 items-center justify-center rounded border-2', checked ? toneCls : 'border-line-strong')}>
          {checked ? <Check className="size-4" strokeWidth={3} /> : null}
        </span>
        {leading}
        <span className="min-w-0 flex-1">
          <span className="block truncate font-medium text-text">{title}</span>
          {subtitle ? <span className="block truncate text-xs text-dim">{subtitle}</span> : null}
        </span>
      </button>
      {trailing}
    </div>
  )
}

/** Flag "Aluno inativo?" (chamada e reconhecimento facial): ligada, os alunos inativos também entram na lista. */
export function InactiveToggle({ checked, onChange, className }: { checked: boolean; onChange: (checked: boolean) => void; className?: string }) {
  return (
    <button
      type="button"
      role="checkbox"
      aria-checked={checked}
      onClick={() => onChange(!checked)}
      className={cn('flex min-h-11 w-full items-center gap-3 px-1 text-left', className)}
    >
      <span className={cn('flex size-6 shrink-0 items-center justify-center rounded border-2 transition', checked ? 'border-gold bg-gold-gradient text-ink' : 'border-line-strong')}>
        {checked ? <Check className="size-4" strokeWidth={3} /> : null}
      </span>
      <span className="text-sm font-medium text-soft">Aluno inativo?</span>
    </button>
  )
}

export function Section({ title, children, action }: { title: string; children: ReactNode; action?: ReactNode }) {
  return (
    <section className="mt-6">
      <div className="mb-2 flex items-center justify-between">
        <h2 className="kicker">{title}</h2>
        {action}
      </div>
      {children}
    </section>
  )
}

const initials = (name: string) =>
  name.trim().split(/\s+/).filter(Boolean).map((w) => w[0]).filter((_, i, a) => i === 0 || i === a.length - 1).join('').toUpperCase()

/**
 * Foto do aluno (a do cadastro dele, quando tem conta); sem foto, as iniciais. Se a URL não abrir (expirada ou
 * offline), volta para as iniciais.
 */
export function StudentAvatar({ url, name, className }: { url?: string; name: string; className?: string }) {
  const [failed, setFailed] = useState<string>()
  const showPhoto = !!url && failed !== url
  return (
    <span className={cn('flex size-10 shrink-0 items-center justify-center overflow-hidden rounded-full bg-surface-2 text-xs font-bold text-dim ring-1 ring-line', className)}>
      {showPhoto ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img src={url} alt="" loading="lazy" onError={() => setFailed(url)} className="size-full object-cover" />
      ) : (
        initials(name)
      )}
    </span>
  )
}
