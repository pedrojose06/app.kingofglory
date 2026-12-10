import { formatDateBR, formatMonth, monthsBetween } from '../dates'
import { addMonths } from './billing'
import type { Attendance, Graduation, Rank, Student, StudentProgress } from '../types'

export type RankTrack = 'adulto' | 'infantil'
export const RANK_TRACKS: readonly RankTrack[] = ['adulto', 'infantil']
export const TRACK_LABEL: Record<RankTrack, string> = { adulto: 'Adulto', infantil: 'Infantil' }

/** Trilha de um grau ou aluno (dados em cache antigos não têm o campo: adulto). */
export const trackOf = (x: { track?: string | null } | null | undefined): RankTrack =>
  x?.track === 'infantil' ? 'infantil' : 'adulto'

/** Graus de uma trilha, em ordem. */
export const ranksOfTrack = (ranks: readonly Rank[], track: RankTrack): Rank[] =>
  ranks.filter((r) => trackOf(r) === track).sort((a, b) => a.grade - b.grade)

export interface GraduationStatus {
  /** Grau atual; null = aluno ainda sem graduação. */
  current: Rank | null
  /** Próximo grau sugerido (sem graduação: o primeiro grau). Pode-se pular graus ao registrar. */
  next: Rank | null
  /** Treinos que contam desde a última graduação (ou desde o início). */
  count: number
  /** Treinos exigidos = ceil(required_classes × % mínima). null se o grau não exige. */
  needed: number | null
  /** Quantidade de treinos da tabela do grau. */
  requiredClasses: number | null
  /** % mínima da quantidade (ex.: 80 nos graus com *). null = 100%. */
  minPercent: number | null
  /** Aulas do período (presenças + faltas) — informativo. */
  classes: number
  /** Frequência sobre as aulas do período — informativo. */
  rate: number | null
  monthsElapsed: number
  monthsNeeded: number | null
  missingClasses: number
  missingMonths: number
  /** O próximo grau tem algum requisito configurado? */
  configured: boolean
  eligible: boolean
  /** Primeira graduação, apto ao primeiro grau e com tempo para pular direto ao segundo (decisão do professor). */
  skipTo: Rank | null
  /** skipTo com os requisitos do segundo grau cumpridos (treinos e meses): pode graduar direto nele. */
  skipReady: boolean
  /** Data da próxima graduação usada no cálculo (meses e idade contam até ela); null = calculado para hoje. */
  on: string | null
  /**
   * Graduação marcada em que o aluno não chega ao tempo mínimo do próximo grau (ex.: 11 de 18 meses). Aí os meses
   * contam até hoje (`on` = null) e a previsão é `earliestMonth`. Não vale para a primeira graduação.
   */
  missedOn: string | null
  /** Mês ('AAAA-MM') em que o aluno completa o tempo mínimo desde a última graduação; null sem requisito de meses ou já cumprido. */
  earliestMonth: string | null
  /** Graduação infantil: requisito é a idade que o aluno completa no ano. */
  byAge: boolean
  /** Idade que o aluno completa no ano de hoje; null sem data de nascimento. */
  ageThisYear: number | null
  /** Idade exigida pelo próximo grau (infantil); 0 = qualquer idade. */
  ageNeeded: number | null
  /** Ano em que o aluno completa ageNeeded. */
  ageYear: number | null
  /** Infantil sem data de nascimento cadastrada. */
  missingBirth: boolean
  /** Infantil já graduado neste ano: só no próximo. */
  gradedThisYear: boolean
}

/** Meses desde o início a partir dos quais a primeira graduação pode pular o primeiro grau. */
export const SKIP_FIRST_RANK_MONTHS = 5

