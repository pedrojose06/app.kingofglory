'use client'

// Foto do aluno no perfil. A do cadastro do aluno (quando ele tem conta) tem preferência; enquanto ela não existe, o
// professor coloca uma à mão para lembrar o rosto. Quando o aluno manda a dele, ela passa a aparecer no lugar.
// O rosto da foto colocada à mão também vira referência do reconhecimento facial (só o vetor vai para o banco).

import { keys, saveStudentPhoto, setStudentPhoto, type Student } from '@kog/core'
import { analyzePhoto, type FaceProgress } from '@kog/face-kit'
import { Button, Sheet } from '@kog/ui'
import { useQueryClient } from '@tanstack/react-query'
import { Camera, ImagePlus, Trash2 } from 'lucide-react'
import { useRef, useState, type ChangeEvent } from 'react'
import { StudentAvatar } from '@/components/common'
import { compressFace } from '@/components/face-photo'
import { useStudentPhotoLinks } from '@/lib/queries'
import { db } from '@/lib/supabase'
import { toast, toastError } from '@/lib/toast'

/** Vetor do maior rosto da foto (pode ter alguém atrás); null sem rosto ou se o reconhecimento falhar. */
async function faceVectorOf(photo: Blob, onProgress?: (p: FaceProgress) => void): Promise<number[] | null> {
  try {
    const { faces } = await analyzePhoto(photo, onProgress, { pad: 1.5 })
    const face = [...faces].sort((a, b) => b.box.w * b.box.h - a.box.w * a.box.h)[0]
    return face ? face.embedding : null
  } catch {
    return null
  }
}

const progressLabel = (p: FaceProgress | null) =>
  p?.stage === 'download' ? `Baixando o reconhecimento facial… ${Math.round((p.done / Math.max(p.total, 1)) * 100)}%` : 'Procurando o rosto…'

export function StudentPhotoSection({ student }: { student: Student }) {
  const queryClient = useQueryClient()
  const links = useStudentPhotoLinks()
  const cameraRef = useRef<HTMLInputElement>(null)
  const galleryRef = useRef<HTMLInputElement>(null)
  const [busy, setBusy] = useState<string | null>(null)
  const [open, setOpen] = useState(false)
  const link = links.data?.[student.id]
  const fromSignup = link?.source === 'signup'
  const hasManual = Boolean(student.photo_path)

  async function refresh() {
    await queryClient.invalidateQueries({ queryKey: keys.students })
  }

  async function onFile(e: ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0]
    e.target.value = ''
    if (!file) return
    if (!file.type.startsWith('image/')) return toastError(new Error('Escolha uma imagem.'))
    try {
      setBusy('Preparando a foto…')
      const photo = await compressFace(file)
      const vector = student.face_opt_out_at ? null : await faceVectorOf(photo, (p) => setBusy(progressLabel(p)))
      setBusy('Salvando a foto…')
      await saveStudentPhoto(db(), student, { id: crypto.randomUUID(), file: photo }, vector)
      await refresh()
      toast(fromSignup ? 'Foto salva. Continua aparecendo a foto do cadastro do aluno.' : 'Foto salva.')
    } catch (error) {
      toastError(error)
    } finally {
      setBusy(null)
    }
  }

  async function remove() {
    if (!window.confirm('Remover a foto colocada à mão?')) return
    try {
      setBusy('Removendo…')
      await setStudentPhoto(db(), student.id, null, null)
      await refresh()
      toast('Foto removida.')
    } catch (error) {
      toastError(error)
    } finally {
      setBusy(null)
    }
  }

  return (
    <div className="mb-4 flex flex-col items-center gap-2 text-center">
      {link ? (
        <>
          <button type="button" onClick={() => setOpen(true)} aria-label={`Ver foto de ${student.name}`}>
            <StudentAvatar url={link.url} name={student.name} className="size-28 text-2xl ring-2 ring-line-strong" />
          </button>
          <Sheet open={open} onClose={() => setOpen(false)} title={student.name}>
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src={link.url} alt={`Foto de ${student.name}`} className="w-full rounded" />
          </Sheet>
        </>
      ) : (
        <StudentAvatar name={student.name} className="size-28 text-2xl ring-2 ring-line-strong" />
      )}

      {fromSignup ? (
        <p className="text-xs text-dim">Foto que o aluno mandou no cadastro.</p>
      ) : (
        <>
          <input ref={cameraRef} type="file" accept="image/*" capture="environment" hidden onChange={onFile} />
          <input ref={galleryRef} type="file" accept="image/*" hidden onChange={onFile} />
          {busy ? (
            <p className="text-sm text-dim">{busy}</p>
          ) : (
            <div className="flex flex-wrap justify-center gap-2">
              <Button size="sm" variant="ghost" onPress={() => cameraRef.current?.click()}>
                <Camera className="size-4" /> Tirar foto
              </Button>
              <Button size="sm" variant="ghost" onPress={() => galleryRef.current?.click()}>
                <ImagePlus className="size-4" /> {hasManual ? 'Trocar' : 'Galeria'}
              </Button>
              {hasManual ? (
                <Button size="sm" variant="ghost" onPress={remove} aria-label="Remover foto">
                  <Trash2 className="size-4" />
                </Button>
              ) : null}
            </div>
          )}
          <p className="max-w-xs text-xs text-dim">
            {hasManual
              ? 'Foto colocada por você. Quando o aluno mandar a foto no cadastro, ela fica no lugar desta.'
              : 'Coloque uma foto para lembrar o rosto do aluno. Quando ele mandar a dele no cadastro, ela fica no lugar.'}
          </p>
        </>
      )}
    </div>
  )
}
