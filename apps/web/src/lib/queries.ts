'use client'

import {
  countPresentByClass, ensureClasses, getPlanTemplate, getGraduationSchedule, listAbsenceStreaks, listClassTurnout, getClass, getLessonPlan, getLessonPlanReminder, getProfile, keys, listClassAttendance, listClassesByDate,
  listClassesRange, listClassPhotos, listGuardianConsents, listGraduations, listGyms, listMyGymStarts, listPendingClasses, listProgress, listRanks, listReminders, listSchedules,
  listPlannedClassIds, listPlanReviews, listInstructors, listSubstituteGyms, listFaceReferences, listPhotoFaces, listStudentAttendance, listStudentPhotos, listMyTransfers, listStudentRequests, listStudents, listTransferTargets, listWalkInLocations, todayISO, type ClassRow, type Student, type StudentPhotoLink,
} from '@kog/core'
import { useMutation, useQueries, useQuery, useQueryClient } from '@tanstack/react-query'
import { useCallback, useEffect, useState } from 'react'
import { useUserId } from './auth'
import { db } from './supabase'
import { toastError } from './toast'

/** Dia de hoje em São Paulo; atualiza se o app ficar aberto na virada do dia. */
export function useToday(): string {
  const [today, setToday] = useState(() => todayISO())
  useEffect(() => {
    const tick = () => setToday(todayISO())
    const timer = window.setInterval(tick, 60_000)
    document.addEventListener('visibilitychange', tick)
    return () => {
      window.clearInterval(timer)
      document.removeEventListener('visibilitychange', tick)
    }
  }, [])
  return today
}

export const useProfile = () => {
  const userId = useUserId()
  return useQuery({ queryKey: keys.profile, queryFn: () => getProfile(db(), userId), enabled: !!userId })
}
export const useGyms = () => useQuery({ queryKey: keys.gyms, queryFn: () => listGyms(db()) })
/** Desde quando o professor logado dá aula em cada academia. */
export const useMyGymStarts = () => {
  const userId = useUserId()
  return useQuery({ queryKey: keys.myGymStarts, queryFn: () => listMyGymStarts(db(), userId), enabled: !!userId })
}
export const useSchedules = () => useQuery({ queryKey: keys.schedules, queryFn: () => listSchedules(db()) })
export const useReminders = () => useQuery({ queryKey: keys.reminders, queryFn: () => listReminders(db()) })
export const usePlanReminder = () => useQuery({ queryKey: keys.planReminder, queryFn: () => getLessonPlanReminder(db()) })
export const useAbsenceStreaks = () => useQuery({ queryKey: keys.absenceStreaks, queryFn: () => listAbsenceStreaks(db()) })
export const useClassTurnout = () => useQuery({ queryKey: keys.classTurnout, queryFn: () => listClassTurnout(db()) })
/**
 * Alunos das academias do professor. A RLS também libera, perto da data, os alunos da academia de uma aula que ele
 * substitui: esses ficam fora das listas gerais e só aparecem na chamada daquela aula (useClassStudents).
 */
export const useStudents = () => {
  const gyms = useGyms()
  const select = useCallback(
    (rows: Student[]) => {
      if (!gyms.data) return rows
      const mine = new Set(gyms.data.map((g) => g.id))
      return rows.filter((s) => mine.has(s.gym_id))
    },
    [gyms.data],
  )
  return useQuery({ queryKey: keys.students, queryFn: () => listStudents(db()), select })
}
/** Alunos de uma academia, inclusive a de uma aula que o professor substitui (chamada). */
export const useClassStudents = (gymId: string) => {
  const select = useCallback((rows: Student[]) => rows.filter((s) => s.gym_id === gymId), [gymId])
  return useQuery({ queryKey: keys.students, queryFn: () => listStudents(db()), select })
}
/** Termos do responsável dos alunos menores (só o registro; o arquivo abre por URL assinada). */
export const useGuardianConsents = () => useQuery({ queryKey: keys.guardianConsents, queryFn: () => listGuardianConsents(db()) })
const photoUrls = (photos: Record<string, StudentPhotoLink>): Record<string, string> =>
  Object.fromEntries(Object.entries(photos).map(([id, p]) => [id, p.url]))
