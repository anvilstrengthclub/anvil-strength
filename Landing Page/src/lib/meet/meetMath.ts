/**
 * MATEMÁTICA DEL MEET PLAN
 * =====================================================================
 * Funciones puras: sin React ni Supabase, para poder probarlas con
 * `node --test` (ver meetMath.test.ts).
 *
 * Todo lo que el editor propone sale de aquí —intentos por estrategia,
 * escalera de calentamiento, discos por lado, puntos GL y DOTS, cronograma
 * del día y plantilla de las semanas de peaking—. El coach siempre puede
 * sobrescribirlo a mano: esto da el punto de partida, no la decisión.
 */

export type LiftKey = 'squat' | 'bench' | 'deadlift';
export type Sex = 'male' | 'female';
export type Strategy = 'conservadora' | 'estandar' | 'agresiva';

export const LIFT_KEYS: LiftKey[] = ['squat', 'bench', 'deadlift'];

export const LIFT_LABEL: Record<LiftKey, string> = {
    squat: 'Sentadilla',
    bench: 'Press banca',
    deadlift: 'Peso muerto',
};

export const LIFT_SHORT: Record<LiftKey, string> = { squat: 'SQ', bench: 'BP', deadlift: 'DL' };

/** Lee "232,5", "232.5" o "232.5-235" (se queda con el primero). */
export function parseKg(value: string | number | null | undefined): number | null {
    if (value === null || value === undefined) return null;
    if (typeof value === 'number') return Number.isFinite(value) && value > 0 ? value : null;
    const m = value.replace(',', '.').match(/\d+(\.\d+)?/);
    if (!m) return null;
    const n = parseFloat(m[0]);
    return Number.isFinite(n) && n > 0 ? n : null;
}

/** Redondea al múltiplo de `step` más cercano (2.5 en IPF, 0.5 para récords). */
export function roundTo(kg: number, step = 2.5, mode: 'nearest' | 'down' | 'up' = 'nearest'): number {
    const f = mode === 'down' ? Math.floor : mode === 'up' ? Math.ceil : Math.round;
    // Se limpia el ruido de coma flotante antes de redondear: 0.1+0.2 no
    // debe caer al escalón de abajo con floor.
    const r = f(Math.round((kg / step) * 1e6) / 1e6) * step;
    return Math.round(r * 100) / 100;
}

/** "232.5" sin ceros de sobra; vacío si no hay número. */
export function fmtKg(kg: number | null | undefined): string {
    if (kg === null || kg === undefined || !Number.isFinite(kg)) return '';
    return String(Math.round(kg * 100) / 100);
}

// ---------------------------------------------------------------------
// INTENTOS
// ---------------------------------------------------------------------

/**
 * Porcentajes sobre la referencia (e1RM o máximo actual) para 1º/2º/3º.
 * El opener se elige para poder hacerlo en el peor día; el tercero es la
 * apuesta. Los saltos quedan en el 5-6 % y el 4-5 %, el rango habitual.
 */
export const STRATEGIES: Record<Strategy, { label: string; pct: [number, number, number]; desc: string }> = {
    conservadora: { label: 'Conservadora', pct: [0.88, 0.94, 0.99], desc: 'Asegurar total: 6/9 casi seguro, 3º sin arriesgar' },
    estandar: { label: 'Estándar', pct: [0.91, 0.96, 1.005], desc: 'Opener a RPE 7, 2º a RPE 8,5, 3º igualar o batir la marca' },
    agresiva: { label: 'Agresiva', pct: [0.93, 0.98, 1.025], desc: 'Ir a por PR o récord: el 3º por encima de la referencia' },
};

export interface GeneratedAttempts {
    kg: [number, number, number];
    rpe: [string, string, string];
    /**
     * Alternativas por rendimiento: excelente (up) / malo (down).
     * En el opener, según cómo salga el calentamiento; en 2º y 3º, según el anterior.
     */
    alt1: { up: number; down: number };
    alt2: { up: number; down: number };
    alt3: { up: number; down: number };
}

export function generateAttempts(reference: number, strategy: Strategy, step = 2.5): GeneratedAttempts | null {
    if (!(reference > 0)) return null;
    const [p1, p2, p3] = STRATEGIES[strategy].pct;
    const a1 = roundTo(reference * p1, step, 'down');
    let a2 = roundTo(reference * p2, step);
    let a3 = roundTo(reference * p3, step);
    if (a2 <= a1) a2 = a1 + step;
    if (a3 <= a2) a3 = a2 + step;
    const bump = (pct: number) => Math.max(step, roundTo(reference * pct, step));
    return {
        kg: [a1, a2, a3],
        rpe: ['7', '8.5', '9.5-10'],
        alt1: { up: a1 + bump(0.02), down: Math.max(step, a1 - bump(0.025)) },
        alt2: { up: a2 + bump(0.02), down: Math.max(a1 + step, a2 - bump(0.02)) },
        alt3: { up: a3 + bump(0.0125), down: Math.max(a2 + step, a3 - bump(0.025)) },
    };
}

