'use client'

import { formatDayLong, formatTime, keys, minutesSinceClassStart, noClassText, overlayClassStatus, setClassSubstitute, type ClassRow } from '@kog/core'
import { Badge, Button, Card, cn, EmptyState, Sheet } from '@kog/ui'
import { Ban, MoreVertical, Repeat, RotateCcw, UserX } from 'lucide-react'
import dynamic from 'next/dynamic'
import { useRouter } from 'next/navigation'
import { useState } from 'react'
import { ClassPhotos } from '@/components/class-photos'
import { useParam } from '@/components/common'
import { RollCall } from '@/components/roll-call'
import { Loading, Page } from '@/components/shell'
import { useUserId } from '@/lib/auth'
import { outbox, useOutbox } from '@/lib/outbox'
import { useClass, useClassPhotos, useGymName, useGyms, useInstructors, usePendingClasses, useSave, useStudents, useToday } from '@/lib/queries'
import { db } from '@/lib/supabase'

// O editor (Tiptap/ProseMirror) só é baixado quando a aba Plano é aberta.
const PlanEditor = dynamic(() => import('@/components/plan-editor').then((m) => m.PlanEditor), { ssr: false, loading: () => <Loading /> })

const TABS = [
  { id: 'chamada', label: 'Chamada' },
  { id: 'plano', label: 'Plano' },
  { id: 'fotos', label: 'Fotos' },
] as const
type Tab = (typeof TABS)[number]['id']

/** Aberta 1h ou mais depois do início, a aula começa na aba Fotos: a chamada sai do reconhecimento facial. */
const FACE_FIRST_AFTER_MINUTES = 60