/**
 * Fotos dos alunos: id do aluno → URL assinada (vale 7 dias; renova a cada hora). A do cadastro do aluno, ou a colocada
 * à mão pelo professor enquanto ele não manda a dele.
 */
export const useStudentPhotos = () =>
  useQuery({ queryKey: keys.studentPhotos, queryFn: () => listStudentPhotos(db()), staleTime: 60 * 60_000, select: photoUrls })
/** Como `useStudentPhotos`, com a origem de cada foto (cadastro ou à mão). */
export const useStudentPhotoLinks = () =>
  useQuery({ queryKey: keys.studentPhotos, queryFn: () => listStudentPhotos(db()), staleTime: 60 * 60_000 })
export const useRanks = () => useQuery({ queryKey: keys.ranks, queryFn: () => listRanks(db()), staleTime: 5 * 60_000 })
export const useGraduationSchedule = () =>
  useQuery({ queryKey: keys.graduationSchedule, queryFn: () => getGraduationSchedule(db()), staleTime: 5 * 60_000 })
/** Pedidos pendentes de acesso de alunos (cadastro sem link). */
export const useStudentTransfers = () =>
  useQuery({ queryKey: keys.studentTransfers, queryFn: () => listMyTransfers(db()), networkMode: 'online', refetchInterval: 120_000 })
export const useTransferTargets = (enabled: boolean) =>
  useQuery({ queryKey: keys.transferTargets, queryFn: () => listTransferTargets(db()), networkMode: 'online', enabled, staleTime: 5 * 60_000 })
export const useStudentRequests = () =>
  useQuery({ queryKey: keys.studentRequests, queryFn: () => listStudentRequests(db()), networkMode: 'online', refetchInterval: 120_000 })
export const useProgress = () => useQuery({ queryKey: keys.progress, queryFn: () => listProgress(db()) })
export const useGraduations = (studentId: string) =>
  useQuery({ queryKey: keys.graduations(studentId), queryFn: () => listGraduations(db(), studentId), enabled: !!studentId })

/** Gera as aulas da grade antes de listar; offline, a geração falha em silêncio e vale o cache. */
async function withEnsure<T>(fn: () => Promise<T>): Promise<T> {
  await ensureClasses(db()).catch(() => {})
  return fn()
}

export const useClassesByDate = (date: string) =>
  useQuery({ queryKey: keys.classesByDate(date), queryFn: () => withEnsure(() => listClassesByDate(db(), date)) })

export const usePendingClasses = () => {
  const today = useToday()
  return useQuery({ queryKey: [...keys.classesPending, today], queryFn: () => withEnsure(() => listPendingClasses(db(), today)) })
}

export const useClassesRange = (gymId: string | null, from: string, to: string) =>
  useQuery({ queryKey: keys.classesRange(gymId, from, to), queryFn: () => listClassesRange(db(), gymId, from, to) })

export const useClassCounts = (classes: readonly ClassRow[] | undefined) => {
  const ids = (classes ?? []).map((c) => c.id)
  return useQuery({ queryKey: keys.classCounts(ids), queryFn: () => countPresentByClass(db(), ids), enabled: ids.length > 0 })
}

/** Ids das aulas que já têm plano com texto. */
export const usePlannedClasses = (classIds: readonly string[]) =>
  useQuery({ queryKey: keys.plannedClasses(classIds), queryFn: () => listPlannedClassIds(db(), classIds), enabled: classIds.length > 0 })

/** Revisão do mestre (aprovado / ajustes pedidos) das aulas com plano compartilhado. */
export const usePlanReviews = (classIds: readonly string[]) =>
  useQuery({ queryKey: keys.planReviews(classIds), queryFn: () => listPlanReviews(db(), classIds), enabled: classIds.length > 0 })

/** Aula por id; aproveita o que já está em cache nas listas para abrir instantaneamente (e offline). */
export const useClass = (id: string) => {
  const queryClient = useQueryClient()
  return useQuery({
    queryKey: keys.class(id),
    queryFn: () => getClass(db(), id),
    enabled: !!id,
    initialData: () =>
      queryClient
        .getQueriesData<ClassRow[]>({ queryKey: ['classes'] })
        .flatMap(([, rows]) => (Array.isArray(rows) ? rows : []))
        .find((c) => c.id === id),
    initialDataUpdatedAt: 0,
  })
}

