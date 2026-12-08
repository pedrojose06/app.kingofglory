'use client'

import {
  concludeClass, formatDayLong, formatTime, noClassText, isCounted, markAttendanceBatch, normalizeName, planToLines, setClassStatus, STATUS_LABEL, todayISO,
  type AttendanceMark, type AttendanceStatus, type ClassStatus,
} from '@kog/core'
import { Badge, Button, Card, EmptyState, Input } from '@kog/ui'
import { toast, toastError } from '@kog/web-kit'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { ArrowLeft, Check, MoreVertical, Repeat, Search } from 'lucide-react'
import Link from 'next/link'
import { useSearchParams } from 'next/navigation'
import { Suspense, useMemo, useState } from 'react'
import { Dialog } from '@/components/kit'
import { ErrorState, Loading } from '@/components/states'
import { substituteKeys, useMySubstituteClasses, useSubstituteAttendance, useSubstitutePlan, useSubstituteStudents } from '@/lib/queries'
import { db } from '@/lib/supabase'

const STATUSES: AttendanceStatus[] = ['present', 'late', 'justified', 'absent']

export default function SubstituteClassPage() {
  return (
    <Suspense fallback={<Loading />}>
      <SubstituteClassRoute />
    </Suspense>
  )
}

function BackLink() {
  return (
    <Link href="/diarios" className="inline-flex items-center gap-1.5 text-sm font-semibold text-accent hover:underline">
      <ArrowLeft className="size-4" /> Diários de aula
    </Link>
  )
}

const TABS = [
  { id: 'chamada', label: 'Chamada' },
  { id: 'plano', label: 'Plano da aula' },
] as const

/** Aula de outro professor (de qualquer academia) que passou para mim: chamada e plano. */
function SubstituteClassRoute() {
  const id = useSearchParams().get('id') ?? ''
  const subs = useMySubstituteClasses()
  const queryClient = useQueryClient()
  const [tab, setTab] = useState<(typeof TABS)[number]['id']>('chamada')
  const today = todayISO()

  const refresh = () => queryClient.invalidateQueries({ queryKey: substituteKeys.all })
  const conclude = useMutation({
    mutationFn: () => concludeClass(db(), id),
    onSuccess: async () => {
      await refresh()
      toast('Chamada concluída. Quem não foi marcado ficou com falta.')
    },
    onError: toastError,
  })
  const setStatus = useMutation({
    mutationFn: (status: ClassStatus) => setClassStatus(db(), id, status),
    onSuccess: refresh,
    onError: toastError,
  })

  if (subs.isPending) return <Loading label="Carregando aula…" />
  if (subs.isError) return <ErrorState error={subs.error} onRetry={() => subs.refetch()} />
  const c = subs.data.find((s) => s.id === id)
  if (!c) return <EmptyState title="Aula não encontrada." action={<BackLink />}>Ela pode ter voltado para o professor da aula.</EmptyState>

  const future = c.date > today && c.status === 'scheduled'
  // Antes do horário da aula: "não haverá aula"; depois: "não houve aula".
  const noClass = noClassText(c.date, c.start_time, today)
  const cancelled = c.status === 'cancelled'
  const busy = conclude.isPending || setStatus.isPending

  return (
    <>
      <BackLink />
      <div className="mt-3 mb-4 flex flex-wrap items-end justify-between gap-3">
        <div>
          <p className="kicker">
            {formatDayLong(c.date)}
            {c.start_time ? ` · ${formatTime(c.start_time)}` : ''}
          </p>
          <h1 className="mt-1 font-display text-3xl uppercase leading-none text-text">{c.gym_name}</h1>
          <p className="mt-2 flex flex-wrap items-center gap-2 text-sm text-dim">
            <span>{c.title}</span>
            {c.status === 'done' ? <Badge tone="success">Concluída</Badge> : cancelled ? <Badge>Cancelada</Badge> : null}
          </p>
        </div>
        {!future ? (
          <div className="flex flex-wrap gap-2">
            {cancelled ? (
              <Button variant="ghost" loading={busy} onPress={() => setStatus.mutate('scheduled')}>Reabrir aula</Button>
            ) : c.status === 'done' ? (
              <Button variant="ghost" loading={busy} onPress={() => setStatus.mutate('scheduled')}>Reabrir chamada</Button>
            ) : (
              <>
                <Button variant="plain" disabled={busy} onPress={() => window.confirm(noClass.question) && setStatus.mutate('cancelled')}>
                  {noClass.action}
                </Button>
                <Button loading={conclude.isPending} disabled={busy} onPress={() => conclude.mutate()}>Concluir chamada</Button>
              </>
            )}
          </div>
        ) : null}
      </div>

      <Card className="mb-5 flex items-center gap-3 border-line-strong bg-tint p-3">
        <Repeat className="size-4 shrink-0 text-accent" />
        <p className="text-sm text-soft">
          Você vai dar esta aula no lugar de <b className="text-text">{c.instructor_name || 'outro professor'}</b>. Você faz a chamada aqui; o plano é
          escrito no app do professor.
        </p>
      </Card>

      <div role="tablist" className="mb-5 flex gap-1 border-b border-line">
        {TABS.map((t) => (
          <button
            key={t.id}
            type="button"
            role="tab"
            aria-selected={tab === t.id}
            onClick={() => setTab(t.id)}
            className={`-mb-px border-b-2 px-3 py-2.5 text-sm font-bold ${tab === t.id ? 'border-gold text-accent' : 'border-transparent text-dim hover:text-text'}`}
          >
            {t.label}
          </button>
        ))}
      </div>

      {tab === 'plano' ? (
        <Plan classId={c.id} />
      ) : future ? (
        <EmptyState title="A chamada abre no dia da aula">Volte aqui no dia para fazer a chamada.</EmptyState>
      ) : cancelled ? (
        <EmptyState title={noClass.title}>Se mudou, reabra a aula para fazer a chamada.</EmptyState>
      ) : (
        <RollCall classId={c.id} gymId={c.gym_id} />
      )}
    </>
  )
}