/** Salto entre dos intentos en kg y en % del anterior. */
export function jump(from: number | null, to: number | null): { kg: number; pct: number } | null {
    if (!from || !to) return null;
    return { kg: Math.round((to - from) * 100) / 100, pct: ((to - from) / from) * 100 };
}

// ---------------------------------------------------------------------
// CALENTAMIENTO
// ---------------------------------------------------------------------

export interface WarmupStep {
    kg: number;
    reps: number;
    /** Cuándo hacerla, en minutos antes del opener ("-6'"). */
    when: string;
}

/**
 * Escalera de calentamiento desde el opener.
 *
 * Los porcentajes son del OPENER, no del máximo: el calentamiento existe
 * para llegar a ese peso, no al tercero. La última aproximación queda al
 * 90-94 % del opener y unos 6 minutos antes de salir, que con flights de
 * 10-14 atletas son 6-8 intentos antes de tu turno.
 */
const WARMUP_LADDER: Record<LiftKey, [number, number][]> = {
    squat: [[0.4, 5], [0.55, 3], [0.68, 2], [0.78, 1], [0.86, 1], [0.92, 1]],
    bench: [[0.45, 5], [0.6, 3], [0.72, 2], [0.81, 1], [0.88, 1], [0.94, 1]],
    deadlift: [[0.45, 3], [0.6, 2], [0.72, 1], [0.81, 1], [0.88, 1], [0.93, 1]],
};

export function generateWarmups(lift: LiftKey, opener: number, bar = 20, step = 2.5): WarmupStep[] {
    if (!(opener > bar)) return [];
    const out: { kg: number; reps: number }[] = [];
    if (lift !== 'deadlift') out.push({ kg: bar, reps: lift === 'bench' ? 10 : 8 });

    for (const [pct, reps] of WARMUP_LADDER[lift]) {
        const kg = roundTo(opener * pct, step);
        if (kg <= bar || kg >= opener) continue;
        const prev = out[out.length - 1];
        // Saltos menores del 5 % del opener no aportan: se funden.
        if (prev && kg - prev.kg < Math.max(step * 2, opener * 0.05)) continue;
        out.push({ kg, reps });
    }

    // Openers ligeros: con 4 aproximaciones basta. Se quitan las intermedias.
    const maxSteps = opener < 100 ? 5 : opener < 180 ? 6 : 7;
    while (out.length > maxSteps) out.splice(1, 1);

    // Tiempos: la última a -6', las anteriores cada 4-5 minutos.
    const n = out.length;
    return out.map((w, i) => {
        const fromEnd = n - 1 - i;
        const minutes = 6 + fromEnd * (fromEnd >= 3 ? 5 : 4);
        return { ...w, when: `-${minutes}'` };
    });
}

// ---------------------------------------------------------------------
// DISCOS
// ---------------------------------------------------------------------

export interface Plate { kg: number; color: string; ink: string; label: string }

/** Discos homologados IPF con sus colores. */
export const IPF_PLATES: Plate[] = [
    { kg: 25, color: '#dc2626', ink: '#fff', label: '25' },
    { kg: 20, color: '#2563eb', ink: '#fff', label: '20' },
    { kg: 15, color: '#eab308', ink: '#111', label: '15' },
    { kg: 10, color: '#16a34a', ink: '#fff', label: '10' },
    { kg: 5, color: '#f5f5f5', ink: '#111', label: '5' },
    { kg: 2.5, color: '#111111', ink: '#fff', label: '2.5' },
    { kg: 1.25, color: '#9ca3af', ink: '#111', label: '1.25' },
    { kg: 0.5, color: '#e5e7eb', ink: '#111', label: '0.5' },
    { kg: 0.25, color: '#ef4444', ink: '#fff', label: '0.25' },
];

export interface PlateLoad {
    perSide: Plate[];
    /** Lo que falta por cuadrar (0 si el peso es exacto). */
    remainder: number;
}

/** Discos por lado. Barra 20 kg y cierres de 2,5 kg cada uno, como en IPF. */
export function plateLoad(total: number, bar = 20, collarsPair = 5): PlateLoad | null {
    if (!(total > 0)) return null;
    let side = (total - bar - collarsPair) / 2;
    if (side < 0) return { perSide: [], remainder: side * 2 };
    const perSide: Plate[] = [];
    for (const p of IPF_PLATES) {
        while (side >= p.kg - 1e-6) {
            perSide.push(p);
            side = Math.round((side - p.kg) * 1000) / 1000;
        }
    }
    return { perSide, remainder: Math.round(side * 2 * 1000) / 1000 };
}

