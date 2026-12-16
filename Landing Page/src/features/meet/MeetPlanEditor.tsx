import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import {
    X, FileDown, Loader, Swords, Wand2, Plus, Trash2, Flame, CalendarClock, TrendingUp,
    Radio, Check, CircleSlash, Target, ListChecks, Save, Trophy, AlertTriangle,
} from 'lucide-react';
import { toast } from 'sonner';
import type { CompetitionAssignment, CompetitionResult } from '../../services/competitionsService';
import {
    gamePlanService, normalizePlan, emptyPlan,
    type MeetPlanData, type GamePlanLift, type GamePlanAttempt, type MeetInfo,
} from '../../services/gamePlanService';
import {
    LIFT_KEYS, LIFT_LABEL, LIFT_SHORT, STRATEGIES, WEIGHT_CLASSES,
    parseKg, fmtKg, generateAttempts, generateWarmups, jump, glPoints, dotsPoints,
    suggestNext, classLimit, defaultTimeline, peakingTemplate, weekStart,
    type LiftKey, type Sex, type Strategy, type AttemptStatus, type AttemptFeel,
} from '../../lib/meet/meetMath';
import { PlateStrip } from './PlateStrip';
import { MeetPlanPrint } from './MeetPlanPrint';

/**
 * MEET PLAN — el plan completo de un atleta para una competición.
 * =====================================================================
 * Cinco apartados, en el orden en que el coach los necesita:
 *
 *   Intentos      — 1º/2º/3º por movimiento; 2º y 3º con un peso según el
 *                   rendimiento del anterior (excelente / medio / malo), % de la referencia, saltos, discos y
 *                   alturas de rack. Generador por estrategia.
 *   Calentamiento — escalera desde el opener con tiempos y discos.
 *   Día del meet  — datos (categoría, pesaje, flight...), cronograma,
 *                   checklist de equipación, nutrición y notas.
 *   Peaking       — las semanas hasta el meet: single de referencia por
 *                   semana, sacado de los intentos.
 *   Directo       — el día de la competición: válido/nulo, siguiente
 *                   intento propuesto, total y puntos en vivo, y volcado al
 *                   resultado de la competición.
 *
 * El coach edita y se guarda solo (autoguardado); el atleta lo ve en modo
 * lectura desde "Mis competiciones" (la RLS de game_plans solo le deja leer).
 */

export interface MeetPlanAthlete {
    id: string;
    full_name: string;
    gender?: 'male' | 'female' | null;
    weight_category?: string | null;
    age_category?: string | null;
    squat_pr?: number | null;
    bench_pr?: number | null;
    deadlift_pr?: number | null;
}

interface MeetPlanEditorProps {
    competition: CompetitionAssignment;
    athlete: MeetPlanAthlete;
    /** Sin coachId el plan es de solo lectura (vista del atleta). */
    coachId?: string;
    onClose: () => void;
    /** Volcar el directo al resultado de la competición. */
    onSaveResult?: (patch: Partial<CompetitionResult>) => Promise<void> | void;
    /** Para que la lista refresque su marca de "tiene plan". */
    onSaved?: () => void;
}

type Tab = 'intentos' | 'calentamiento' | 'dia' | 'peaking' | 'directo';

const TABS: { key: Tab; label: string; icon: typeof Target }[] = [
    { key: 'intentos', label: 'Intentos', icon: Target },
    { key: 'calentamiento', label: 'Calentamiento', icon: Flame },
    { key: 'dia', label: 'Día del meet', icon: CalendarClock },
    { key: 'peaking', label: 'Peaking', icon: TrendingUp },
    { key: 'directo', label: 'Directo', icon: Radio },
];

const ATTEMPT_LABEL = ['1º', '2º', '3º'];

const input = 'w-full rounded-lg border border-line bg-surface-sunken px-2.5 py-2 text-t-sm text-ink placeholder:text-ink-faint focus:border-brand/60 disabled:opacity-80 disabled:cursor-default';
const label = 'mb-1 block text-t-2xs font-semibold text-ink-subtle';
const card = 'rounded-2xl border border-subtle bg-surface-raised p-4 md:p-5';

function normalizeClass(wc: string | null | undefined): string {
    if (!wc) return '';
    const m = wc.match(/[+-]?\s*\d+/);
    if (!m) return '';
    const v = m[0].replace(/\s/g, '');
    return v.startsWith('+') || v.startsWith('-') ? v : `-${v}`;
}

/** Plan nuevo con las marcas del perfil y todo generado: punto de partida. */
function seedPlan(athlete: MeetPlanAthlete): MeetPlanData {
    const sex: Sex = athlete.gender === 'female' ? 'female' : 'male';
    const p = emptyPlan(sex);
    p.meta.weightClass = normalizeClass(athlete.weight_category);
    p.meta.ageClass = athlete.age_category ?? '';
    const prs: Record<LiftKey, number | null | undefined> = {
        squat: athlete.squat_pr, bench: athlete.bench_pr, deadlift: athlete.deadlift_pr,
    };
    for (const k of LIFT_KEYS) {
        const ref = prs[k];
        if (ref && ref > 0) {
            p[k].reference = fmtKg(ref);
            applyGenerated(p[k], k, ref, p.meta);
        }
    }
    p.timeline = defaultTimeline('', '');
    p.peaking = buildPeaking(p);
    return p;
}

function applyGenerated(lift: GamePlanLift, key: LiftKey, ref: number, meta: MeetInfo) {
    const g = generateAttempts(ref, meta.strategy, meta.step);
    if (!g) return;
    lift.attempts = lift.attempts.map((a, i) => ({
        ...a,
        kg: fmtKg(g.kg[i]),
        rpe: g.rpe[i],
        up: i === 1 ? fmtKg(g.alt2.up) : i === 2 ? fmtKg(g.alt3.up) : '',
        down: i === 1 ? fmtKg(g.alt2.down) : i === 2 ? fmtKg(g.alt3.down) : '',
    }));
    lift.warmups = generateWarmups(key, g.kg[0], meta.barKg, meta.step)
        .map(w => ({ kg: fmtKg(w.kg), reps: String(w.reps), when: w.when }));
}

function buildPeaking(p: MeetPlanData) {
    const openers = { squat: parseKg(p.squat.attempts[0].kg), bench: parseKg(p.bench.attempts[0].kg), deadlift: parseKg(p.deadlift.attempts[0].kg) };
    const seconds = { squat: parseKg(p.squat.attempts[1].kg), bench: parseKg(p.bench.attempts[1].kg), deadlift: parseKg(p.deadlift.attempts[1].kg) };
    return peakingTemplate(openers, seconds, p.meta.step);
}

