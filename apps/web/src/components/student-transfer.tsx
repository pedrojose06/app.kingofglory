'use client'

// Transferência de aluno entre professores. O professor titular pede no cadastro do aluno; o outro professor aceita
// em Pendências, escolhendo a academia. O aluno leva as graduações e o saldo de presenças; o professor antigo deixa
// de ver o aluno. Precisa de internet (não passa pela fila offline).

import {
  acceptStudentTransfer, cancelStudentTransfer, declineStudentTransfer, formatDateBR, keys, requestStudentTransfer,
  type Student, type StudentTransfer, type TransferTarget,
} from '@kog/core'
import { Button, Card, Field, Select, Sheet, Textarea } from '@kog/ui'
import { ArrowRightLeft, Check } from 'lucide-react'
import { useState } from 'react'
import { Section } from '@/components/common'
import { Loading } from '@/components/shell'
import { useGyms, useSave, useStudentTransfers, useTransferTargets } from '@/lib/queries'
import { db } from '@/lib/supabase'
import { toast } from '@/lib/toast'

/** No cadastro do aluno: pedir a transferência, ou ver/cancelar a que está aguardando resposta. */
export function StudentTransferSection({ student }: { student: Student }) {
  const transfers = useStudentTransfers()
  const [open, setOpen] = useState(false)
  const [to, setTo] = useState('')
  const [note, setNote] = useState('')
  const targets = useTransferTargets(open)
  const pending = transfers.data?.find((t) => t.direction === 'out' && t.student_id === student.id)

  const request = useSave(
    async () => {
      const target = list.find((t) => targetKey(t) === to)
      if (!target) throw new Error('Escolha o professor')
      await requestStudentTransfer(db(), {
        studentId: student.id,
        to: target.profile_id ? { profileId: target.profile_id } : { gymId: target.gym_id ?? '' },
        note,
      })
    },
    [keys.studentTransfers],
    () => {
      setOpen(false)
      toast('Pedido enviado. O aluno muda quando o outro professor aceitar.')
    },
  )
  const cancel = useSave((id: string) => cancelStudentTransfer(db(), id), [keys.studentTransfers], () => toast('Transferência cancelada'))

  const list = targets.data ?? []
  const academies = list.filter((t) => !t.profile_id)
  const professors = list.filter((t) => t.profile_id)
  const targetKey = (t: TransferTarget) => (t.profile_id ? `p:${t.profile_id}` : `g:${t.gym_id}`)
  const chosen = list.find((t) => targetKey(t) === to)

  return (
    <Section title="Transferência">
      {pending ? (
        <Card className="p-3">
          <p className="text-sm text-text">
            Aguardando <strong>{pending.to_name}</strong> aceitar desde {formatDateBR(pending.created_at.slice(0, 10))}.
          </p>
          {pending.note ? <p className="mt-1 text-xs text-dim">“{pending.note}”</p> : null}
          <Button variant="ghost" block className="mt-3" loading={cancel.isPending}
            onPress={() => window.confirm('Cancelar a transferência?') && cancel.mutate(pending.id)}>
            Cancelar transferência
          </Button>
        </Card>
      ) : (
        <>
          <Button variant="ghost" block onPress={() => { setTo(''); setNote(''); setOpen(true) }}>
            <ArrowRightLeft className="size-4" /> Transferir para outro professor
          </Button>
          <p className="mt-2 text-center text-xs text-dim">
            O aluno vai com a faixa e o total de treinos. Depois que o outro professor aceitar, ele sai da sua lista.
          </p>
        </>
      )}

      <Sheet open={open} onClose={() => setOpen(false)} title={`Transferir ${student.name}`}>
        {targets.isPending ? (
          <Loading />
        ) : targets.isError ? (
          <p className="text-sm text-dim">Sem conexão. A transferência precisa de internet.</p>
        ) : list.length === 0 ? (
          <p className="text-sm text-dim">Nenhum outro professor ou academia para receber o aluno.</p>
        ) : (
          <div className="space-y-3">
            <Field
              label="Para onde"
              hint={!chosen ? undefined : chosen.profile_id ? `Academias: ${chosen.gym_names.join(', ')}` : 'A administração da academia aceita no sistema da academia.'}
            >
              <Select value={to} onChange={(e) => setTo(e.target.value)}>
                <option value="">Escolha</option>
                {academies.length > 0 ? (
                  <optgroup label="Academia">
                    {academies.map((t) => <option key={targetKey(t)} value={targetKey(t)}>{t.name}</option>)}
                  </optgroup>
                ) : null}
                <optgroup label="Professores">
                  {professors.map((t) => <option key={targetKey(t)} value={targetKey(t)}>{t.name}</option>)}
                </optgroup>
              </Select>
            </Field>
            <Field label="Recado (opcional)">
              <Textarea value={note} onChange={(e) => setNote(e.target.value)} maxLength={500} placeholder="Ex.: mudou de bairro, vai treinar na sua academia" />
            </Field>
            <p className="text-xs text-dim">
              {chosen && !chosen.profile_id ? 'A administração da academia aceita.' : 'O outro professor aceita em Pendências e escolhe a academia.'} Vão junto: faixa e graus, total de treinos (contando para a
              graduação), conta no app e autorização de imagem. As presenças antigas continuam nas suas aulas.
            </p>
            <Button block loading={request.isPending} disabled={!to} onPress={() => request.mutate()}>Pedir transferência</Button>
          </div>
        )}
      </Sheet>
    </Section>
  )
}