export default function ClassPage() {
  const id = useParam('id')
  const inQueue = useParam('fila') === '1'
  const router = useRouter()
  const klass = useClass(id)
  const gyms = useGyms()
  const pending = usePendingClasses()
  const items = useOutbox()
  const today = useToday()
  const students = useStudents()
  const photos = useClassPhotos(id)
  // ?aba=plano abre direto no plano (toque no lembrete do plano de aula). Sem escolha, a aba inicial vem da aula.
  const [chosenTab, setChosenTab] = useState<Tab | null>(useParam('aba') === 'plano' ? 'plano' : null)
  // Hora de abertura da tela (não muda enquanto o professor está nela).
  const [openedAt] = useState(() => new Date())
  // A aula abriu na aba Fotos para a chamada pelo rosto (sair dela sem foto pede confirmação).
  const [faceMode, setFaceMode] = useState(false)
  const gymNameOf = useGymName()
  const [optionsOpen, setOptionsOpen] = useState(false)

  if (klass.isPending && klass.fetchStatus !== 'paused') return <Loading />
  const c = klass.data
  if (!c) {
    return (
      <Page title="Aula" back>
        <EmptyState title="Aula não encontrada">Ela pode não estar disponível offline.</EmptyState>
      </Page>
    )
  }

  const status = overlayClassStatus(c.status, items, c.id)
  // Professor da academia (o substituto não é): só ele escolhe o substituto e vê as fotos da aula.
  const isMember = !gyms.data || gyms.data.some((g) => g.id === c.gym_id)
  const tabs = isMember ? TABS : TABS.filter((t) => t.id !== 'fotos')
  const hasPhoto =
    (photos.data?.length ?? 0) > 0 || items.some((i) => i.op.type === 'photo.upload' && i.op.meta.class_id === c.id)

  // Aba inicial, decidida uma vez (com alunos e fotos já lidos, do servidor ou do cache offline): chamada pelo rosto
  // quando a aula ainda está aberta, começou há 1h ou mais, não tem foto e há aluno da academia que autorizou a imagem.
  const settled = (q: { data: unknown; fetchStatus: string }) => q.data !== undefined || q.fetchStatus !== 'fetching'
  if (chosenTab === null && settled(students) && settled(photos)) {
    const faceFirst =
      status === 'scheduled' &&
      !hasPhoto &&
      (minutesSinceClassStart(c.date, c.start_time, openedAt) ?? -1) >= FACE_FIRST_AFTER_MINUTES &&
      (students.data ?? []).some((s) => s.gym_id === c.gym_id && s.active && s.image_consent_at)
    setChosenTab(faceFirst ? 'fotos' : 'chamada')
    setFaceMode(faceFirst)
  }
  const tab: Tab = chosenTab === 'fotos' && !isMember ? 'chamada' : (chosenTab ?? 'chamada')
  const setTab = (next: Tab) => {
    if (tab === 'fotos' && next === 'chamada' && faceMode && !hasPhoto) {
      if (!window.confirm('Deseja cancelar a chamada por reconhecimento facial? Você vai fazer a chamada manualmente.')) return
      setFaceMode(false)
    }
    setChosenTab(next)
  }
  const gymName = gymNameOf(c.gym_id)

  // Fila de pendências: ao concluir, pula direto para a próxima aula em aberto.
  const goNext = () => {
    if (!inQueue) return router.back()
    const next = (pending.data ?? []).find((p) => p.id !== c.id && overlayClassStatus(p.status, items, p.id) === 'scheduled')
    router.replace(next ? `/aula?id=${next.id}&fila=1` : '/pendencias')
  }
  const conclude = () => {
    outbox.add({ type: 'class.conclude', classId: c.id })
    goNext()
  }
  // Antes do horário da aula: "não haverá aula"; depois: "não houve aula".
  const noClass = noClassText(c.date, c.start_time, today)
  const cancelQuestion = noClass.question
  const cancel = () => {
    if (!window.confirm(cancelQuestion)) return
    outbox.add({ type: 'class.status', classId: c.id, status: 'cancelled' })
    goNext()
  }
  // Pelo menu de opções: cancela e fica na aula (mostra que não houve/haverá aula, com a opção de reabrir).
  const cancelHere = () => {
    if (!window.confirm(cancelQuestion)) return
    outbox.add({ type: 'class.status', classId: c.id, status: 'cancelled' })
    setOptionsOpen(false)
    setChosenTab('chamada')
  }
  const reopen = () => outbox.add({ type: 'class.status', classId: c.id, status: 'scheduled' })

  return (
    <Page
      title={gymName}
      kicker={`${formatDayLong(c.date)}${c.start_time ? ` · ${formatTime(c.start_time)}` : ''}`}
      back={inQueue ? '/pendencias' : true}
      actions={
        <>
          {status === 'done' ? <Badge tone="success">Concluída</Badge> : status === 'cancelled' ? <Badge>Cancelada</Badge> : null}
          <button type="button" aria-label="Opções da aula" onClick={() => setOptionsOpen(true)} className="flex size-10 items-center justify-center rounded-full text-text active:bg-surface-2">
            <MoreVertical className="size-5" />
          </button>
        </>
      }
    >
      <SubstituteBanner klass={c} canChange={isMember} onChange={() => setOptionsOpen(true)} />
      <div role="tablist" className="mb-4 flex border-b border-line">
        {tabs.map((t) => (
          <button
            key={t.id}
            role="tab"
            aria-selected={tab === t.id}
            onClick={() => setTab(t.id)}
            className={cn('-mb-px h-11 flex-1 border-b-2 font-display text-base uppercase tracking-[0.1em]', tab === t.id ? 'border-gold text-accent' : 'border-transparent text-dim')}
          >
            {t.label}
          </button>
        ))}
      </div>

      {chosenTab === null ? (
        <Loading />
      ) : tab === 'chamada' ? (
        <>
          {c.date > today && status === 'scheduled' ? (
            <EmptyState
              title="A chamada abre no dia da aula"
              action={<Button variant="ghost" onPress={() => setTab('plano')}>Escrever o plano</Button>}
            >
              Até lá, você já pode adiantar o plano. Se não for haver aula,{' '}
              <button type="button" className="font-bold text-accent underline" onClick={cancel}>marque que não haverá aula</button>.
            </EmptyState>
          ) : status === 'cancelled' ? (
            <EmptyState title={noClass.title} action={<Button variant="ghost" onPress={reopen}>Reabrir aula</Button>} />
          ) : (
            <>
              <RollCall klass={c} />
              <div className="fixed inset-x-0 bottom-[calc(4rem+env(safe-area-inset-bottom))] z-30 border-t border-line bg-bg/95 px-4 py-2.5 backdrop-blur">
                <div className="mx-auto flex max-w-xl gap-2">
                  {status === 'done' ? (
                    <>
                      <Button variant="ghost" className="flex-1" onPress={reopen}>Reabrir chamada</Button>
                      {inQueue ? <Button className="flex-1" onPress={goNext}>Próxima</Button> : null}
                    </>
                  ) : (
                    <>
                      <Button variant="plain" className="px-3 whitespace-nowrap" onPress={cancel}>{noClass.short}</Button>
                      <Button className="flex-1" onPress={conclude}>{inQueue ? 'Concluir · próxima' : 'Concluir chamada'}</Button>
                    </>
                  )}
                </div>
              </div>
              <div className="h-20" />
            </>
          )}
        </>
      ) : tab === 'plano' ? (
        <PlanEditor classId={c.id} gymId={c.gym_id} shareContext={{ gymName, date: c.date }} />
      ) : (
        <ClassPhotos klass={c} />
      )}

      <ClassOptions
        open={optionsOpen}
        onClose={() => setOptionsOpen(false)}
        klass={c}
        status={status}
        isMember={isMember}
        noClassAction={noClass.action}
        onCancel={cancelHere}
        onReopen={() => { reopen(); setOptionsOpen(false) }}
      />
    </Page>
  )
}