export function plateText(load: PlateLoad | null): string {
    if (!load) return '';
    if (load.perSide.length === 0) return 'Barra + cierres';
    const groups: string[] = [];
    let i = 0;
    while (i < load.perSide.length) {
        let j = i;
        while (j < load.perSide.length && load.perSide[j].kg === load.perSide[i].kg) j++;
        const n = j - i;
        groups.push(n > 1 ? `${n}×${load.perSide[i].label}` : load.perSide[i].label);
        i = j;
    }
    return groups.join(' + ');
}

// ---------------------------------------------------------------------
// PUNTUACIONES
// ---------------------------------------------------------------------

/** Puntos IPF GL (2020), powerlifting clásico (raw) de tres movimientos. */
export function glPoints(total: number, bodyweight: number, sex: Sex): number | null {
    if (!(total > 0) || !(bodyweight > 30)) return null;
    const [a, b, c] = sex === 'female'
        ? [610.32796, 1045.59282, 0.03048]
        : [1199.72839, 1025.18162, 0.00921];
    const denom = a - b * Math.exp(-c * bodyweight);
    if (denom <= 0) return null;
    return Math.round((total * 100 / denom) * 100) / 100;
}

/** DOTS. */
export function dotsPoints(total: number, bodyweight: number, sex: Sex): number | null {
    if (!(total > 0) || !(bodyweight > 30)) return null;
    const bw = Math.min(Math.max(bodyweight, 40), sex === 'female' ? 150 : 210);
    const [a, b, c, d, e] = sex === 'female'
        ? [-0.0000010706, 0.0005158568, -0.1126655495, 13.6175032, -57.96288]
        : [-0.000001093, 0.0007391293, -0.1918759221, 24.0900756, -307.75076];
    const denom = a * bw ** 4 + b * bw ** 3 + c * bw ** 2 + d * bw + e;
    if (denom <= 0) return null;
    return Math.round((total * 500 / denom) * 100) / 100;
}

/** Categorías de peso IPF/AEP. */
export const WEIGHT_CLASSES: Record<Sex, string[]> = {
    male: ['-53', '-59', '-66', '-74', '-83', '-93', '-105', '-120', '+120'],
    female: ['-43', '-47', '-52', '-57', '-63', '-69', '-76', '-84', '+84'],
};

/** Límite superior de la categoría ("-93" → 93; "+120" → null). */
export function classLimit(weightClass: string | null | undefined): number | null {
    if (!weightClass) return null;
    const m = weightClass.trim().match(/^-?\s*(\d+(?:[.,]\d+)?)/);
    if (!m || weightClass.trim().startsWith('+')) return null;
    return parseFloat(m[1].replace(',', '.'));
}

// ---------------------------------------------------------------------
// DIRECTO: el siguiente intento según cómo fue el anterior
// ---------------------------------------------------------------------

export type AttemptStatus = 'pending' | 'good' | 'nogood';
export type AttemptFeel = 'easy' | 'ok' | 'hard';

/**
 * Propuesta para el siguiente intento.
 *  - Nulo: repetir el mismo peso (lo habitual salvo fallo técnico claro).
 *  - Válido excelente (easy): el peso "si excelente".
 *  - Válido medio (ok): el plan.
 *  - Válido malo (hard): el peso "si malo".
 */
export function suggestNext(
    prevKg: number | null,
    status: AttemptStatus,
    feel: AttemptFeel | undefined,
    planned: { main: number | null; up: number | null; down: number | null },
    step = 2.5,
): number | null {
    if (status === 'pending' || prevKg === null) return planned.main;
    if (status === 'nogood') return prevKg;
    const pick = feel === 'easy' ? planned.up ?? planned.main
        : feel === 'hard' ? planned.down ?? planned.main
            : planned.main;
    if (pick === null) return roundTo(prevKg * (feel === 'easy' ? 1.05 : feel === 'hard' ? 1.025 : 1.04), step);
    // Nunca proponer bajar ni repetir tras un válido.
    return pick > prevKg ? pick : prevKg + step;
}

// ---------------------------------------------------------------------
// CRONOGRAMA, CHECKLIST Y PEAKING
// ---------------------------------------------------------------------

export interface TimelineItem { time: string; label: string }

function addMinutes(hhmm: string, minutes: number): string | null {
    const m = hhmm.match(/^(\d{1,2}):(\d{2})$/);
    if (!m) return null;
    let t = parseInt(m[1], 10) * 60 + parseInt(m[2], 10) + minutes;
    t = ((t % 1440) + 1440) % 1440;
    return `${String(Math.floor(t / 60)).padStart(2, '0')}:${String(t % 60).padStart(2, '0')}`;
}

