'use client'

// Foto do aluno colocada pelo professor (no cadastro e no perfil). Costuma ser a foto do treino: o editor procura os
// rostos, centraliza no do aluno (com várias pessoas, o professor toca no rosto certo) e recorta.
// A foto do cadastro do aluno (quando ele tem conta) tem preferência; quando ele manda a dele, ela aparece no lugar.
// O rosto escolhido também vira referência do reconhecimento facial (só o vetor vai para o banco).

import { keys, saveStudentPhoto, setStudentPhoto, type Student } from '@kog/core'
import { PhotoCrop } from '@kog/face-kit'
import { Button, Sheet } from '@kog/ui'
import { useQueryClient } from '@tanstack/react-query'
import { Camera, ImagePlus, Trash2 } from 'lucide-react'
import { useEffect, useRef, useState, type ChangeEvent, type ReactNode } from 'react'
import { StudentAvatar } from '@/components/common'
import { useStudentPhotoLinks } from '@/lib/queries'
import { db } from '@/lib/supabase'
import { toast, toastError } from '@/lib/toast'

/** Foto já enquadrada, com o vetor do rosto escolhido (null se não achou rosto). */
export interface PickedPhoto {
  blob: Blob
  embedding: number[] | null
}

/** Envia a foto colocada pelo professor (troca a anterior). Aluno fora do reconhecimento fica só com a foto. */
export async function saveManualPhoto(student: Pick<Student, 'id' | 'gym_id' | 'face_opt_out_at'>, photo: PickedPhoto): Promise<void> {
  await saveStudentPhoto(db(), student, { id: crypto.randomUUID(), file: photo.blob }, student.face_opt_out_at ? null : photo.embedding)
}

/**
 * Escolher a foto (câmera ou galeria) e enquadrar no rosto, na própria tela (sem abrir outra janela: o cadastro já é
 * uma). Enquanto enquadra, o editor ocupa o lugar da foto e dos botões.
 */
export function PhotoChooser({
  avatar, hint, hasPhoto, busy, extra, onPicked,
}: {
  avatar: ReactNode
  hint: string
  hasPhoto: boolean
  busy?: string | null
  /** Outros botões (ex.: remover). */
  extra?: ReactNode
  onPicked: (photo: PickedPhoto) => void
}) {
  const cameraRef = useRef<HTMLInputElement>(null)
  const galleryRef = useRef<HTMLInputElement>(null)
  const [cropping, setCropping] = useState<File | null>(null)

  function onFile(e: ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0]
    e.target.value = ''
    if (!file) return
    if (!file.type.startsWith('image/')) return toastError(new Error('Escolha uma imagem.'))
    setCropping(file)
  }

  if (cropping) {
    return (
      <div className="rounded border border-line p-3">
        <p className="mb-2 text-sm font-bold text-text">Enquadrar no rosto do aluno</p>
        <PhotoCrop
          file={cropping}
          onCancel={() => setCropping(null)}
          onConfirm={(blob, embedding) => {
            setCropping(null)
            onPicked({ blob, embedding })
          }}
        />
      </div>
    )
  }

  return (
    <div className="flex items-center gap-3">
      <input ref={cameraRef} type="file" accept="image/*" capture="environment" hidden onChange={onFile} />
      <input ref={galleryRef} type="file" accept="image/*" hidden onChange={onFile} />
      {avatar}
      <div className="min-w-0 flex-1">
        {busy ? (
          <p className="text-sm text-dim">{busy}</p>
        ) : (
          <div className="flex flex-wrap gap-2">
            <Button size="sm" variant="ghost" onPress={() => cameraRef.current?.click()}>
              <Camera className="size-4" /> Tirar foto
            </Button>
            <Button size="sm" variant="ghost" onPress={() => galleryRef.current?.click()}>
              <ImagePlus className="size-4" /> {hasPhoto ? 'Trocar' : 'Galeria'}
            </Button>
            {extra}
          </div>
        )}
        <p className="mt-1.5 text-xs text-dim">{hint}</p>
      </div>
    </div>
  )
}

/** Prévia de uma foto ainda não enviada. */
export function useBlobUrl(blob: Blob | null | undefined): string | undefined {
  const [url, setUrl] = useState<string>()
  useEffect(() => {
    if (!blob) return setUrl(undefined)
    const objectUrl = URL.createObjectURL(blob)
    setUrl(objectUrl)
    return () => URL.revokeObjectURL(objectUrl)
  }, [blob])
  return url
}

/** Foto no perfil do aluno. */
export function StudentPhotoSection({ student }: { student: Student }) {
  const queryClient = useQueryClient()
  const links = useStudentPhotoLinks()
  const [busy, setBusy] = useState<string | null>(null)
  const [open, setOpen] = useState(false)
  const link = links.data?.[student.id]
  const fromSignup = link?.source === 'signup'
  const hasManual = Boolean(student.photo_path)

  async function refresh() {
    await queryClient.invalidateQueries({ queryKey: keys.students })
  }

  async function save(photo: PickedPhoto) {
    try {
      setBusy('Salvando a foto…')
      await saveManualPhoto(student, photo)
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

  const avatar = link ? (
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
  )

  if (fromSignup) {
    return (
      <div className="mb-4 flex flex-col items-center gap-2 text-center">
        {avatar}
        <p className="text-xs text-dim">Foto que o aluno mandou no cadastro.</p>
      </div>
    )
  }

  return (
    <div className="mb-4">
      <PhotoChooser
        avatar={avatar}
        hasPhoto={hasManual}
        busy={busy}
        onPicked={save}
        extra={
          hasManual ? (
            <Button size="sm" variant="ghost" onPress={remove} aria-label="Remover foto">
              <Trash2 className="size-4" />
            </Button>
          ) : null
        }
        hint={
          hasManual
            ? 'Foto colocada por você. Quando o aluno mandar a foto no cadastro, ela fica no lugar desta.'
            : 'Pode ser a foto do treino: você enquadra no rosto do aluno. Quando ele mandar a dele no cadastro, ela fica no lugar.'
        }
      />
    </div>
  )
}