/** Plano escrito pelo professor da aula, só para leitura. */
function Plan({ classId }: { classId: string }) {
  const plan = useSubstitutePlan(classId)
  const lines = useMemo(() => planToLines(plan.data?.content), [plan.data])
  if (plan.isPending) return <Loading />
  if (plan.isError) return <ErrorState error={plan.error} onRetry={() => plan.refetch()} />
  if (lines.length === 0) return <EmptyState title="Ainda sem plano">O professor da aula ainda não escreveu o plano.</EmptyState>
  return (
    <Card className="space-y-1.5 p-5">
      {lines.map((l, i) =>
        l.kind === 'heading' ? (
          <h3 key={i} className="pt-2 font-display text-lg uppercase text-accent first:pt-0">{l.text}</h3>
        ) : l.kind === 'item' ? (
          <p key={i} className="text-sm text-text" style={{ paddingLeft: `${l.depth + 1}rem`, textIndent: '-0.75rem' }}>• {l.text}</p>
        ) : (
          <p key={i} className="text-sm text-text">{l.text}</p>
        ),
      )}
    </Card>
  )
}

/** Chamada da aula substituída: alunos ativos da academia da aula (e quem já foi marcado). */
function RollCall({ classId, gymId }: { classId: string; gymId: string }) {
  const queryClient = useQueryClient()
  const students = useSubstituteStudents(gymId)
  const attendance = useSubstituteAttendance(classId)
  const [local, setLocal] = useState<ReadonlyMap<string, AttendanceStatus>>(new Map())
  const [search, setSearch] = useState('')
  const [menuFor, setMenuFor] = useState<string | null>(null)

  const drop = (marks: readonly AttendanceMark[]) =>
    setLocal((prev) => {
      const next = new Map(prev)
      for (const m of marks) next.delete(m.student_id)
      return next
    })
  const save = useMutation({
    mutationFn: (marks: AttendanceMark[]) => markAttendanceBatch(db(), marks),
    onMutate: (marks) => setLocal((prev) => new Map([...prev, ...marks.map((m) => [m.student_id, m.status] as const)])),
    onError: (error, marks) => {
      drop(marks)
      toastError(error)
    },
    onSettled: async (_d, _e, marks) => {
      await queryClient.invalidateQueries({ queryKey: substituteKeys.attendance(classId) })
      drop(marks)
    },
  })
  const mark = (ids: readonly string[], status: AttendanceStatus) => {
    const marked_at = new Date().toISOString()
    save.mutate(ids.map((student_id) => ({ class_id: classId, student_id, status, marked_at, source: 'manual' as const })))
  }

  const statusOf = useMemo(() => {
    const map = new Map<string, AttendanceStatus>((attendance.data ?? []).map((a) => [a.student_id, a.status]))
    for (const [sid, st] of local) map.set(sid, st)
    return map
  }, [attendance.data, local])
  const roster = useMemo(
    () => (students.data ?? []).filter((s) => s.active || statusOf.has(s.id)),
    [students.data, statusOf],
  )
  const visible = useMemo(() => {
    const q = normalizeName(search)
    return q ? roster.filter((s) => normalizeName(s.name).includes(q)) : roster
  }, [roster, search])

  if (students.isPending || attendance.isPending) return <Loading />
  if (students.isError || attendance.isError) {
    return <ErrorState error={students.error ?? attendance.error} onRetry={() => { void students.refetch(); void attendance.refetch() }} />
  }
  if (roster.length === 0) {
    return <EmptyState title="Nenhum aluno para a chamada">Os alunos da academia aparecem aqui a partir da véspera da aula.</EmptyState>
  }

  const present = roster.filter((s) => {
    const st = statusOf.get(s.id)
    return st ? isCounted(st) : false
  }).length
  const toggle = (sid: string) => {
    const current = statusOf.get(sid)
    mark([sid], current && isCounted(current) ? 'absent' : 'present')
  }
  const markAll = () => mark(roster.filter((s) => !statusOf.has(s.id) || statusOf.get(s.id) === 'absent').map((s) => s.id), 'present')
  const menuStudent = menuFor ? roster.find((s) => s.id === menuFor) : undefined

  return (
    <div>
      <div className="mb-4 flex flex-wrap items-center gap-3">
        <p className="mr-auto" aria-live="polite">
          <span className="font-display text-4xl text-accent">{present}</span>
          <span className="text-sm text-dim"> / {roster.length} presentes</span>
        </p>
        {roster.length > 8 ? (
          <div className="relative w-full sm:w-64">
            <Search className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-faint" />
            <Input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Buscar aluno" className="h-10 pl-9 text-sm" type="search" />
          </div>
        ) : null}
        <Button variant="ghost" size="sm" onPress={markAll}>Marcar todos</Button>
      </div>

      <ul className="grid gap-1.5 md:grid-cols-2">
        {visible.map((s) => {
          const st = statusOf.get(s.id)
          const checked = !!st && st !== 'absent'
          return (
            <li key={s.id} className={`flex items-stretch rounded-lg border ${checked ? 'border-line-strong bg-surface' : 'border-line'}`}>
              <button type="button" onClick={() => toggle(s.id)} aria-pressed={checked} className="flex min-h-14 min-w-0 flex-1 items-center gap-3 px-3 py-2 text-left">
                <span
                  className={`flex size-7 shrink-0 items-center justify-center rounded border-2 ${
                    checked ? (st === 'late' ? 'border-warning bg-warning text-ink' : st === 'justified' ? 'border-dim bg-dim text-bg' : 'border-success bg-success text-bg') : 'border-line-strong'
                  }`}
                >
                  {checked ? <Check className="size-4" strokeWidth={3} /> : null}
                </span>
                <span className="min-w-0 flex-1">
                  <span className="block truncate font-medium text-text">{s.name}</span>
                  {(st && st !== 'present') || !s.active ? (
                    <span className="block truncate text-xs text-dim">
                      {[st && st !== 'present' ? STATUS_LABEL[st] : null, !s.active ? 'Inativo' : null].filter(Boolean).join(' · ')}
                    </span>
                  ) : null}
                </span>
              </button>
              <button type="button" onClick={() => setMenuFor(s.id)} aria-label={`Mais opções para ${s.name}`} className="flex w-11 items-center justify-center text-faint hover:text-text">
                <MoreVertical className="size-4" />
              </button>
            </li>
          )
        })}
      </ul>
      {visible.length === 0 ? <p className="py-4 text-center text-sm text-dim">Nenhum aluno com esse nome.</p> : null}

      <Dialog open={!!menuStudent} onClose={() => setMenuFor(null)} title={menuStudent?.name ?? ''}>
        <div className="grid grid-cols-2 gap-2">
          {STATUSES.map((st) => (
            <Button
              key={st}
              variant={menuStudent && statusOf.get(menuStudent.id) === st ? 'gold' : 'ghost'}
              onPress={() => {
                if (menuStudent) mark([menuStudent.id], st)
                setMenuFor(null)
              }}
            >
              {STATUS_LABEL[st]}
            </Button>
          ))}
        </div>
        <p className="mt-3 text-xs text-dim">Presença e atraso contam para a graduação. Falta, justificada ou não, não conta.</p>
      </Dialog>
    </div>
  )
}