export function MeetPlanEditor({ competition, athlete, coachId, onClose, onSaveResult, onSaved }: MeetPlanEditorProps) {
    const ro = !coachId;
    const [plan, setPlan] = useState<MeetPlanData | null>(null);
    const [notes, setNotes] = useState('');
    const [existingId, setExistingId] = useState<string | undefined>();
    const [loading, setLoading] = useState(true);
    const [missing, setMissing] = useState(false);
    const [tab, setTab] = useState<Tab>('intentos');
    const [dirty, setDirty] = useState(false);
    const [saving, setSaving] = useState(false);
    const [lastSaved, setLastSaved] = useState<Date | null>(null);
    const sexDefault: Sex = athlete.gender === 'female' ? 'female' : 'male';

    useEffect(() => {
        let alive = true;
        gamePlanService.getByCompetition(athlete.id, competition.id)
            .then(gp => {
                if (!alive) return;
                if (gp) {
                    setPlan(normalizePlan(gp.plan, sexDefault));
                    setNotes(gp.notes ?? '');
                    setExistingId(gp.id);
                } else if (ro) {
                    setMissing(true);
                } else {
                    setPlan(seedPlan(athlete));
                    // Un plan recién generado se guarda en cuanto se toca algo.
                }
            })
            .catch(err => {
                console.error(err);
                toast.error('No se pudo cargar el meet plan');
                if (alive && !ro) setPlan(seedPlan(athlete));
            })
            .finally(() => alive && setLoading(false));
        return () => { alive = false; };
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [athlete.id, competition.id]);

    // ---------------- guardado ----------------
    const planRef = useRef(plan);
    const notesRef = useRef(notes);
    const idRef = useRef(existingId);
    useEffect(() => { planRef.current = plan; notesRef.current = notes; idRef.current = existingId; });

    const save = useCallback(async (silent = true) => {
        if (ro || !coachId || !planRef.current) return;
        setSaving(true);
        try {
            const saved = await gamePlanService.save({
                id: idRef.current,
                coach_id: coachId,
                athlete_id: athlete.id,
                competition_id: competition.id,
                competition_name: competition.name,
                competition_date: competition.date,
                plan: planRef.current,
                notes: notesRef.current.trim() || null,
            });
            idRef.current = saved.id;
            setExistingId(saved.id);
            setDirty(false);
            setLastSaved(new Date());
            onSaved?.();
            if (!silent) toast.success('Meet plan guardado');
        } catch (e) {
            console.error(e);
            toast.error('No se pudo guardar el meet plan');
        } finally {
            setSaving(false);
        }
    }, [ro, coachId, athlete.id, competition.id, competition.name, competition.date, onSaved]);

    // Autoguardado: 1,5 s después del último cambio.
    useEffect(() => {
        if (!dirty || ro) return;
        const t = setTimeout(() => { void save(true); }, 1500);
        return () => clearTimeout(t);
    }, [dirty, plan, notes, save, ro]);

    // Cerrar la pestaña con cambios pendientes.
    useEffect(() => {
        if (!dirty) return;
        const h = (e: BeforeUnloadEvent) => { e.preventDefault(); };
        window.addEventListener('beforeunload', h);
        return () => window.removeEventListener('beforeunload', h);
    }, [dirty]);

    const handleClose = async () => {
        if (dirty && !ro) await save(true);
        onClose();
    };

    // ---------------- mutadores ----------------
    const mutate = useCallback((fn: (p: MeetPlanData) => void) => {
        setPlan(prev => {
            if (!prev) return prev;
            const next = structuredClone(prev);
            fn(next);
            return next;
        });
        setDirty(true);
    }, []);

    const setMeta = <K extends keyof MeetInfo>(k: K, v: MeetInfo[K]) => mutate(p => { p.meta[k] = v; });
    const setLift = (k: LiftKey, fn: (l: GamePlanLift) => void) => mutate(p => fn(p[k]));
    const setAttempt = (k: LiftKey, i: number, patch: Partial<GamePlanAttempt>) =>
        mutate(p => { p[k].attempts[i] = { ...p[k].attempts[i], ...patch }; });

    const generateLift = (k: LiftKey) => {
        if (!plan) return;
        const ref = parseKg(plan[k].reference);
        if (!ref) { toast.error(`Pon la referencia de ${LIFT_LABEL[k].toLowerCase()} (e1RM o máximo)`); return; }
        mutate(p => applyGenerated(p[k], k, ref, p.meta));
    };

    const generateAll = () => {
        if (!plan) return;
        const sinRef = LIFT_KEYS.filter(k => !parseKg(plan[k].reference));
        if (sinRef.length === 3) { toast.error('Pon al menos una referencia (e1RM o máximo actual)'); return; }
        mutate(p => {
            for (const k of LIFT_KEYS) {
                const ref = parseKg(p[k].reference);
                if (ref) applyGenerated(p[k], k, ref, p.meta);
            }
            p.peaking = buildPeaking(p);
        });
        toast.success('Intentos y calentamientos generados');
    };

    // ---------------- derivados ----------------
    const sums = useMemo(() => {
        if (!plan) return null;
        const col = (i: number) => LIFT_KEYS.reduce((s, k) => s + (parseKg(plan[k].attempts[i].kg) ?? 0), 0);
        const low = LIFT_KEYS.reduce((s, k) => s + (parseKg(plan[k].attempts[2].down) ?? parseKg(plan[k].attempts[1].kg) ?? 0), 0);
        const high = LIFT_KEYS.reduce((s, k) => s + (parseKg(plan[k].attempts[2].up) ?? parseKg(plan[k].attempts[2].kg) ?? 0), 0);
        return { openers: col(0), seconds: col(1), thirds: col(2), low, high };
    }, [plan]);

    if (loading) {
        return (
            <div className="fixed inset-0 z-[180] flex items-center justify-center bg-surface-canvas">
                <Loader className="animate-spin text-brand-text" size={30} />
            </div>
        );
    }

    if (missing || !plan || !sums) {
        return (
            <div className="fixed inset-0 z-[180] flex flex-col items-center justify-center gap-4 bg-surface-canvas p-6 text-center">
                <Swords size={44} className="text-ink-subtle" />
                <p className="text-lg font-semibold text-ink">Tu entrenador aún no ha preparado el meet plan</p>
                <p className="max-w-sm text-t-sm text-ink-muted">Cuando lo haga verás aquí tus intentos, calentamiento, cronograma del día y checklist.</p>
                <button onClick={onClose} className="rounded-xl bg-[var(--fill-muted)] px-5 py-2.5 text-t-sm font-semibold text-ink">Volver</button>
            </div>
        );
    }

    const { meta } = plan;
    const bwForPoints = parseKg(meta.bodyweightActual) ?? parseKg(meta.bodyweightTarget) ?? classLimit(meta.weightClass);
    const prTotal = (athlete.squat_pr ?? 0) + (athlete.bench_pr ?? 0) + (athlete.deadlift_pr ?? 0);
    const days = Math.ceil((new Date(competition.date + 'T00:00:00').getTime() - new Date(new Date().toDateString()).getTime()) / 86400000);
    const dateLabel = new Date(competition.date + 'T00:00:00').toLocaleDateString('es-ES', { weekday: 'short', day: 'numeric', month: 'long', year: 'numeric' });

    return (
        <div className="fixed inset-0 z-[180] flex flex-col bg-surface-canvas animate-fade">
            {/* ===================== CABECERA ===================== */}
            <header className="shrink-0 border-b border-subtle bg-surface-raised print:hidden">
                <div className="flex items-center justify-between gap-3 px-4 py-3 md:px-6">
                    <div className="min-w-0">
                        <h2 className="flex items-center gap-2 truncate text-base font-semibold tracking-tight text-ink md:text-xl">
                            <Swords className="shrink-0 text-brand-text" size={20} />
                            Meet plan <span className="truncate font-medium text-ink-muted">· {athlete.full_name}</span>
                        </h2>
                        <p className="truncate text-t-2xs font-semibold text-ink-subtle">
                            {competition.name} · {dateLabel}
                            {days >= 0 ? ` · ${days === 0 ? 'HOY' : `faltan ${days} días`}` : ''}
                        </p>
                    </div>
                    <div className="flex shrink-0 items-center gap-2">
                        {!ro && (
                            <span className="hidden text-t-2xs text-ink-subtle sm:inline">
                                {saving ? 'Guardando…' : dirty ? 'Cambios sin guardar' : lastSaved ? 'Guardado' : existingId ? 'Guardado' : 'Borrador (sin guardar)'}
                            </span>
                        )}
                        {!ro && (
                            <button onClick={() => save(false)} disabled={saving}
                                className="flex items-center gap-1.5 rounded-xl bg-brand px-3 py-2 text-xs font-semibold text-brand-ink hover:bg-brand-hover disabled:opacity-50">
                                {saving ? <Loader size={14} className="animate-spin" /> : <Save size={14} />}
                                <span className="hidden sm:inline">Guardar</span>
                            </button>
                        )}
                        <button onClick={() => window.print()}
                            className="flex items-center gap-1.5 rounded-xl bg-[var(--fill-muted)] px-3 py-2 text-xs font-semibold text-ink hover:bg-[var(--fill-strong)]">
                            <FileDown size={14} className="text-brand-text" /> <span className="hidden sm:inline">PDF</span>
                        </button>
                        <button onClick={handleClose} aria-label="Cerrar"
                            className="rounded-xl bg-[var(--fill-muted)] p-2 text-ink-muted hover:bg-[var(--fill-strong)] hover:text-ink">
                            <X size={18} />
                        </button>
                    </div>
                </div>

                {/* Resumen siempre visible */}
                <div className="flex gap-2 overflow-x-auto px-4 pb-3 md:px-6 scrollbar-hide">
                    <Stat label="Total openers" value={sums.openers} />
                    <Stat label="Total 2º" value={sums.seconds} />
                    <Stat label="Total plan (3º)" value={sums.thirds} strong
                        sub={bwForPoints ? `GL ${glPoints(sums.thirds, bwForPoints, meta.sex) ?? '—'} · DOTS ${dotsPoints(sums.thirds, bwForPoints, meta.sex) ?? '—'}` : 'Pon peso corporal'} />
                    <Stat label="Rango 3º" text={sums.low && sums.high ? `${fmtKg(sums.low)}–${fmtKg(sums.high)}` : '—'} />
                    {prTotal > 0 && <Stat label="vs total PR" text={sums.thirds ? `${sums.thirds - prTotal >= 0 ? '+' : ''}${fmtKg(sums.thirds - prTotal)} kg` : '—'} />}
                    {meta.goalTotal && <Stat label="Objetivo" text={`${meta.goalTotal} kg`} />}
                </div>

                <nav className="flex gap-1 overflow-x-auto px-3 md:px-5 scrollbar-hide" role="tablist">
                    {TABS.map(t => (
                        <button key={t.key} role="tab" aria-selected={tab === t.key} onClick={() => setTab(t.key)}
                            className={`flex shrink-0 items-center gap-1.5 border-b-2 px-3 py-2.5 text-t-sm font-semibold transition-colors ${tab === t.key ? 'border-brand text-ink' : 'border-transparent text-ink-subtle hover:text-ink'}`}>
                            <t.icon size={15} className={tab === t.key ? 'text-brand-text' : ''} />
                            {t.label}
                        </button>
                    ))}
                </nav>
            </header>

            {/* ===================== CONTENIDO ===================== */}
            <main className="flex-1 overflow-y-auto print:hidden">
                <fieldset disabled={ro} className="mx-auto w-full max-w-6xl space-y-5 p-4 md:p-6">
                    {tab === 'intentos' && (
                        <>
                            {!ro && (
                                <div className={`${card} flex flex-col gap-4 lg:flex-row lg:items-end`}>
                                    <div className="flex-1">
                                        <span className={label}>Estrategia</span>
                                        <div className="grid grid-cols-3 gap-2">
                                            {(Object.keys(STRATEGIES) as Strategy[]).map(s => (
                                                <button key={s} type="button" onClick={() => setMeta('strategy', s)}
                                                    className={`rounded-xl border px-3 py-2 text-left transition-colors ${meta.strategy === s ? 'border-brand bg-brand/10' : 'border-line hover:border-strong'}`}>
                                                    <span className="block text-t-sm font-semibold text-ink">{STRATEGIES[s].label}</span>
                                                    <span className="hidden text-t-2xs text-ink-subtle md:block">{STRATEGIES[s].desc}</span>
                                                </button>
                                            ))}
                                        </div>
                                    </div>
                                    <div className="flex items-end gap-3">
                                        <label className="w-28">
                                            <span className={label}>Redondeo</span>
                                            <select value={meta.step} onChange={e => setMeta('step', Number(e.target.value))} className={input}>
                                                <option value={2.5}>2,5 kg</option>
                                                <option value={1}>1 kg</option>
                                                <option value={0.5}>0,5 kg (récord)</option>
                                            </select>
                                        </label>
                                        <button type="button" onClick={generateAll}
                                            className="flex items-center gap-2 rounded-xl bg-brand px-4 py-2.5 text-t-sm font-semibold text-brand-ink hover:bg-brand-hover">
                                            <Wand2 size={15} /> Generar los tres
                                        </button>
                                    </div>
                                </div>
                            )}

                            {LIFT_KEYS.map(k => (
                                <LiftAttemptsCard key={k} liftKey={k} lift={plan[k]} meta={meta} ro={ro}
                                    onGenerate={() => generateLift(k)}
                                    onLift={fn => setLift(k, fn)}
                                    onAttempt={(i, patch) => setAttempt(k, i, patch)} />
                            ))}
                        </>
                    )}

                    {tab === 'calentamiento' && (
                        <>
                            <p className="text-t-sm text-ink-muted">
                                Escalera desde el opener. La última aproximación unos 6′ antes de salir (≈ 6-8 intentos antes en un flight de 10-14).
                                Barra {meta.barKg} kg + cierres {meta.collarsKg} kg.
                            </p>
                            {LIFT_KEYS.map(k => (
                                <WarmupCard key={k} liftKey={k} lift={plan[k]} meta={meta} ro={ro}
                                    onRegenerate={() => {
                                        const opener = parseKg(plan[k].attempts[0].kg);
                                        if (!opener) { toast.error('Primero el opener'); return; }
                                        setLift(k, l => { l.warmups = generateWarmups(k, opener, meta.barKg, meta.step).map(w => ({ kg: fmtKg(w.kg), reps: String(w.reps), when: w.when })); });
                                    }}
                                    onLift={fn => setLift(k, fn)} />
                            ))}
                        </>
                    )}

                    {tab === 'dia' && (
                        <DayTab plan={plan} notes={notes} ro={ro} competition={competition}
                            setMeta={setMeta} mutate={mutate}
                            setNotes={v => { setNotes(v); setDirty(true); }} />
                    )}

                    {tab === 'peaking' && (
                        <PeakingTab plan={plan} ro={ro} competitionDate={competition.date} mutate={mutate} />
                    )}

                    {tab === 'directo' && (
                        <LiveTab plan={plan} ro={ro} mutate={mutate} setMeta={setMeta} onSaveResult={onSaveResult} />
                    )}
                </fieldset>
            </main>

            <MeetPlanPrint plan={plan} notes={notes} athleteName={athlete.full_name} competition={competition} />
        </div>
    );
}

// =====================================================================
// PIEZAS
// =====================================================================

function Stat({ label: l, value, text, sub, strong }: { label: string; value?: number; text?: string; sub?: string; strong?: boolean }) {
    return (
        <div className={`shrink-0 rounded-xl border px-3 py-1.5 ${strong ? 'border-brand/50 bg-brand/10' : 'border-subtle bg-surface-sunken'}`}>
            <p className="text-t-2xs font-semibold text-ink-subtle">{l}</p>
            <p className={`tabular-nums font-semibold text-ink ${strong ? 'text-lg' : 'text-base'}`}>
                {text ?? (value ? `${fmtKg(value)} kg` : '—')}
            </p>
            {sub && <p className="text-t-2xs tabular-nums text-ink-subtle">{sub}</p>}
        </div>
    );
}

function Section({ title, icon, action, children }: { title: string; icon?: ReactNode; action?: ReactNode; children: ReactNode }) {
    return (
        <section className={card}>
            <div className="mb-4 flex items-center justify-between gap-3">
                <h3 className="flex items-center gap-2 text-base font-semibold text-ink md:text-lg">{icon}{title}</h3>
                {action}
            </div>
            {children}
        </section>
    );
}

function LiftAttemptsCard({ liftKey, lift, meta, ro, onGenerate, onLift, onAttempt }: {
    liftKey: LiftKey; lift: GamePlanLift; meta: MeetInfo; ro: boolean;
    onGenerate: () => void;
    onLift: (fn: (l: GamePlanLift) => void) => void;
    onAttempt: (i: number, patch: Partial<GamePlanAttempt>) => void;
}) {
    const ref = parseKg(lift.reference);
    return (
        <Section
            title={LIFT_LABEL[liftKey]}
            icon={<span className="rounded-md bg-brand/15 px-1.5 py-0.5 text-t-2xs font-bold text-brand-text">{LIFT_SHORT[liftKey]}</span>}
            action={!ro && (
                <button type="button" onClick={onGenerate}
                    className="flex items-center gap-1.5 rounded-lg bg-[var(--fill-muted)] px-3 py-1.5 text-t-2xs font-semibold text-ink hover:bg-[var(--fill-strong)]">
                    <Wand2 size={13} className="text-brand-text" /> Generar
                </button>
            )}
        >
            <div className="mb-4 grid grid-cols-2 gap-3 md:grid-cols-4">
                <label>
                    <span className={label}>Referencia (e1RM / máx.)</span>
                    <input inputMode="decimal" value={lift.reference ?? ''} placeholder="kg"
                        onChange={e => onLift(l => { l.reference = e.target.value; })} className={`${input} font-semibold`} />
                </label>
                <label>
                    <span className={label}>{liftKey === 'bench' ? 'Altura soportes' : liftKey === 'squat' ? 'Altura rack' : 'Tacos / notas setup'}</span>
                    <input value={lift.rack ?? ''} placeholder={liftKey === 'deadlift' ? '—' : 'ej. 12'}
                        onChange={e => onLift(l => { l.rack = e.target.value; })} className={input} />
                </label>
                <label>
                    <span className={label}>{liftKey === 'bench' ? 'Seguros / tacos pies' : liftKey === 'squat' ? 'Seguros' : 'Sumo / convencional'}</span>
                    <input value={lift.safety ?? ''} placeholder="—"
                        onChange={e => onLift(l => { l.safety = e.target.value; })} className={input} />
                </label>
                <label className="col-span-2 md:col-span-1">
                    <span className={label}>Comandos / claves</span>
                    <input value={lift.cues ?? ''} placeholder="ej. aire, rodillas fuera"
                        onChange={e => onLift(l => { l.cues = e.target.value; })} className={input} />
                </label>
            </div>

            <div className="grid grid-cols-1 gap-3 md:grid-cols-3">
                {lift.attempts.map((a, i) => {
                    const kg = parseKg(a.kg);
                    const prev = i > 0 ? parseKg(lift.attempts[i - 1].kg) : null;
                    const j = jump(prev, kg);
                    return (
                        <div key={i} className={`space-y-2.5 rounded-xl border p-3 ${i === 2 ? 'border-brand/40 bg-brand/5' : 'border-subtle bg-surface-sunken'}`}>
                            <div className="flex items-baseline justify-between">
                                <span className="text-t-sm font-bold text-ink">{ATTEMPT_LABEL[i]} intento</span>
                                <span className="text-t-2xs tabular-nums text-ink-subtle">
                                    {ref && kg ? `${Math.round((kg / ref) * 1000) / 10}%` : ''}
                                    {j ? ` · +${fmtKg(j.kg)} (${j.pct.toFixed(1)}%)` : ''}
                                </span>
                            </div>
                            {i === 0 ? (
                                <div className="grid grid-cols-[1fr_auto_auto] gap-2">
                                    <input inputMode="decimal" value={a.kg} placeholder="kg" aria-label={`${ATTEMPT_LABEL[i]} intento kg`}
                                        onChange={e => onAttempt(i, { kg: e.target.value })}
                                        className={`${input} text-center text-lg font-bold`} />
                                    <input value={a.rpe} placeholder="RPE" aria-label="RPE objetivo"
                                        onChange={e => onAttempt(i, { rpe: e.target.value })} className={`${input} w-16 text-center`} />
                                    <input value={a.velocity} placeholder="m/s" aria-label="Velocidad objetivo"
                                        onChange={e => onAttempt(i, { velocity: e.target.value })} className={`${input} w-16 text-center`} />
                                </div>
                            ) : (
                                <>
                                    {/* 2º y 3º: un peso por cada rendimiento del intento anterior. "Medio" es el plan. */}
                                    <p className="text-t-2xs text-ink-subtle">Según el rendimiento del {ATTEMPT_LABEL[i - 1]}:</p>
                                    <div className="grid grid-cols-3 gap-2">
                                        <label>
                                            <span className="mb-0.5 block text-center text-t-2xs font-semibold text-success">Excelente</span>
                                            <input inputMode="decimal" value={a.up ?? ''} placeholder="kg" aria-label={`${ATTEMPT_LABEL[i]} si el anterior fue excelente`}
                                                onChange={e => onAttempt(i, { up: e.target.value })} className={`${input} text-center`} />
                                        </label>
                                        <label>
                                            <span className="mb-0.5 block text-center text-t-2xs font-semibold text-ink">Medio (plan)</span>
                                            <input inputMode="decimal" value={a.kg} placeholder="kg" aria-label={`${ATTEMPT_LABEL[i]} intento kg (rendimiento medio)`}
                                                onChange={e => onAttempt(i, { kg: e.target.value })}
                                                className={`${input} border-brand/50 text-center text-lg font-bold`} />
                                        </label>
                                        <label>
                                            <span className="mb-0.5 block text-center text-t-2xs font-semibold text-warning">Malo</span>
                                            <input inputMode="decimal" value={a.down ?? ''} placeholder="kg" aria-label={`${ATTEMPT_LABEL[i]} si el anterior fue malo`}
                                                onChange={e => onAttempt(i, { down: e.target.value })} className={`${input} text-center`} />
                                        </label>
                                    </div>
                                    <div className="grid grid-cols-2 gap-2">
                                        <input value={a.rpe} placeholder="RPE" aria-label="RPE objetivo"
                                            onChange={e => onAttempt(i, { rpe: e.target.value })} className={`${input} text-center`} />
                                        <input value={a.velocity} placeholder="m/s" aria-label="Velocidad objetivo"
                                            onChange={e => onAttempt(i, { velocity: e.target.value })} className={`${input} text-center`} />
                                    </div>
                                </>
                            )}
                            <PlateStrip kg={kg} bar={meta.barKg} collars={meta.collarsKg} compact />
                            <input value={a.note} placeholder={i === 0 ? 'ej. tiene que salir a RPE 7' : 'Condición / nota'}
                                onChange={e => onAttempt(i, { note: e.target.value })} className={`${input} text-t-xs`} />
                        </div>
                    );
                })}
            </div>

            <input value={lift.liftNote} placeholder={`Notas de ${LIFT_LABEL[liftKey].toLowerCase()} (setup, avisos, qué vigilar...)`}
                onChange={e => onLift(l => { l.liftNote = e.target.value; })} className={`${input} mt-3`} />
        </Section>
    );
}

function WarmupCard({ liftKey, lift, meta, ro, onRegenerate, onLift }: {
    liftKey: LiftKey; lift: GamePlanLift; meta: MeetInfo; ro: boolean;
    onRegenerate: () => void;
    onLift: (fn: (l: GamePlanLift) => void) => void;
}) {
    const opener = parseKg(lift.attempts[0].kg);
    return (
        <Section
            title={LIFT_LABEL[liftKey]}
            icon={<Flame size={18} className="text-brand-text" />}
            action={!ro && (
                <button type="button" onClick={onRegenerate}
                    className="flex items-center gap-1.5 rounded-lg bg-[var(--fill-muted)] px-3 py-1.5 text-t-2xs font-semibold text-ink hover:bg-[var(--fill-strong)]">
                    <Wand2 size={13} className="text-brand-text" /> Desde el opener
                </button>
            )}
        >
            {lift.warmups.length === 0 ? (
                <p className="text-t-sm text-ink-subtle">Sin aproximaciones. {opener ? 'Genera la escalera desde el opener.' : 'Pon primero el opener en Intentos.'}</p>
            ) : (
                <div className="space-y-1.5">
                    <div className="grid grid-cols-[2.5rem_1fr_4rem_4.5rem_2rem] gap-2 px-1 text-t-2xs font-semibold text-ink-subtle md:grid-cols-[2.5rem_7rem_4rem_5rem_1fr_2rem]">
                        <span>#</span><span>Kg</span><span>Reps</span><span>Cuándo</span><span className="hidden md:block">Discos por lado</span><span />
                    </div>
                    {lift.warmups.map((w, i) => (
                        <div key={i} className="grid grid-cols-[2.5rem_1fr_4rem_4.5rem_2rem] items-center gap-2 rounded-lg bg-surface-sunken px-1 py-1 md:grid-cols-[2.5rem_7rem_4rem_5rem_1fr_2rem]">
                            <span className="text-center text-t-2xs tabular-nums text-ink-subtle">
                                {i + 1}
                                {opener && parseKg(w.kg) ? <span className="block">{Math.round((parseKg(w.kg)! / opener) * 100)}%</span> : null}
                            </span>
                            <input inputMode="decimal" value={w.kg} onChange={e => onLift(l => { l.warmups[i].kg = e.target.value; })} className={`${input} text-center font-semibold`} />
                            <input inputMode="numeric" value={w.reps} onChange={e => onLift(l => { l.warmups[i].reps = e.target.value; })} className={`${input} text-center`} />
                            <input value={w.when ?? ''} placeholder="-6'" onChange={e => onLift(l => { l.warmups[i].when = e.target.value; })} className={`${input} text-center`} />
                            <div className="hidden md:block"><PlateStrip kg={parseKg(w.kg)} bar={meta.barKg} collars={0} compact /></div>
                            {!ro ? (
                                <button type="button" aria-label="Quitar" onClick={() => onLift(l => { l.warmups.splice(i, 1); })}
                                    className="p-1 text-ink-faint hover:text-danger-text"><Trash2 size={14} /></button>
                            ) : <span />}
                        </div>
                    ))}
                    {opener && (
                        <div className="grid grid-cols-[2.5rem_1fr] items-center gap-2 px-1 pt-1 md:grid-cols-[2.5rem_7rem_1fr]">
                            <span className="text-center text-t-2xs font-bold text-brand-text">OP</span>
                            <span className="text-center font-bold tabular-nums text-ink">{fmtKg(opener)}</span>
                            <span className="hidden text-t-2xs text-ink-subtle md:block">Opener en plataforma (con cierres)</span>
                        </div>
                    )}
                </div>
            )}
            {!ro && (
                <button type="button" onClick={() => onLift(l => { l.warmups.push({ kg: '', reps: '1', when: '' }); })}
                    className="mt-3 flex items-center gap-1 rounded-lg px-2 py-1 text-t-2xs font-semibold text-ink-subtle hover:text-brand-text">
                    <Plus size={13} /> Añadir aproximación
                </button>
            )}
        </Section>
    );
}

function DayTab({ plan, notes, ro, competition, setMeta, mutate, setNotes }: {
    plan: MeetPlanData; notes: string; ro: boolean; competition: CompetitionAssignment;
    setMeta: <K extends keyof MeetInfo>(k: K, v: MeetInfo[K]) => void;
    mutate: (fn: (p: MeetPlanData) => void) => void;
    setNotes: (v: string) => void;
}) {
    const { meta } = plan;
    const limit = classLimit(meta.weightClass);
    const bwT = parseKg(meta.bodyweightTarget);
    const bwA = parseKg(meta.bodyweightActual);
    const over = limit && (bwA ?? bwT) ? (bwA ?? bwT)! - limit : null;
    const [newItem, setNewItem] = useState('');
    const field = (k: keyof MeetInfo, l: string, ph = '', type = 'text') => (
        <label>
            <span className={label}>{l}</span>
            <input type={type} value={String(meta[k] ?? '')} placeholder={ph}
                onChange={e => setMeta(k, (typeof meta[k] === 'number' ? Number(e.target.value) || 0 : e.target.value) as never)} className={input} />
        </label>
    );
    const done = plan.checklist.filter(c => c.done).length;

    return (
        <>
            <Section title="Datos de la competición" icon={<Trophy size={18} className="text-brand-text" />}>
                <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
                    {field('federation', 'Federación', 'AEP / IPF')}
                    <label>
                        <span className={label}>Sexo (puntos)</span>
                        <select value={meta.sex} onChange={e => setMeta('sex', e.target.value as Sex)} className={input}>
                            <option value="male">Masculino</option>
                            <option value="female">Femenino</option>
                        </select>
                    </label>
                    <label>
                        <span className={label}>Categoría de peso</span>
                        <select value={meta.weightClass} onChange={e => setMeta('weightClass', e.target.value)} className={input}>
                            <option value="">—</option>
                            {WEIGHT_CLASSES[meta.sex].map(c => <option key={c} value={c}>{c} kg</option>)}
                            {meta.weightClass && !WEIGHT_CLASSES[meta.sex].includes(meta.weightClass) && <option value={meta.weightClass}>{meta.weightClass}</option>}
                        </select>
                    </label>
                    {field('ageClass', 'Categoría de edad', 'Open, Junior...')}
                    {field('bodyweightTarget', 'Peso previsto (kg)', 'ej. 92.4')}
                    {field('bodyweightActual', 'Peso en el pesaje (kg)', 'el día')}
                    {field('weighInTime', 'Hora del pesaje', '', 'time')}
                    {field('startTime', 'Inicio de su flight', '', 'time')}
                    {field('session', 'Sesión / día', 'ej. Sábado mañana')}
                    {field('flight', 'Flight / grupo', 'A')}
                    {field('lot', 'Nº de lote', '—')}
                    {field('handler', 'Handler / coach en sala', '')}
                    {field('goalTotal', 'Total objetivo (kg)', '')}
                    {field('barKg', 'Barra (kg)', '20', 'number')}
                    {field('collarsKg', 'Cierres, par (kg)', '5', 'number')}
                </div>
                {over !== null && (
                    <p className={`mt-3 flex items-center gap-2 rounded-lg px-3 py-2 text-t-sm ${over > 0 ? 'bg-danger-quiet text-danger-text' : 'bg-success-quiet text-success'}`}>
                        {over > 0 ? <AlertTriangle size={15} /> : <Check size={15} />}
                        {over > 0
                            ? `${fmtKg(Math.round(over * 10) / 10)} kg por encima del límite de ${meta.weightClass} kg`
                            : `${fmtKg(Math.round(-over * 10) / 10)} kg por debajo del límite de ${meta.weightClass} kg`}
                        {competition.date && over > 0 && ' — planificar el corte de peso'}
                    </p>
                )}
            </Section>

            <Section title="Cronograma del día" icon={<CalendarClock size={18} className="text-brand-text" />}
                action={!ro && (
                    <button type="button" onClick={() => mutate(p => { p.timeline = defaultTimeline(p.meta.weighInTime, p.meta.startTime); })}
                        className="flex items-center gap-1.5 rounded-lg bg-[var(--fill-muted)] px-3 py-1.5 text-t-2xs font-semibold text-ink hover:bg-[var(--fill-strong)]">
                        <Wand2 size={13} className="text-brand-text" /> Desde las horas
                    </button>
                )}>
                <div className="space-y-1.5">
                    {plan.timeline.map((t, i) => (
                        <div key={i} className="grid grid-cols-[5.5rem_1fr_2rem] items-center gap-2">
                            <input type="time" value={t.time} onChange={e => mutate(p => { p.timeline[i].time = e.target.value; })} className={`${input} tabular-nums`} />
                            <input value={t.label} onChange={e => mutate(p => { p.timeline[i].label = e.target.value; })} className={input} />
                            {!ro ? <button type="button" aria-label="Quitar" onClick={() => mutate(p => { p.timeline.splice(i, 1); })} className="p-1 text-ink-faint hover:text-danger-text"><Trash2 size={14} /></button> : <span />}
                        </div>
                    ))}
                    {plan.timeline.length === 0 && <p className="text-t-sm text-ink-subtle">Pon la hora del pesaje y del inicio y genera el cronograma.</p>}
                </div>
                {!ro && (
                    <button type="button" onClick={() => mutate(p => { p.timeline.push({ time: '', label: '' }); })}
                        className="mt-3 flex items-center gap-1 rounded-lg px-2 py-1 text-t-2xs font-semibold text-ink-subtle hover:text-brand-text">
                        <Plus size={13} /> Añadir
                    </button>
                )}
            </Section>

            <Section title={`Checklist · ${done}/${plan.checklist.length}`} icon={<ListChecks size={18} className="text-brand-text" />}>
                <div className="grid grid-cols-1 gap-1.5 sm:grid-cols-2">
                    {plan.checklist.map((c, i) => (
                        <div key={i} className="group flex items-center gap-2 rounded-lg bg-surface-sunken px-2 py-1.5">
                            <button type="button" aria-label={c.done ? 'Desmarcar' : 'Marcar'} onClick={() => mutate(p => { p.checklist[i].done = !p.checklist[i].done; })}
                                className={`flex h-5 w-5 shrink-0 items-center justify-center rounded border ${c.done ? 'border-success bg-success text-white' : 'border-line'}`}>
                                {c.done && <Check size={13} />}
                            </button>
                            <span className={`flex-1 text-t-sm ${c.done ? 'text-ink-subtle line-through' : 'text-ink'}`}>{c.label}</span>
                            {!ro && <button type="button" aria-label="Quitar" onClick={() => mutate(p => { p.checklist.splice(i, 1); })} className="p-0.5 text-ink-faint opacity-0 hover:text-danger-text group-hover:opacity-100"><Trash2 size={13} /></button>}
                        </div>
                    ))}
                </div>
                {!ro && (
                    <form className="mt-3 flex gap-2" onSubmit={e => { e.preventDefault(); if (!newItem.trim()) return; mutate(p => { p.checklist.push({ label: newItem.trim(), done: false }); }); setNewItem(''); }}>
                        <input value={newItem} onChange={e => setNewItem(e.target.value)} placeholder="Añadir a la checklist" className={input} />
                        <button type="submit" className="rounded-lg bg-[var(--fill-muted)] px-3 text-ink hover:bg-[var(--fill-strong)]" aria-label="Añadir"><Plus size={15} /></button>
                    </form>
                )}
            </Section>

            <div className="grid grid-cols-1 gap-5 md:grid-cols-2">
                <Section title="Nutrición e hidratación">
                    <textarea rows={6} value={plan.nutrition} onChange={e => mutate(p => { p.nutrition = e.target.value; })}
                        placeholder={'Post-pesaje: 500-750 ml con electrolitos + 60-100 g de carbohidrato.\nEntre movimientos: snacks fáciles, sal, cafeína antes de muerto...'}
                        className={`${input} resize-y`} />
                </Section>
                <Section title="Mentalidad y recordatorios">
                    <textarea rows={6} value={plan.mental} onChange={e => mutate(p => { p.mental = e.target.value; })}
                        placeholder="Rutina antes de cada intento, frases clave, qué hacer tras un nulo..."
                        className={`${input} resize-y`} />
                </Section>
            </div>

            <Section title="Notas generales">
                <textarea rows={4} maxLength={4000} value={notes} onChange={e => setNotes(e.target.value)}
                    placeholder="Viaje, alojamiento, horarios, cualquier otra cosa..." className={`${input} resize-y`} />
            </Section>
        </>
    );
}

function PeakingTab({ plan, ro, competitionDate, mutate }: {
    plan: MeetPlanData; ro: boolean; competitionDate: string;
    mutate: (fn: (p: MeetPlanData) => void) => void;
}) {
    const n = plan.peaking.length;
    return (
        <Section title="Semanas hasta el meet" icon={<TrendingUp size={18} className="text-brand-text" />}
            action={!ro && (
                <button type="button" onClick={() => mutate(p => { p.peaking = buildPeaking(p); })}
                    className="flex items-center gap-1.5 rounded-lg bg-[var(--fill-muted)] px-3 py-1.5 text-t-2xs font-semibold text-ink hover:bg-[var(--fill-strong)]">
                    <Wand2 size={13} className="text-brand-text" /> Desde los intentos
                </button>
            )}>
            <p className="mb-4 text-t-sm text-ink-muted">
                Single más pesado de cada semana (kg). Se calcula sobre el 2º intento (semanas −4 y −3) y el opener (de la −2 al meet).
                Vuélcalo a Programación al montar el bloque de peaking.
            </p>
            {n === 0 ? (
                <p className="text-t-sm text-ink-subtle">Sin semanas. Genera la plantilla desde los intentos.</p>
            ) : (
                <div className="space-y-3">
                    {plan.peaking.map((w, i) => {
                        const start = weekStart(competitionDate, n - 1 - i);
                        return (
                            <div key={i} className="rounded-xl border border-subtle bg-surface-sunken p-3">
                                <div className="mb-2 grid grid-cols-2 gap-2 md:grid-cols-[10rem_1fr_auto]">
                                    <input value={w.label} onChange={e => mutate(p => { p.peaking[i].label = e.target.value; })} className={`${input} font-semibold`} />
                                    <input value={w.focus} onChange={e => mutate(p => { p.peaking[i].focus = e.target.value; })} className={input} placeholder="Foco" />
                                    <div className="col-span-2 flex items-center justify-between gap-2 md:col-span-1">
                                        <span className="text-t-2xs tabular-nums text-ink-subtle">
                                            {start ? `desde ${start.toLocaleDateString('es-ES', { day: 'numeric', month: 'short' })}` : ''}
                                        </span>
                                        {!ro && <button type="button" aria-label="Quitar semana" onClick={() => mutate(p => { p.peaking.splice(i, 1); })} className="p-1 text-ink-faint hover:text-danger-text"><Trash2 size={14} /></button>}
                                    </div>
                                </div>
                                <div className="grid grid-cols-3 gap-2">
                                    {LIFT_KEYS.map(k => (
                                        <label key={k}>
                                            <span className={label}>{LIFT_SHORT[k]}</span>
                                            <input inputMode="decimal" value={w[k]} onChange={e => mutate(p => { p.peaking[i][k] = e.target.value; })} className={`${input} text-center font-semibold`} />
                                        </label>
                                    ))}
                                </div>
                                <textarea rows={2} value={w.notes} onChange={e => mutate(p => { p.peaking[i].notes = e.target.value; })}
                                    className={`${input} mt-2 resize-y text-t-xs`} placeholder="Notas de la semana" />
                            </div>
                        );
                    })}
                </div>
            )}
            {!ro && (
                <button type="button" onClick={() => mutate(p => { p.peaking.unshift({ label: `Semana −${p.peaking.length}`, focus: '', squat: '', bench: '', deadlift: '', notes: '' }); })}
                    className="mt-3 flex items-center gap-1 rounded-lg px-2 py-1 text-t-2xs font-semibold text-ink-subtle hover:text-brand-text">
                    <Plus size={13} /> Añadir semana al principio
                </button>
            )}
        </Section>
    );
}

function LiveTab({ plan, ro, mutate, setMeta, onSaveResult }: {
    plan: MeetPlanData; ro: boolean;
    mutate: (fn: (p: MeetPlanData) => void) => void;
    setMeta: <K extends keyof MeetInfo>(k: K, v: MeetInfo[K]) => void;
    onSaveResult?: (patch: Partial<CompetitionResult>) => Promise<void> | void;
}) {
    const [sending, setSending] = useState(false);
    const kgOf = (a: GamePlanAttempt) => parseKg(a.actual) ?? parseKg(a.kg);
    const best = (k: LiftKey) => plan[k].attempts.reduce<number>((m, a) => (a.status === 'good' ? Math.max(m, kgOf(a) ?? 0) : m), 0);
    const bests = { squat: best('squat'), bench: best('bench'), deadlift: best('deadlift') };
    const bombed = LIFT_KEYS.some(k => plan[k].attempts.every(a => a.status === 'nogood'));
    const total = bombed ? 0 : bests.squat + bests.bench + bests.deadlift;
    const allIn = LIFT_KEYS.every(k => bests[k] > 0);
    const bw = parseKg(plan.meta.bodyweightActual) ?? parseKg(plan.meta.bodyweightTarget);
    const made = LIFT_KEYS.reduce((s, k) => s + plan[k].attempts.filter(a => a.status === 'good').length, 0);
    const done = LIFT_KEYS.reduce((s, k) => s + plan[k].attempts.filter(a => a.status && a.status !== 'pending').length, 0);

    const mark = (k: LiftKey, i: number, status: AttemptStatus, feel?: AttemptFeel) => mutate(p => {
        const a = p[k].attempts[i];
        if (!a.actual) a.actual = a.kg;
        a.status = status;
        a.feel = status === 'good' ? feel ?? a.feel ?? 'ok' : undefined;
        // Propuesta para el siguiente, salvo que ya se haya tocado a mano.
        const next = p[k].attempts[i + 1];
        if (next && (!next.status || next.status === 'pending') && !next.manual) {
            const s = suggestNext(parseKg(a.actual), status, a.feel, {
                main: parseKg(next.kg), up: parseKg(next.up), down: parseKg(next.down),
            }, p.meta.step);
            if (s) next.actual = fmtKg(s);
        }
    });

    const reset = (k: LiftKey, i: number) => mutate(p => { p[k].attempts[i].status = 'pending'; p[k].attempts[i].feel = undefined; });

    const sendResult = async () => {
        if (!onSaveResult) return;
        setSending(true);
        try {
            await onSaveResult({
                bodyweight_kg: bw ?? null,
                squat_kg: bests.squat || null,
                bench_kg: bests.bench || null,
                deadlift_kg: bests.deadlift || null,
                total_kg: allIn ? total : null,
                dots: allIn && bw ? dotsPoints(total, bw, plan.meta.sex) : null,
            });
            toast.success('Resultado guardado en la competición');
        } catch (e) {
            console.error(e);
            toast.error('No se pudo guardar el resultado');
        } finally {
            setSending(false);
        }
    };

    return (
        <>
            <div className={`${card} grid grid-cols-2 gap-3 md:grid-cols-6`}>
                <label className="col-span-2 md:col-span-1">
                    <span className={label}>Peso en el pesaje</span>
                    <input inputMode="decimal" value={plan.meta.bodyweightActual} placeholder={plan.meta.bodyweightTarget || 'kg'}
                        onChange={e => setMeta('bodyweightActual', e.target.value)} className={`${input} font-semibold`} />
                </label>
                {LIFT_KEYS.map(k => <MiniStat key={k} l={LIFT_SHORT[k]} v={bests[k] ? `${fmtKg(bests[k])}` : '—'} />)}
                <MiniStat l="Total" v={allIn && !bombed ? fmtKg(total) : bombed ? 'Bomb out' : `${fmtKg(total) || '—'} (sub)`} strong />
                <MiniStat l={`GL · ${made}/${done || 0} válidos`} v={allIn && bw ? `${glPoints(total, bw, plan.meta.sex)} · DOTS ${dotsPoints(total, bw, plan.meta.sex)}` : '—'} />
            </div>

            {LIFT_KEYS.map(k => (
                <Section key={k} title={LIFT_LABEL[k]} icon={<span className="rounded-md bg-brand/15 px-1.5 py-0.5 text-t-2xs font-bold text-brand-text">{LIFT_SHORT[k]}</span>}>
                    <div className="grid grid-cols-1 gap-3 md:grid-cols-3">
                        {plan[k].attempts.map((a, i) => {
                            const st = a.status ?? 'pending';
                            // Tocado a mano: se muestra tal cual, aunque esté vacío (si no, al
                            // borrar volvía el peso del plan y no se podía escribir otro).
                            const shown = a.manual ? (a.actual ?? '') : (a.actual || a.kg);
                            const changed = a.actual && parseKg(a.actual) !== parseKg(a.kg);
                            return (
                                <div key={i} className={`rounded-xl border p-3 ${st === 'good' ? 'border-success/60 bg-success-quiet' : st === 'nogood' ? 'border-danger/60 bg-danger-quiet' : 'border-subtle bg-surface-sunken'}`}>
                                    <div className="mb-2 flex items-center justify-between">
                                        <span className="text-t-sm font-bold text-ink">{ATTEMPT_LABEL[i]}</span>
                                        <span className="text-t-2xs text-ink-subtle">
                                            {i > 0 && (a.up || a.down)
                                                ? `Exc ${a.up || '—'} · Med ${a.kg || '—'} · Malo ${a.down || '—'}`
                                                : `plan ${a.kg || '—'}`}
                                        </span>
                                    </div>
                                    <input inputMode="decimal" value={shown} placeholder={a.kg || 'kg'} aria-label={`Peso pedido ${ATTEMPT_LABEL[i]}`}
                                        onChange={e => mutate(p => { p[k].attempts[i].actual = e.target.value; p[k].attempts[i].manual = true; })}
                                        className={`${input} mb-2 text-center text-2xl font-bold ${changed ? 'text-brand-text' : ''}`} />
                                    <PlateStrip kg={parseKg(shown)} bar={plan.meta.barKg} collars={plan.meta.collarsKg} compact />
                                    {!ro && (
                                        <div className="mt-3 space-y-2">
                                            <div className="grid grid-cols-2 gap-2">
                                                <button type="button" onClick={() => mark(k, i, 'good')}
                                                    className={`flex items-center justify-center gap-1.5 rounded-lg py-2.5 text-t-sm font-bold ${st === 'good' ? 'bg-success text-white' : 'bg-[var(--fill-muted)] text-ink hover:bg-success-quiet'}`}>
                                                    <Check size={16} /> Válido
                                                </button>
                                                <button type="button" onClick={() => mark(k, i, 'nogood')}
                                                    className={`flex items-center justify-center gap-1.5 rounded-lg py-2.5 text-t-sm font-bold ${st === 'nogood' ? 'bg-danger text-white' : 'bg-[var(--fill-muted)] text-ink hover:bg-danger-quiet'}`}>
                                                    <CircleSlash size={16} /> Nulo
                                                </button>
                                            </div>
                                            {st === 'good' && i < 2 && (
                                                <div className="grid grid-cols-3 gap-1.5">
                                                    {([['easy', 'Excelente'], ['ok', 'Medio'], ['hard', 'Malo']] as const).map(([f, t]) => (
                                                        <button key={f} type="button" onClick={() => mark(k, i, 'good', f)}
                                                            className={`rounded-md py-1.5 text-t-2xs font-semibold ${a.feel === f ? 'bg-ink text-surface-canvas' : 'bg-[var(--fill-muted)] text-ink-muted'}`}>
                                                            {t}
                                                        </button>
                                                    ))}
                                                </div>
                                            )}
                                            {st !== 'pending' && (
                                                <button type="button" onClick={() => reset(k, i)} className="w-full text-center text-t-2xs text-ink-subtle hover:text-ink">Deshacer</button>
                                            )}
                                        </div>
                                    )}
                                    {ro && st !== 'pending' && (
                                        <p className={`mt-2 text-center text-t-sm font-bold ${st === 'good' ? 'text-success' : 'text-danger-text'}`}>{st === 'good' ? 'Válido' : 'Nulo'}</p>
                                    )}
                                </div>
                            );
                        })}
                    </div>
                    {plan[k].cues && <p className="mt-3 text-t-sm text-ink-muted"><span className="font-semibold text-ink">Claves:</span> {plan[k].cues}</p>}
                </Section>
            ))}

            {!ro && onSaveResult && (
                <div className={`${card} flex flex-col items-start justify-between gap-3 md:flex-row md:items-center`}>
                    <p className="text-t-sm text-ink-muted">Al terminar, vuelca las mejores marcas, el total y los DOTS al resultado de la competición.</p>
                    <button type="button" onClick={sendResult} disabled={sending || made === 0}
                        className="flex shrink-0 items-center gap-2 rounded-xl bg-brand px-4 py-2.5 text-t-sm font-semibold text-brand-ink hover:bg-brand-hover disabled:opacity-40">
                        {sending ? <Loader size={15} className="animate-spin" /> : <Trophy size={15} />} Guardar como resultado
                    </button>
                </div>
            )}
        </>
    );
}

function MiniStat({ l, v, strong }: { l: string; v: string; strong?: boolean }) {
    return (
        <div className={`rounded-xl px-3 py-2 ${strong ? 'bg-brand/10' : 'bg-surface-sunken'}`}>
            <p className="text-t-2xs font-semibold text-ink-subtle">{l}</p>
            <p className={`tabular-nums font-bold text-ink ${strong ? 'text-xl' : 'text-base'}`}>{v}</p>
        </div>
    );
}