/** Aviso da substituição no topo da aula. */
function SubstituteBanner({ klass, canChange, onChange }: { klass: ClassRow; canChange: boolean; onChange: () => void }) {
  const userId = useUserId()
  const instructors = useInstructors()
  if (!klass.substitute_id) return null
  const name = (id: string) => instructors.data?.find((i) => i.id === id)?.name || 'outro professor'
  const mine = klass.substitute_id === userId
  return (
    <Card className="mb-4 flex items-center gap-3 border-line-strong bg-tint p-3">
      <Repeat className="size-4 shrink-0 text-accent" />
      <p className="min-w-0 flex-1 text-sm text-soft">
        {mine ? (
          <>Você vai dar esta aula no lugar de <b className="text-text">{name(klass.instructor_id)}</b>. Pode escrever o plano e fazer a chamada.</>
        ) : (
          <><b className="text-text">{name(klass.substitute_id)}</b> vai dar esta aula no seu lugar. Vocês dois podem mexer no plano e na chamada.</>
        )}
      </p>
      {canChange && !mine ? <Button variant="plain" size="sm" onPress={onChange}>Trocar</Button> : null}
    </Card>
  )
}

/** Menu da aula: cancelar ou reabrir, e passar a aula para outro professor. */
function ClassOptions({
  open, onClose, klass, status, isMember, noClassAction, onCancel, onReopen,
}: {
  open: boolean
  onClose: () => void
  klass: ClassRow
  status: ClassRow['status']
  isMember: boolean
  noClassAction: string
  onCancel: () => void
  onReopen: () => void
}) {
  const userId = useUserId()
  const instructors = useInstructors()
  const [picking, setPicking] = useState(false)
  const save = useSave(
    (substituteId: string | null) => setClassSubstitute(db(), klass.id, substituteId),
    [['classes'], keys.class(klass.id)],
    () => { setPicking(false); onClose() },
  )
  const close = () => { setPicking(false); onClose() }
  const candidates = (instructors.data ?? []).filter((i) => i.id !== userId && i.id !== klass.substitute_id)

  if (picking) {
    return (
      <Sheet open={open} onClose={close} title="Quem vai dar esta aula?">
        {instructors.isError ? (
          <div className="py-4 text-center text-sm text-dim">
            <p>Não foi possível carregar os professores.</p>
            <Button variant="ghost" size="sm" className="mt-2" onPress={() => instructors.refetch()}>Tentar de novo</Button>
          </div>
        ) : instructors.isPending ? (
          <Loading />
        ) : candidates.length === 0 ? (
          <p className="py-4 text-center text-sm text-dim">Nenhum outro professor na equipe.</p>
        ) : (
          <div className="space-y-2">
            {candidates.map((i) => (
              <Button key={i.id} variant="ghost" block disabled={save.isPending} onPress={() => save.mutate(i.id)}>{i.name || 'Professor sem nome'}</Button>
            ))}
          </div>
        )}
        <p className="mt-3 text-xs text-dim">
          A aula aparece em Hoje para o professor escolhido (ou em Diários, se ele usa o sistema da academia). Ele e você podem fazer a chamada.
        </p>
      </Sheet>
    )
  }

  return (
    <Sheet open={open} onClose={close} title="Opções da aula">
      <div className="space-y-2">
        {isMember && status !== 'cancelled' ? (
          <Button variant="ghost" block onPress={() => setPicking(true)}>
            <Repeat className="size-4" /> {klass.substitute_id ? 'Trocar o professor substituto' : 'Outro professor vai dar esta aula'}
          </Button>
        ) : null}
        {isMember && klass.substitute_id ? (
          <Button variant="ghost" block loading={save.isPending} onPress={() => save.mutate(null)}>
            <UserX className="size-4" /> Tirar o substituto (eu dou a aula)
          </Button>
        ) : null}
        {status === 'cancelled' ? (
          <Button variant="ghost" block onPress={onReopen}><RotateCcw className="size-4" /> Reabrir aula</Button>
        ) : status === 'scheduled' ? (
          <Button variant="ghost" block onPress={onCancel}>
            <Ban className="size-4" /> {noClassAction}
          </Button>
        ) : (
          <p className="text-sm text-dim">Chamada concluída. Para cancelar, reabra a chamada primeiro.</p>
        )}
      </div>
    </Sheet>
  )
}
