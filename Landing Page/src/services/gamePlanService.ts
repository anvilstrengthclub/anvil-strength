import { supabase } from '../lib/supabase';
import type {
    AttemptFeel, AttemptStatus, ChecklistItem, PeakingWeek, Sex, Strategy, TimelineItem,
} from '../lib/meet/meetMath';
import { DEFAULT_CHECKLIST } from '../lib/meet/meetMath';

/**
 * MEET PLAN (antes "game plan")
 * =====================================================================
 * Todo el plan vive en la columna JSONB `plan` de `game_plans`, así que
 * ampliar el modelo no necesita migración. Los planes guardados con la
 * versión 1 (solo intentos, aproximaciones y nota) se leen con
 * `normalizePlan`, que rellena lo que falta.
 */

export interface GamePlanAttempt {
    kg: string;       // texto para permitir rangos ("232.5-235")
    rpe: string;
    velocity: string; // m/s objetivo (opcional)
    note: string;
    /** Solo 2º y 3º: peso si el anterior fue excelente (up) / malo (down). `kg` es el medio. */
    up?: string;
    down?: string;
    /** Directo: lo que se pidió de verdad y cómo salió. */
    actual?: string;
    status?: AttemptStatus;
    feel?: AttemptFeel;
    /** Directo: el peso pedido se escribió a mano y no se sobrescribe con la propuesta. */
    manual?: boolean;
}

export interface GamePlanWarmup {
    kg: string;
    reps: string;
    /** Cuándo: "-6'" o "8 intentos antes". */
    when?: string;
}

export interface GamePlanLift {
    attempts: GamePlanAttempt[]; // siempre 3
    warmups: GamePlanWarmup[];
    liftNote: string;
    /** Referencia sobre la que se calculan los intentos (e1RM o máximo). */
    reference?: string;
    /** Alturas de rack / soportes / tacos que se entregan en el pesaje. */
    rack?: string;
    safety?: string;
    /** Comandos y claves técnicas para el día. */
    cues?: string;
}

export interface MeetInfo {
    federation: string;
    sex: Sex;
    weightClass: string;
    ageClass: string;
    bodyweightTarget: string;
    /** Peso real del pesaje, para GL/DOTS y el resultado. */
    bodyweightActual: string;
    weighInTime: string;
    startTime: string;
    session: string;
    flight: string;
    lot: string;
    handler: string;
    strategy: Strategy;
    /** Escalón de redondeo: 2.5 normal, 0.5 para récords. */
    step: number;
    barKg: number;
    collarsKg: number;
    goalTotal: string;
}

export interface MeetPlanExtras {
    version: 2;
    meta: MeetInfo;
    timeline: TimelineItem[];
    checklist: ChecklistItem[];
    peaking: PeakingWeek[];
    nutrition: string;
    mental: string;
}

export interface GamePlanData extends Partial<MeetPlanExtras> {
    squat: GamePlanLift;
    bench: GamePlanLift;
    deadlift: GamePlanLift;
}

/** El plan con todos los campos garantizados (lo que usa el editor). */
export type MeetPlanData = GamePlanData & MeetPlanExtras;

export interface GamePlan {
    id: string;
    coach_id: string;
    athlete_id: string;
    competition_id: string | null;
    competition_name: string | null;
    competition_date: string | null;
    plan: GamePlanData;
    notes: string | null;
    updated_at: string;
    created_at: string;
}

const emptyAttempt = (): GamePlanAttempt => ({ kg: '', rpe: '', velocity: '', note: '', up: '', down: '', actual: '', status: 'pending' });

export const emptyLift = (): GamePlanLift => ({
    attempts: [emptyAttempt(), emptyAttempt(), emptyAttempt()],
    warmups: [],
    liftNote: '',
    reference: '',
    rack: '',
    safety: '',
    cues: '',
});

export const emptyMeta = (sex: Sex = 'male'): MeetInfo => ({
    federation: 'AEP / IPF',
    sex,
    weightClass: '',
    ageClass: '',
    bodyweightTarget: '',
    bodyweightActual: '',
    weighInTime: '',
    startTime: '',
    session: '',
    flight: '',
    lot: '',
    handler: '',
    strategy: 'estandar',
    step: 2.5,
    barKg: 20,
    collarsKg: 5,
    goalTotal: '',
});

export const emptyPlan = (sex: Sex = 'male'): MeetPlanData => ({
    version: 2,
    squat: emptyLift(),
    bench: emptyLift(),
    deadlift: emptyLift(),
    meta: emptyMeta(sex),
    timeline: [],
    checklist: DEFAULT_CHECKLIST.map(label => ({ label, done: false })),
    peaking: [],
    nutrition: '',
    mental: '',
});

function normalizeLift(raw: Partial<GamePlanLift> | undefined): GamePlanLift {
    const base = emptyLift();
    const attempts = [0, 1, 2].map(i => ({ ...emptyAttempt(), ...(raw?.attempts?.[i] ?? {}) }));
    return { ...base, ...(raw ?? {}), attempts, warmups: Array.isArray(raw?.warmups) ? raw.warmups : [] };
}

/** Lee cualquier versión del plan y devuelve la estructura completa. */
export function normalizePlan(raw: Partial<GamePlanData> | null | undefined, sex: Sex = 'male'): MeetPlanData {
    const base = emptyPlan(sex);
    if (!raw) return base;
    return {
        ...base,
        squat: normalizeLift(raw.squat),
        bench: normalizeLift(raw.bench),
        deadlift: normalizeLift(raw.deadlift),
        meta: { ...base.meta, ...(raw.meta ?? {}) },
        timeline: Array.isArray(raw.timeline) ? raw.timeline : base.timeline,
        checklist: Array.isArray(raw.checklist) && raw.checklist.length > 0 ? raw.checklist : base.checklist,
        peaking: Array.isArray(raw.peaking) ? raw.peaking : base.peaking,
        nutrition: raw.nutrition ?? '',
        mental: raw.mental ?? '',
        version: 2,
    };
}

export const gamePlanService = {
    async getByCompetition(athleteId: string, competitionId: string): Promise<GamePlan | null> {
        const { data, error } = await supabase
            .from('game_plans')
            .select('*')
            .eq('athlete_id', athleteId)
            .eq('competition_id', competitionId)
            .order('updated_at', { ascending: false })
            .limit(1)
            .maybeSingle();

        if (error) throw error;
        return data as GamePlan | null;
    },

    async getByAthlete(athleteId: string): Promise<GamePlan[]> {
        const { data, error } = await supabase
            .from('game_plans')
            .select('*')
            .eq('athlete_id', athleteId)
            .order('created_at', { ascending: false });

        if (error) throw error;
        return (data as GamePlan[]) || [];
    },

    async save(plan: Omit<GamePlan, 'id' | 'created_at' | 'updated_at'> & { id?: string }): Promise<GamePlan> {
        const { id, ...rest } = plan;
        const payload = { ...rest, ...(id ? { id } : {}), updated_at: new Date().toISOString() };
        const { data, error } = await supabase
            .from('game_plans')
            .upsert(payload)
            .select()
            .single();

        if (error) throw error;
        return data as GamePlan;
    },

    async remove(id: string): Promise<void> {
        const { error } = await supabase.from('game_plans').delete().eq('id', id);
        if (error) throw error;
    }
};