export function graduationStatus(
  progress: Pick<StudentProgress, 'current_rank_id' | 'last_graduated_at' | 'attendance_since'> & Partial<Pick<StudentProgress, 'classes_since'>> | undefined,
  ranks: readonly Rank[],
  studentSince: string,
  today: string,
  opts: {
    /** Trilha que o aluno segue; o próximo grau sai dela. */
    track?: RankTrack
    /** Data de nascimento (requisito da graduação infantil). */
    birthDate?: string | null
    /**
     * Data marcada da próxima graduação. Se for futura, meses e idade são contados até ela
     * (ex.: 5 meses hoje, 6 no dia da graduação). Treinos são os registrados até hoje.
     */
    graduationOn?: string | null
  } = {},
): GraduationStatus {
  const track = opts.track ?? 'adulto'
  const sorted = ranksOfTrack(ranks, track)
  const scheduled = opts.graduationOn && opts.graduationOn > today ? opts.graduationOn : null
  if (track === 'infantil') {
    return { ...kidsStatus(progress, ranks, sorted, studentSince, scheduled ?? today, opts.birthDate ?? null), on: scheduled }
  }
  const current = ranks.find((r) => r.id === progress?.current_rank_id) ?? null
  // Grau atual de outra trilha (ex.: criança que passou para o adulto): próximo é o primeiro da trilha.
  const next = current && trackOf(current) === track
    ? (sorted.find((r) => r.grade > current.grade) ?? null)
    : (sorted[0] ?? null)

  // Tempo mínimo contado por mês (graduou em 12/2025 com 18 meses → 06/2027, seja qual for o dia).
  const lastGraduated = current ? (progress?.last_graduated_at ?? null) : null
  const minMonths = next?.min_months ?? null
  const fullMonth = lastGraduated && minMonths != null ? addMonths(`${lastGraduated.slice(0, 7)}-01`, minMonths).slice(0, 7) : null
  // Primeira graduação não entra: ela tem a regra própria (pode pular o primeiro grau).
  const missedOn = scheduled && fullMonth && scheduled.slice(0, 7) < fullMonth ? scheduled : null
  const on = missedOn ? null : scheduled
  const ref = on ?? today
  const count = progress?.attendance_since ?? 0
  // Caches antigos não têm classes_since; nunca menor que as presenças.
  const classes = Math.max(progress?.classes_since ?? count, count)

  const requiredClasses = next?.required_classes ?? null
  const minPercent = next?.min_percent ?? null
  const needed = requiredClasses == null ? null : Math.ceil((requiredClasses * (minPercent ?? 100)) / 100)

  const monthsNeeded = next?.min_months ?? null
  const monthsElapsed = monthsBetween(progress?.last_graduated_at ?? studentSince, ref)

  const missingClasses = needed == null ? 0 : Math.max(0, needed - count)
  const missingMonths = monthsNeeded == null ? 0 : Math.max(0, monthsNeeded - monthsElapsed)
  const earliestMonth = fullMonth && (missedOn || missingMonths > 0) ? fullMonth : null
  const configured = next != null && (needed != null || monthsNeeded != null)
  const eligible = configured && missingClasses === 0 && missingMonths === 0
  const skipTo = !current && eligible && monthsElapsed >= SKIP_FIRST_RANK_MONTHS ? (sorted[1] ?? null) : null
  const skipNeeded = skipTo?.required_classes == null ? null : Math.ceil((skipTo.required_classes * (skipTo.min_percent ?? 100)) / 100)
  const skipReady = !!skipTo && (skipNeeded == null || count >= skipNeeded) && (skipTo.min_months == null || monthsElapsed >= skipTo.min_months)

  return {
    current,
    next,
    count,
    needed,
    requiredClasses,
    minPercent,
    classes,
    rate: classes > 0 ? Math.round((count / classes) * 100) : null,
    monthsElapsed,
    monthsNeeded,
    missingClasses,
    missingMonths,
    configured,
    eligible,
    skipTo,
    skipReady,
    on,
    missedOn,
    earliestMonth,
    byAge: false,
    ageThisYear: null,
    ageNeeded: null,
    ageYear: null,
    missingBirth: false,
    gradedThisYear: false,
  }
}

const yearOf = (iso: string) => Number(iso.slice(0, 4))

