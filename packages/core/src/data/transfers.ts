import type { Db } from '../types'
import { unwrap } from './util'

/**
 * Destino de uma transferência: um professor (com as academias dele, só os nomes) ou uma academia com gestão
 * (a Matriz), em que quem aceita é o administrador da academia.
 */
export interface TransferTarget {
  profile_id: string | null
  gym_id: string | null
  name: string
  gym_names: string[]
}

/**
 * Transferência aguardando resposta. Pode ser as duas coisas ao mesmo tempo: o professor titular que também é admin
 * da Matriz manda o próprio aluno para a Matriz e é ele quem aceita.
 */
export interface StudentTransfer {
  id: string
  /** Eu pedi (aparece no cadastro do aluno, com "Cancelar"). */
  sent_by_me: boolean
  /** Eu respondo (aparece em Pendências / Cadastros, com "Aceitar" e "Recusar"). */
  can_answer: boolean
  student_id: string
  student_name: string
  from_gym_name: string
  from_profile_name: string
  /** Professor de destino ou, no pedido para a academia, o nome dela. */
  to_name: string
  /** Preenchido quando o pedido é para uma academia com gestão: o aluno entra nela. */
  to_gym_id: string | null
  note: string | null
  created_at: string
}

export async function listTransferTargets(db: Db): Promise<TransferTarget[]> {
  return unwrap(await db.rpc('student_transfer_targets'))
}

export async function listMyTransfers(db: Db): Promise<StudentTransfer[]> {
  return unwrap(await db.rpc('my_student_transfers')).map(({ direction: _direction, ...t }) => t)
}

/** Só o professor titular da academia do aluno pode pedir. Destino: um professor ou uma academia com gestão. */
export async function requestStudentTransfer(
  db: Db,
  input: { studentId: string; to: { profileId: string } | { gymId: string }; note?: string },
): Promise<string> {
  return unwrap(
    await db.rpc('request_student_transfer', {
      p_student_id: input.studentId,
      ...('profileId' in input.to ? { p_to_profile_id: input.to.profileId } : { p_to_gym_id: input.to.gymId }),
      ...(input.note?.trim() ? { p_note: input.note.trim() } : {}),
    }),
  )
}

export async function cancelStudentTransfer(db: Db, transferId: string): Promise<void> {
  unwrap(await db.rpc('cancel_student_transfer', { p_transfer_id: transferId }))
}

export async function declineStudentTransfer(db: Db, transferId: string): Promise<void> {
  unwrap(await db.rpc('decline_student_transfer', { p_transfer_id: transferId }))
}

/** O aluno entra na academia escolhida (no pedido para a academia, ela mesma), levando o saldo e as graduações. */
export async function acceptStudentTransfer(db: Db, transferId: string, gymId: string): Promise<void> {
  unwrap(await db.rpc('accept_student_transfer', { p_transfer_id: transferId, p_gym_id: gymId }))
}
