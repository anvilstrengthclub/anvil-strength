import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { UserProfile } from '../../../hooks/useUser';
import { competitionsService, type CompetitionAssignment } from '../../../services/competitionsService';
import { gamePlanService } from '../../../services/gamePlanService';
import { MeetPlanEditor } from '../../meet/MeetPlanEditor';
import { Trophy, Calendar, MapPin, Medal, Clock, AlertCircle, Swords } from 'lucide-react';
import { getDaysRemaining, formatDateRange } from '../../../utils/dateUtils';
import { LoadingSpinner } from '../../../components/ui/LoadingSpinner';
import { LiveCountdown, getCompetitionColorClass } from '../../../components/ui/CompetitionCountdown';

interface AthleteCompetitionsViewProps {
    user: UserProfile;
}

export function AthleteCompetitionsView({ user }: AthleteCompetitionsViewProps) {
    const { data: competitions, isLoading, isError } = useQuery({
        queryKey: ['athlete-competitions', user.id],
        queryFn: () => competitionsService.getAthleteCompetitions(user.id)
    });

    // Meet plans que el entrenador ha preparado (solo lectura para el atleta).
    const { data: meetPlans = [] } = useQuery({
        queryKey: ['meet-plans', user.id],
        queryFn: () => gamePlanService.getByAthlete(user.id).catch(() => []),
    });
    const withPlan = new Set(meetPlans.map(p => p.competition_id));
    const [openPlan, setOpenPlan] = useState<CompetitionAssignment | null>(null);

    const planButton = (comp: CompetitionAssignment) => withPlan.has(comp.id) ? (
        <button
            onClick={() => setOpenPlan(comp)}
            className="mt-3 inline-flex items-center gap-2 rounded-xl bg-ink px-4 py-2 text-sm font-semibold text-surface-canvas hover:opacity-90"
        >
            <Swords size={16} /> Ver meet plan
        </button>
    ) : null;

    if (openPlan) {
        return <MeetPlanEditor competition={openPlan} athlete={user} onClose={() => setOpenPlan(null)} />;
    }

    if (isLoading) return <LoadingSpinner message="Cargando competiciones..." />;

    if (isError) {
        return (
            <div className="flex flex-col items-center justify-center p-12 text-center space-y-4">
                <div className="w-16 h-16 bg-danger-quiet rounded-full flex items-center justify-center text-brand-text">
                    <AlertCircle size={32} />
                </div>
                <h3 className="text-xl font-bold text-ink">Error al cargar</h3>
                <p className="text-ink-muted max-w-md">
                    No pudimos obtener tu lista de competiciones. Por favor, intenta de nuevo más tarde.
                </p>
            </div>
        );
    }

    if (!competitions || competitions.length === 0) {
        return (
            <div className="flex flex-col items-center justify-center p-12 text-center space-y-6 max-w-lg mx-auto mt-12 bg-surface-sunken border border-subtle rounded-card">
                <div className="w-24 h-24 bg-brand/10 rounded-full flex items-center justify-center text-brand-text mb-4">
                    <Trophy size={48} />
                </div>
                <h3 className="text-2xl font-semibold text-ink tracking-tight">Sin Competiciones</h3>
                <p className="text-ink-muted text-lg leading-relaxed">
                    Aún no tienes competiciones asignadas. Tu entrenador te asignará una cuando sea el momento.
                </p>
            </div>
        );
    }

    // Split competitions into Upcoming and Past
    const today = new Date().toISOString().split('T')[0];

    // Upcoming: Date >= Today OR EndDate >= Today
    const upcoming = competitions.filter(c => {
        if (c.end_date) return c.end_date >= today;
        return c.date >= today;
    }).sort((a, b) => new Date(a.date).getTime() - new Date(b.date).getTime());

    // Past: Date < Today AND (No EndDate OR EndDate < Today)
    const past = competitions.filter(c => {
        if (c.end_date) return c.end_date < today;
        return c.date < today;
    }).sort((a, b) => new Date(b.date).getTime() - new Date(a.date).getTime());

    return (
        <div className="max-w-5xl mx-auto p-4 md:p-8 space-y-12">
            <header>
                <h1 className="text-3xl md:text-5xl font-semibold tracking-tight mb-2 text-ink flex items-center gap-4">
                    <Trophy className="text-brand-text" size={40} />
                    Mis Competiciones
                </h1>
                <p className="text-ink-muted text-lg">Visualiza tus próximos objetivos y tu historial competitivo.</p>
            </header>

            {/* Upcoming Competitions */}
            {upcoming.length > 0 && (
                <section className="space-y-6">
                    <h2 className="text-xs font-semibold text-brand-text border-l-2 border-brand pl-3">
                        Próximos Eventos
                    </h2>
                    <div className="grid grid-cols-1 gap-6">
                        {upcoming.map((comp) => {
                            const daysRemaining = getDaysRemaining(comp.date);
                            return (
                                <div key={comp.id} className="relative group">
                                    <div className="absolute inset-0 bg-gradient-to-r from-brand/20 to-transparent opacity-0 group-hover:opacity-100 transition-opacity rounded-card -z-10 blur-xl"></div>
                                    <div className={`${getCompetitionColorClass(comp.level)} rounded-card p-6 md:p-8 flex flex-col md:flex-row gap-6 md:items-center justify-between transition-[box-shadow,transform] hover:scale-[1.01] hover:shadow-overlay`}>
                                        <div className="space-y-4">
                                            <div className="flex flex-wrap items-center gap-3">
                                                <span className="bg-[var(--fill-strong)] backdrop-blur-sm text-ink text-xs font-semibold px-3 py-1 rounded">
                                                    Próximamente
                                                </span>
                                                {comp.level && (
                                                    <span className="bg-black/20 backdrop-blur-sm text-ink text-xs font-bold px-3 py-1 rounded border border-line">
                                                        {comp.level}
                                                    </span>
                                                )}
                                            </div>
                                            <div>
                                                <h3 className="text-2xl md:text-3xl font-semibold text-ink tracking-tight mb-2">
                                                    {comp.name}
                                                </h3>
                                                <div className="flex flex-col md:flex-row md:items-center gap-3 md:gap-6 text-ink">
                                                    <div className="flex items-center gap-2">
                                                        <Calendar size={18} className="text-ink" />
                                                        <span className="font-semibold">
                                                            {comp.end_date ? (
                                                                formatDateRange(new Date(comp.date + 'T00:00:00'), new Date(comp.end_date + 'T00:00:00'))
                                                            ) : (
                                                                new Date(comp.date + 'T00:00:00').toLocaleDateString('es-ES', {
                                                                    weekday: 'long',
                                                                    year: 'numeric',
                                                                    month: 'long',
                                                                    day: 'numeric'
                                                                })
                                                            )}
                                                        </span>
                                                    </div>
                                                    {comp.location && (
                                                        <div className="flex items-center gap-2">
                                                            <MapPin size={18} className="text-ink" />
                                                            <span className="font-semibold">{comp.location}</span>
                                                        </div>
                                                    )}
                                                </div>
                                                {planButton(comp)}
                                            </div>
                                        </div>

                                        <div className="bg-black/10 backdrop-blur-sm p-4 rounded-2xl border border-subtle flex flex-col items-center justify-center min-w-[220px]">
                                            <LiveCountdown targetDate={comp.date} />
                                            {daysRemaining <= 0 && comp.end_date && getDaysRemaining(comp.end_date) >= 0 && (
                                                <div className="text-xs font-bold text-success mt-3 flex items-center justify-center gap-1.5 bg-success-quiet px-3 py-1 rounded-full border border-green-500/30">
                                                    <Clock size={12} />
                                                    En Curso
                                                </div>
                                            )}
                                        </div>
                                    </div>
                                </div>
                            );
                        })}
                    </div>
                </section>
            )}

            {/* Past Competitions */}
            {past.length > 0 && (
                <section className="space-y-6">
                    <h2 className="text-xs font-semibold text-ink-subtle border-l-2 border-[var(--border-strong)] pl-3">
                        Historial
                    </h2>
                    <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                        {past.map((comp) => (
                            <div key={comp.id} className="bg-surface-sunken border border-subtle rounded-2xl p-6 flex items-start gap-4 hover:bg-surface-sunken transition-colors">
                                <div className="mt-1 bg-surface-raised/50 p-3 rounded-xl text-ink-subtle">
                                    <Medal size={24} />
                                </div>
                                <div className="space-y-2">
                                    <h3 className="text-lg font-bold text-ink tracking-tight">
                                        {comp.name}
                                    </h3>
                                    <div className="space-y-1 text-sm text-ink-subtle">
                                        <div className="flex items-center gap-2">
                                            <Calendar size={14} />
                                            <span>
                                                {new Date(comp.date + 'T00:00:00').toLocaleDateString('es-ES', {
                                                    year: 'numeric',
                                                    month: 'long',
                                                    day: 'numeric'
                                                })}
                                            </span>
                                        </div>
                                        {comp.location && (
                                            <div className="flex items-center gap-2">
                                                <MapPin size={14} />
                                                <span>{comp.location}</span>
                                            </div>
                                        )}
                                    </div>
                                    <div className="pt-2">
                                        <span className="text-xs font-bold text-ink-subtle bg-[var(--fill-muted)] px-2 py-1 rounded">
                                            Finalizado
                                        </span>
                                    </div>
                                    {planButton(comp)}
                                </div>
                            </div>
                        ))}
                    </div>
                </section>
            )}
        </div>
    );
}