/** Requisito de idade da graduação infantil, ex.: "a partir de 8 anos" ou "qualquer idade". */
export const ageRequirementLabel = (age: number): string => (age === 0 ? 'qualquer idade' : `a partir de ${age} anos`)

/**
 * Graduação infantil: pode fazer o grau cuja idade mínima o aluno completa no ano.
 * O primeiro grau (Branco) não pode ser pulado; depois dele vai direto ao maior grau que a idade permite.
 * Uma graduação infantil por ano.
 */
function kidsStatus(
  progress: Parameters<typeof graduationStatus>[0],
  ranks: readonly Rank[],
  sorted: Rank[],
  studentSince: string,
  today: string,
  birthDate: string | null,
): GraduationStatus {
  const thisYear = yearOf(today)
  const ageThisYear = birthDate ? thisYear - yearOf(birthDate) : null
  const found = ranks.find((r) => r.id === progress?.current_rank_id) ?? null
  // Grau de outra trilha não conta: recomeça pelo primeiro grau infantil.
  const current = found && trackOf(found) === 'infantil' ? found : null
  const ahead = current ? sorted.filter((r) => r.grade > current.grade) : sorted.slice(0, 1)
  // min_age 0 = qualquer idade (não precisa da data de nascimento).
  const ageOk = (r: Rank) => r.min_age != null && (r.min_age === 0 || (ageThisYear != null && r.min_age <= ageThisYear))
  const reachable = ahead.filter(ageOk)
  const next = reachable.at(-1) ?? ahead[0] ?? null

  const gradedThisYear = !!progress?.last_graduated_at && !!current && yearOf(progress.last_graduated_at) === thisYear
  const ageNeeded = next?.min_age ?? null
  const anyAge = ageNeeded === 0
  const missingBirth = next != null && ageNeeded != null && !anyAge && !birthDate
  const configured = next != null && ageNeeded != null
  const eligible = next != null && configured && ageOk(next) && !gradedThisYear
  const count = progress?.attendance_since ?? 0
  const classes = Math.max(progress?.classes_since ?? count, count)

  return {
    current: found,
    next,
    count,
    needed: null,
    requiredClasses: null,
    minPercent: null,
    classes,
    rate: classes > 0 ? Math.round((count / classes) * 100) : null,
    monthsElapsed: monthsBetween(progress?.last_graduated_at ?? studentSince, today),
    monthsNeeded: null,
    missingClasses: 0,
    missingMonths: 0,
    configured,
    eligible,
    skipTo: null,
    skipReady: false,
    on: null,
    missedOn: null,
    earliestMonth: null,
    byAge: true,
    ageThisYear,
    ageNeeded,
    ageYear: birthDate && ageNeeded != null && !anyAge ? yearOf(birthDate) + ageNeeded : null,
    missingBirth,
    gradedThisYear,
  }
}

/** Texto curto do que falta, ex.: "faltam 12 treinos e 2 meses". Vazio se nada falta. */
export function missingLabel(s: GraduationStatus): string {
  if (s.byAge) {
    if (s.missingBirth) return 'falta a data de nascimento'
    if (s.ageNeeded != null && s.ageThisYear != null && s.ageThisYear < s.ageNeeded) return `completa ${s.ageNeeded} anos em ${s.ageYear}`
    if (s.gradedThisYear) return 'já graduou este ano; só no próximo'
    return ''
  }
  const parts: string[] = []
  if (s.missingClasses > 0) parts.push(`${s.missingClasses} ${s.missingClasses === 1 ? 'treino' : 'treinos'}`)
  if (s.missingMonths > 0) parts.push(`${s.missingMonths} ${s.missingMonths === 1 ? 'mês' : 'meses'}`)
  if (!parts.length) return ''
  const single = parts.length === 1 && (s.missingClasses === 1 || (s.missingClasses === 0 && s.missingMonths === 1))
  return `${single ? 'falta' : 'faltam'} ${parts.join(' e ')}`
}

