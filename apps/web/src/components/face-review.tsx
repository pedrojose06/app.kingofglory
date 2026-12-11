'use client'

// Revisão dos rostos de uma foto do treino (a tela em si é de @kog/face-kit). Aqui só o que é do app do professor:
// as respostas e as presenças vão pela fila offline, e o que o app aprendeu já vale para a próxima foto.

import { keys, type StoredReference } from '@kog/core'
import { FaceReview as SharedFaceReview, type FaceReviewProps, type FaceReviewSave } from '@kog/face-kit'
import { useQueryClient } from '@tanstack/react-query'
import { outbox } from '@/lib/outbox'
import { toast } from '@/lib/toast'

export type { FaceReviewTarget, FaceReviewWalkIn } from '@kog/face-kit'

/** Aluno de outra academia confirmado na foto: presença avulsa no dia da aula, no lugar da aula. */
export interface OutsiderWalkIn {
  date: string
  location: string
  nameOf: (studentId: string) => string
}

export function FaceReview({ outsiderWalkIn, ...props }: Omit<FaceReviewProps, 'onSave'> & { outsiderWalkIn?: OutsiderWalkIn }) {
  const queryClient = useQueryClient()

  function save({ target, items, added, toMark, outsiders }: FaceReviewSave) {
    // A fila é em ordem: a foto sobe antes das decisões, e as presenças vão pelo mesmo caminho da chamada.
    if (items.length > 0) outbox.add({ type: 'face.decisions', classId: target.classId, gymId: target.gymId, items })
    for (const studentId of toMark) {
      outbox.add({
        type: 'attendance.mark',
        mark: { class_id: target.classId, student_id: studentId, status: 'present', source: 'face', marked_at: new Date().toISOString() },
      })
    }
    // O que acabou de aprender já vale para a próxima foto, mesmo offline.
    if (added.length > 0) {
      queryClient.setQueryData<StoredReference[]>(keys.faceReferences(target.gymId), (old) => [...(old ?? []), ...added])
    }
    if (outsiders.length > 0 && outsiderWalkIn) {
      outbox.add({ type: 'walkin.add', student_ids: outsiders, date: outsiderWalkIn.date, location: outsiderWalkIn.location })
    }
    const n = items.filter((i) => i.student_id).length
    const base = n > 0 ? `${n} ${n === 1 ? 'presença marcada' : 'presenças marcadas'} pelo rosto` : 'Respostas salvas'
    const others = outsiders.length > 0 && outsiderWalkIn
      ? `. ${outsiders.map(outsiderWalkIn.nameOf).join(', ')} ${outsiders.length === 1 ? 'ficou' : 'ficaram'} como avulsa (outra academia)`
      : ''
    toast(base + others)
  }

  return <SharedFaceReview {...props} onSave={save} />
}
