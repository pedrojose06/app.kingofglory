'use client'

// Enquadramento da foto do aluno (editor compartilhado do @kog/face-kit) no diálogo da academia.

import { PhotoCrop } from '@kog/face-kit'
import { Dialog } from '@/components/kit'

export function PhotoCropDialog({ file, onCancel, onConfirm }: { file: File; onCancel: () => void; onConfirm: (photo: Blob) => void }) {
  return (
    <Dialog open onClose={onCancel} title="Enquadrar a foto">
      <PhotoCrop file={file} onCancel={onCancel} onConfirm={(photo) => onConfirm(photo)} />
    </Dialog>
  )
}