/** Aviso quando não dá tempo para a graduação marcada, ex.: "Não dá tempo para a graduação de 06/12/2026 (...)". */
export function missedGraduationLabel(s: GraduationStatus): string | null {
  if (!s.missedOn || s.monthsNeeded == null) return null
  const when = s.earliestMonth ? formatMonth(s.earliestMonth) : null
  return `Não dá tempo para a graduação de ${formatDateBR(s.missedOn)}: o próximo grau pede ${s.monthsNeeded} meses desde a última graduação.` +
    (when ? ` Previsão: ${when} (data a definir).` : '')
}

export interface GraduationRecap {
  /** Início da contagem: graduação anterior ou começo do aluno. */
  from: string
  /** Primeira graduação: conta desde o começo do aluno. */
  first: boolean
  /** Meses completos entre o início e a graduação. */
  months: number
  /** Presenças (com vales) contadas como o student_progress conta; null = o saldo inicial não deixa separar. */
  attendance: number | null
}

/**
 * Quanto tempo de treino e quantas presenças o aluno tinha em cada graduação, contando desde a
 * graduação anterior (ou desde o começo, na primeira). Presença no dia da graduação conta para ela,
 * como em student_progress. Chave: id da graduação.
 */
export function graduationRecaps(
  graduations: readonly Pick<Graduation, 'id' | 'graduated_at' | 'created_at'>[],
  attendance: readonly Pick<Attendance, 'date' | 'status' | 'credits' | 'carried_over_at'>[],
  student: Pick<Student, 'started_on' | 'created_at'> & Partial<Pick<Student, 'opening_present' | 'opening_from' | 'opening_until' | 'opening_after_grad'>>,
): Map<string, GraduationRecap> {
  const present = attendance.filter((a) => !a.carried_over_at && (a.status === 'present' || a.status === 'late'))
  const openingPresent = student.opening_present ?? 0
  const openingFrom = student.opening_from ?? student.opening_until ?? null
  const openingUntil = student.opening_until ?? student.opening_from ?? null
  const firstDay = [student.started_on ?? student.created_at.slice(0, 10), openingFrom, ...present.map((a) => a.date)]
    .filter((d): d is string => !!d)
    .reduce((a, b) => (b < a ? b : a))

  const sorted = [...graduations].sort((a, b) => a.graduated_at.localeCompare(b.graduated_at) || a.created_at.localeCompare(b.created_at))
  const out = new Map<string, GraduationRecap>()
  sorted.forEach((g, i) => {
    const prev = i > 0 ? sorted[i - 1]!.graduated_at : null
    const from = prev ?? firstDay
    let count: number | null = present
      .filter((a) => (prev == null || a.date > prev) && a.date <= g.graduated_at)
      .reduce((sum, a) => sum + (a.credits ?? 1), 0)
    if (openingPresent > 0 && openingUntil) {
      if (g.graduated_at < openingUntil) {
        // Graduou durante o período do saldo: as presenças dele não têm data.
        if (openingFrom == null || g.graduated_at >= openingFrom) count = null
      } else if (prev == null || prev < openingUntil) {
        if (prev == null || (openingFrom != null && prev < openingFrom)) count += openingPresent
        else if (student.opening_after_grad != null) count += Math.min(student.opening_after_grad, openingPresent)
        else count = null
      }
    }
    out.set(g.id, { from, first: prev == null, months: monthsBetween(from, g.graduated_at), attendance: count })
  })
  return out
}

/** "1 ano e 3 meses", "8 meses", "menos de 1 mês". */
export function formatMonthsSpan(months: number): string {
  if (months < 1) return 'menos de 1 mês'
  const y = Math.floor(months / 12)
  const m = months % 12
  const years = y === 0 ? '' : y === 1 ? '1 ano' : `${y} anos`
  const rest = m === 0 ? '' : m === 1 ? '1 mês' : `${m} meses`
  return [years, rest].filter(Boolean).join(' e ')
}

/** Nota da graduação: 8.5 → "8,5", 9 → "9". */
export const formatScore = (score: number): string => String(Math.round(score * 10) / 10).replace('.', ',')