/**
 * Cronograma típico IPF: pesaje 2 h antes, comida justo después, calentar
 * unos 45' antes del opener de sentadilla. Banca y muerto se fijan con
 * respecto a un flight de ~45-60' por movimiento.
 */
export function defaultTimeline(weighIn: string, start: string): TimelineItem[] {
    const s = /^\d{1,2}:\d{2}$/.test(start) ? start : null;
    const w = /^\d{1,2}:\d{2}$/.test(weighIn) ? weighIn : (s ? addMinutes(s, -120) : null);
    const at = (base: string | null, min: number) => (base ? addMinutes(base, min) ?? '' : '');
    return [
        { time: at(w, -45), label: 'Llegar al recinto, acreditación y revisar equipación' },
        { time: w ?? '', label: 'Pesaje (llevar DNI y licencia). Entregar alturas de rack y openers' },
        { time: at(w, 5), label: 'Rehidratar y comer: carbohidrato fácil + sal + líquidos' },
        { time: at(s, -60), label: 'Movilidad y activación general' },
        { time: at(s, -45), label: 'Calentamiento de sentadilla (barra)' },
        { time: s ?? '', label: 'Inicio de la competición — Sentadilla' },
        { time: at(s, 60), label: 'Calentamiento de banca (aprox.)' },
        { time: at(s, 90), label: 'Press banca' },
        { time: at(s, 150), label: 'Calentamiento de peso muerto (aprox.)' },
        { time: at(s, 180), label: 'Peso muerto' },
    ];
}

export interface ChecklistItem { label: string; done: boolean }

export const DEFAULT_CHECKLIST: string[] = [
    'DNI y licencia federativa',
    'Singlet (homologado IPF)',
    'Camiseta(s) lisa(s) para competir',
    'Cinturón',
    'Rodilleras',
    'Muñequeras',
    'Zapatillas de sentadilla',
    'Zapatillas / sliders de peso muerto',
    'Calcetines altos (peso muerto)',
    'Ropa interior y ropa de abrigo para calentar',
    'Tiza / magnesio propio',
    'Comida y bebida para todo el día (sal, carbohidrato, cafeína)',
    'Amoníaco / estimulante (si se usa)',
    'Hoja de intentos impresa para el handler',
    'Cargador del móvil, cascos',
];

export interface PeakingWeek {
    label: string;
    focus: string;
    squat: string;
    bench: string;
    deadlift: string;
    notes: string;
}

/**
 * Plantilla de las semanas hasta el meet a partir del plan de intentos.
 * Las cargas son el single más pesado de la semana; el coach la vuelca en
 * Programación o la ajusta aquí.
 */
export function peakingTemplate(openers: Record<LiftKey, number | null>, seconds: Record<LiftKey, number | null>, step = 2.5): PeakingWeek[] {
    const v = (base: number | null, pct: number) => (base ? fmtKg(roundTo(base * pct, step)) : '');
    const row = (pick: (l: LiftKey) => string) => ({
        squat: pick('squat'), bench: pick('bench'), deadlift: pick('deadlift'),
    });
    return [
        {
            label: 'Semana −4', focus: 'Intensificación',
            ...row(l => v(seconds[l], 0.97)),
            notes: 'Single @RPE 8 + back-offs 3×2-3 al 85-88 %. Volumen aún alto.',
        },
        {
            label: 'Semana −3', focus: 'Pico de intensidad',
            ...row(l => v(seconds[l], 1)),
            notes: 'Single pesado ≈ 2º intento @RPE 8,5-9. Último estímulo duro de peso muerto.',
        },
        {
            label: 'Semana −2', focus: 'Semana de openers',
            ...row(l => v(openers[l], 1)),
            notes: 'Opener con comandos de jueces @RPE 7-7,5. Volumen −40 %.',
        },
        {
            label: 'Semana −1', focus: 'Descarga / taper',
            ...row(l => v(openers[l], 0.9)),
            notes: 'Singles rápidos al 85-90 % del opener. Volumen −60 %. Ajuste de peso corporal.',
        },
        {
            label: 'Semana del meet', focus: 'Activación',
            ...row(l => v(openers[l], 0.75)),
            notes: '2-3 días antes: singles al 70-80 % del opener. Descanso 1-2 días antes del pesaje.',
        },
    ];
}

/** Lunes de la semana que queda `weeksBefore` semanas antes de `meetDate`. */
export function weekStart(meetDate: string, weeksBefore: number): Date | null {
    const d = new Date(meetDate + 'T00:00:00');
    if (Number.isNaN(d.getTime())) return null;
    const day = (d.getDay() + 6) % 7; // 0 = lunes
    d.setDate(d.getDate() - day - weeksBefore * 7);
    return d;
}
