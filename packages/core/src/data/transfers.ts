import type { Db } from '../types'
import { unwrap } from './util'

/** Professor para quem dá para transferir um aluno (com as academias dele, só os nomes). */
export interface TransferTarget {
  profile_id: string
  name: string
  gym_names: string[]
}

/** Transferência aguardando resposta: `in` = recebida (aceitar em Pendências), `out` = enviada por mim. */
export interface StudentTransfer {
  id: string
  direction: 'in' | 'out'
  student_id: string
  student_name: string
  from_gym_name: string
  from_profile_name: string
  to_profile_name: string
  note: string | null
  created_at: string
}

export async function listTransferTargets(db: Db): Promise<TransferTarget[]> {
  return unwrap(await db.rpc('student_transfer_targets'))
}

export async function listMyTransfers(db: Db): Promise<StudentTransfer[]> {
  return unwrap(await db.rpc('my_student_transfers')).map((t) => ({ ...t, direction: t.direction === 'in' ? 'in' : 'out' }))
}

/** Só o professor titular da academia do aluno pode pedir. */
export async function requestStudentTransfer(db: Db, input: { studentId: string; toProfileId: string; note?: string }): Promise<string> {
  return unwrap(
    await db.rpc('request_student_transfer', { p_student_id: input.studentId, p_to_profile_id: input.toProfileId, ...(input.note?.trim() ? { p_note: input.note.trim() } : {}) }),
  )
}

export async function cancelStudentTransfer(db: Db, transferId: string): Promise<void> {
  unwrap(await db.rpc('cancel_student_transfer', { p_transfer_id: transferId }))
}

export async function declineStudentTransfer(db: Db, transferId: string): Promise<void> {
  unwrap(await db.rpc('decline_student_transfer', { p_transfer_id: transferId }))
}

/** O aluno entra na academia escolhida, levando o saldo de presenças e as graduações. */
export async function acceptStudentTransfer(db: Db, transferId: string, gymId: string): Promise<void> {
  unwrap(await db.rpc('accept_student_transfer', { p_transfer_id: transferId, p_gym_id: gymId }))
}
