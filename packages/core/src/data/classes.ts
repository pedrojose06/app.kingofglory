import type { Json } from '../database.types'
import { planHasContent } from '../domain/upcoming'
import type { ClassRow, ClassSchedule, ClassStatus, Db, LessonPlan } from '../types'
import { chunk, fetchAll, unwrap } from './util'

/** Gera as aulas da grade até hoje (idempotente). Falha de rede é tolerada por quem chama. */
export async function ensureClasses(db: Db): Promise<number> {
  return unwrap(await db.rpc('ensure_classes'))
}

/** Aulas do dia, inclusive as canceladas (aparecem marcadas, para poder reabrir). */
export async function listClassesByDate(db: Db, date: string): Promise<ClassRow[]> {
  return unwrap(await db.from('classes').select('*').eq('date', date).order('start_time'))
}

/** Aulas passadas com chamada em aberto, da mais antiga para a mais nova. */
export async function listPendingClasses(db: Db, today: string): Promise<ClassRow[]> {
  return unwrap(
    await db.from('classes').select('*').eq('status', 'scheduled').lt('date', today).order('date').order('start_time'),
  )
}

export async function listClassesRange(db: Db, gymId: string | null, from: string, to: string): Promise<ClassRow[]> {
  return fetchAll((a, b) => {
    let q = db.from('classes').select('*').gte('date', from).lte('date', to)
    if (gymId) q = q.eq('gym_id', gymId)
    return q.order('date', { ascending: false }).order('start_time', { ascending: false }).range(a, b)
  })
}

/**
 * Gera (se ainda não existe) a aula da grade numa data, inclusive futura, para escrever o plano antes.
 * No dia, ensure_classes encontra a aula já criada e não duplica.
 */
export async function ensureScheduledClass(db: Db, schedule: ClassSchedule, date: string): Promise<ClassRow> {
  unwrap(
    await db.from('classes').upsert(
      {
        gym_id: schedule.gym_id,
        instructor_id: schedule.instructor_id,
        schedule_id: schedule.id,
        date,
        start_time: schedule.start_time,
        title: schedule.title,
      },
      { onConflict: 'schedule_id,date', ignoreDuplicates: true },
    ),
  )
  return unwrap(await db.from('classes').select('*').eq('schedule_id', schedule.id).eq('date', date).single())
}

/** Das aulas informadas, as que já têm plano com texto. */
export async function listPlannedClassIds(db: Db, classIds: readonly string[]): Promise<string[]> {
  const planned: string[] = []
  for (const ids of chunk(classIds, 100)) {
    const rows = unwrap(await db.from('lesson_plans').select('class_id, content').in('class_id', ids))
    for (const r of rows) if (planHasContent(r.content)) planned.push(r.class_id)
  }
  return planned
}

export async function getClass(db: Db, id: string): Promise<ClassRow | null> {
  return unwrap(await db.from('classes').select('*').eq('id', id).maybeSingle())
}

export async function createClass(
  db: Db,
  input: { gym_id: string; date: string; start_time?: string | null; title?: string; status?: ClassStatus },
): Promise<ClassRow> {
  return unwrap(await db.from('classes').insert(input).select().single())
}

export async function setClassStatus(db: Db, id: string, status: ClassStatus): Promise<void> {
  unwrap(await db.from('classes').update({ status }).eq('id', id))
}

/** Passa a aula para outro professor (null devolve a aula ao professor da academia). */
export async function setClassSubstitute(db: Db, classId: string, substituteId: string | null): Promise<void> {
  unwrap(await db.from('classes').update({ substitute_id: substituteId }).eq('id', classId))
}

/** Professores da equipe (todas as academias), para escolher o substituto e mostrar nomes. */
export async function listInstructors(db: Db): Promise<{ id: string; name: string }[]> {
  return unwrap(await db.rpc('list_instructors'))
}

/** Academias das aulas em que o usuário é substituto (não é professor delas): id → nome. */
export async function listSubstituteGyms(db: Db): Promise<Record<string, string>> {
  const rows = unwrap(await db.rpc('substitute_gyms'))
  return Object.fromEntries(rows.map((g) => [g.id, g.name]))
}

/** Aula que o usuário vai dar como substituto (sistema da academia), com academia e professor da aula. */
export interface SubstituteClass {
  id: string
  gym_id: string
  gym_name: string
  date: string
  start_time: string | null
  title: string
  status: ClassStatus
  instructor_name: string
}

/** Aulas recebidas como substituto a partir de `from`, da mais antiga para a mais nova. */
export async function listMySubstituteClasses(db: Db, from: string): Promise<SubstituteClass[]> {
  return unwrap(await db.rpc('my_substitute_classes', { p_from: from }))
}

export async function concludeClass(db: Db, classId: string): Promise<void> {
  unwrap(await db.rpc('conclude_class', { p_class_id: classId }))
}

/** Presentes (presença + atraso) por aula, para listas. */
export async function countPresentByClass(db: Db, classIds: readonly string[]): Promise<Record<string, number>> {
  const counts: Record<string, number> = {}
  for (const ids of chunk(classIds, 100)) {
    const rows = await fetchAll((a, b) =>
      db.from('attendance').select('class_id').in('class_id', ids).in('status', ['present', 'late']).order('id').range(a, b),
    )
    for (const r of rows) if (r.class_id) counts[r.class_id] = (counts[r.class_id] ?? 0) + 1
  }
  return counts
}

export async function getLessonPlan(db: Db, classId: string): Promise<LessonPlan | null> {
  return unwrap(await db.from('lesson_plans').select('*').eq('class_id', classId).maybeSingle())
}

export async function saveLessonPlan(db: Db, classId: string, content: Json, updatedAt: string): Promise<void> {
  unwrap(
    await db.from('lesson_plans').upsert({ class_id: classId, content: content ?? {}, updated_at: updatedAt }, { onConflict: 'class_id' }),
  )
}