/** Professores da equipe (escolha do substituto e nomes). */
export const useInstructors = () =>
  useQuery({ queryKey: keys.instructors, queryFn: () => listInstructors(db()), staleTime: 10 * 60_000 })
/** Academias das aulas em que sou substituto: id → nome. */
export const useSubstituteGyms = () => useQuery({ queryKey: keys.substituteGyms, queryFn: () => listSubstituteGyms(db()) })
/** Nome da academia, inclusive a de uma aula que o professor substitui. */
export function useGymName() {
  const gyms = useGyms()
  const subGyms = useSubstituteGyms()
  return useCallback(
    (id: string) => gyms.data?.find((g) => g.id === id)?.name ?? subGyms.data?.[id] ?? 'Academia',
    [gyms.data, subGyms.data],
  )
}

export const useClassAttendance = (classId: string) =>
  useQuery({ queryKey: keys.classAttendance(classId), queryFn: () => listClassAttendance(db(), classId), enabled: !!classId })
export const useStudentAttendance = (studentId: string) =>
  useQuery({ queryKey: keys.studentAttendance(studentId), queryFn: () => listStudentAttendance(db(), studentId), enabled: !!studentId })
export const useWalkInLocations = () =>
  useQuery({ queryKey: keys.walkInLocations, queryFn: () => listWalkInLocations(db()) })
/** Modelo do plano do professor (null = padrão da equipe). Fica em cache para abrir planos offline. */
export const usePlanTemplate = () => useQuery({ queryKey: keys.planTemplate, queryFn: () => getPlanTemplate(db()), staleTime: 5 * 60_000 })
export const useLessonPlan = (classId: string) =>
  useQuery({ queryKey: keys.lessonPlan(classId), queryFn: () => getLessonPlan(db(), classId), enabled: !!classId })
export const useClassPhotos = (classId: string) =>
  useQuery({ queryKey: keys.classPhotos(classId), queryFn: () => listClassPhotos(db(), classId), enabled: !!classId })

/** Mutação online (cadastros): mostra erro em toast e invalida as chaves informadas. */
export function useSave<TArgs, TResult = unknown>(
  fn: (args: TArgs) => Promise<TResult>,
  invalidate: readonly (readonly unknown[])[],
  onDone?: (result: TResult) => void,
) {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: fn,
    onSuccess: async (result) => {
      await Promise.all(invalidate.map((queryKey) => queryClient.invalidateQueries({ queryKey })))
      onDone?.(result)
    },
    onError: toastError,
  })
}

/** Referências faciais da academia (só alunos com consentimento). Ficam no cache offline para reconhecer sem internet. */
// Referências de ativos e inativos (vão juntas para o cache offline): a flag "Aluno inativo?" só muda a lista de
// alunos passada para a revisão, que é quem decide quem pode ser sugerido.
export const useFaceReferences = (gymId: string, enabled = true) =>
  useQuery({ queryKey: keys.faceReferences(gymId), queryFn: () => listFaceReferences(db(), gymId, { includeInactive: true }), enabled: enabled && !!gymId, staleTime: 10 * 60_000 })

/** Referências de várias academias juntas (presença avulsa: o aluno pode ser de qualquer academia do professor). */
export const useFaceReferencesOfGyms = (gymIds: readonly string[], enabled = true) =>
  useQueries({
    queries: gymIds.map((gymId) => ({
      queryKey: keys.faceReferences(gymId),
      queryFn: () => listFaceReferences(db(), gymId, { includeInactive: true }),
      enabled: enabled && !!gymId,
      staleTime: 10 * 60_000,
    })),
    combine: (results) => ({
      data: results.flatMap((r) => r.data ?? []),
      isPending: results.some((r) => r.isPending && r.fetchStatus !== 'idle'),
    }),
  })

/** Rostos já decididos nas fotos da aula. */
export const usePhotoFaces = (classId: string, photoIds: readonly string[]) =>
  useQuery({
    queryKey: [...keys.photoFaces(classId), [...photoIds].sort().join(',')],
    queryFn: () => listPhotoFaces(db(), photoIds),
    enabled: photoIds.length > 0,
  })