/** Em Pendências: transferências recebidas. Some quando não há nenhuma. */
export function StudentTransfersSection() {
  const transfers = useStudentTransfers()
  const incoming = (transfers.data ?? []).filter((t) => t.direction === 'in')
  if (incoming.length === 0) return null
  return (
    <Section title={incoming.length === 1 ? '1 aluno transferido para você' : `${incoming.length} alunos transferidos para você`}>
      <div className="space-y-2">
        {incoming.map((t) => <IncomingTransfer key={t.id} transfer={t} />)}
      </div>
      <p className="mt-2 text-xs text-dim">
        Aceitando, o aluno entra na academia escolhida com a faixa e o total de treinos. As presenças antigas ficam com o outro professor.
      </p>
    </Section>
  )
}

function IncomingTransfer({ transfer: t }: { transfer: StudentTransfer }) {
  const gyms = useGyms()
  const mine = (gyms.data ?? []).filter((g) => !g.management_enabled)
  const [gymId, setGymId] = useState('')
  // Pedido para a academia com gestão: o aluno entra nela; para o professor, numa das academias dele.
  const gym = t.to_gym_id ?? (gymId || mine[0]?.id || '')
  const invalidate = [keys.studentTransfers, keys.students, keys.progress, ['attendance']] as const
  const accept = useSave(
    async () => {
      if (!gym) throw new Error('Cadastre uma academia antes de aceitar')
      await acceptStudentTransfer(db(), t.id, gym)
    },
    invalidate,
    () => toast(`${t.student_name} agora é seu aluno`),
  )
  const decline = useSave(() => declineStudentTransfer(db(), t.id), [keys.studentTransfers], () => toast('Transferência recusada'))

  return (
    <Card className="p-3">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <p className="truncate font-bold text-text">{t.student_name}</p>
          <p className="text-xs text-dim">De {t.from_profile_name} · {t.from_gym_name}</p>
          {t.to_gym_id ? <p className="text-xs font-bold uppercase tracking-[0.08em] text-accent">Para {t.to_name}</p> : null}
        </div>
        <span className="shrink-0 text-xs text-dim">{formatDateBR(t.created_at.slice(0, 10))}</span>
      </div>
      {t.note ? <p className="mt-1.5 text-sm text-soft">“{t.note}”</p> : null}
      {!t.to_gym_id && mine.length > 1 ? (
        <Field label="Entra na academia" className="mt-3">
          <Select value={gym} onChange={(e) => setGymId(e.target.value)}>
            {mine.map((g) => <option key={g.id} value={g.id}>{g.name}</option>)}
          </Select>
        </Field>
      ) : null}
      <div className="mt-3 grid grid-cols-2 gap-2">
        <Button variant="ghost" className="text-danger" loading={decline.isPending} disabled={accept.isPending}
          onPress={() => window.confirm(`Recusar a transferência de ${t.student_name}?`) && decline.mutate(undefined)}>
          Recusar
        </Button>
        <Button loading={accept.isPending} disabled={!gym || decline.isPending} onPress={() => accept.mutate(undefined)}>
          <Check className="size-4" /> Aceitar
        </Button>
      </div>
    </Card>
  )
}
