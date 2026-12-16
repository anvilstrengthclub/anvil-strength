import type { CompetitionAssignment } from '../../services/competitionsService';
import type { MeetPlanData } from '../../services/gamePlanService';
import { LIFT_KEYS, LIFT_LABEL, parseKg, plateLoad, plateText, glPoints, dotsPoints, classLimit, fmtKg } from '../../lib/meet/meetMath';

/**
 * Hoja imprimible del meet plan: la que lleva el handler en la mano.
 * Solo existe al imprimir (`#gameplan-print`, ver index.css): el resto de
 * la app se oculta y esto se pinta en blanco y negro, tabla por movimiento.
 */
export function MeetPlanPrint({ plan, notes, athleteName, competition }: {
    plan: MeetPlanData;
    notes: string;
    athleteName: string;
    competition: CompetitionAssignment;
}) {
    const { meta } = plan;
    const total3 = LIFT_KEYS.reduce((s, k) => s + (parseKg(plan[k].attempts[2].kg) ?? 0), 0);
    const bw = parseKg(meta.bodyweightActual) ?? parseKg(meta.bodyweightTarget) ?? classLimit(meta.weightClass);
    const metaRows: [string, string][] = ([
        ['Federación', meta.federation],
        ['Categoría', [meta.weightClass && `${meta.weightClass} kg`, meta.ageClass].filter(Boolean).join(' · ')],
        ['Peso previsto', meta.bodyweightTarget && `${meta.bodyweightTarget} kg`],
        ['Pesaje', meta.weighInTime],
        ['Inicio', meta.startTime],
        ['Sesión / flight', [meta.session, meta.flight && `Flight ${meta.flight}`, meta.lot && `Lote ${meta.lot}`].filter(Boolean).join(' · ')],
        ['Handler', meta.handler],
    ] as [string, string][]).filter(([, v]) => v);

    const cell = { border: '1px solid #999', padding: '4px 6px' } as const;

    return (
        <div id="gameplan-print" className="hidden" style={{ fontFamily: 'Arial, Helvetica, sans-serif', fontSize: 11, color: '#000', background: '#fff', padding: 8 }}>
            <div style={{ borderBottom: '3px solid #000', paddingBottom: 6, marginBottom: 10, display: 'flex', justifyContent: 'space-between', alignItems: 'flex-end' }}>
                <div>
                    <div style={{ fontSize: 10, fontWeight: 700, letterSpacing: 1 }}>ANVIL STRENGTH · MEET PLAN</div>
                    <div style={{ fontSize: 22, fontWeight: 700 }}>{athleteName}</div>
                </div>
                <div style={{ textAlign: 'right', fontWeight: 700 }}>
                    <div>{competition.name}</div>
                    <div>{new Date(competition.date + 'T00:00:00').toLocaleDateString('es-ES', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' })}</div>
                    {competition.location && <div style={{ fontWeight: 400 }}>{competition.location}</div>}
                </div>
            </div>

            {metaRows.length > 0 && (
                <div style={{ display: 'flex', flexWrap: 'wrap', gap: '4px 18px', marginBottom: 10 }}>
                    {metaRows.map(([k, v]) => <span key={k}><b>{k}:</b> {v}</span>)}
                </div>
            )}

            {LIFT_KEYS.map(k => {
                const lift = plan[k];
                if (!lift.attempts.some(a => a.kg) && lift.warmups.length === 0) return null;
                return (
                    <div key={k} style={{ marginBottom: 10, pageBreakInside: 'avoid' }}>
                        <div style={{ fontSize: 14, fontWeight: 700, borderBottom: '2px solid #000', marginBottom: 4 }}>
                            {LIFT_LABEL[k]}
                            {(lift.rack || lift.safety) && <span style={{ fontSize: 11, fontWeight: 400 }}> — Rack {lift.rack || '—'} · {lift.safety || '—'}</span>}
                        </div>
                        <table style={{ width: '100%', borderCollapse: 'collapse', marginBottom: 4 }}>
                            <thead>
                                <tr style={{ background: '#eee', textAlign: 'left' }}>
                                    <th style={cell}>Intento</th><th style={cell}>Kg (medio)</th><th style={cell}>Si excelente</th><th style={cell}>Si malo</th>
                                    <th style={cell}>RPE</th><th style={cell}>Discos / lado</th><th style={cell}>Resultado</th><th style={cell}>Nota</th>
                                </tr>
                            </thead>
                            <tbody>
                                {lift.attempts.map((a, i) => (
                                    <tr key={i}>
                                        <td style={{ ...cell, fontWeight: 700 }}>{i + 1}º</td>
                                        <td style={{ ...cell, fontWeight: 700, fontSize: 14 }}>{a.kg || '—'}</td>
                                        <td style={cell}>{i > 0 ? a.up || '' : ''}</td>
                                        <td style={cell}>{i > 0 ? a.down || '' : ''}</td>
                                        <td style={cell}>{a.rpe}</td>
                                        <td style={cell}>{plateText(plateLoad(parseKg(a.kg) ?? 0, meta.barKg, meta.collarsKg))}</td>
                                        <td style={{ ...cell, width: 70 }}>{a.status === 'good' ? `✔ ${a.actual || a.kg}` : a.status === 'nogood' ? `✘ ${a.actual || a.kg}` : ''}</td>
                                        <td style={cell}>{a.note}</td>
                                    </tr>
                                ))}
                            </tbody>
                        </table>
                        {lift.warmups.length > 0 && (
                            <div><b>Calentamiento:</b> {lift.warmups.map(w => `${w.kg}×${w.reps}${w.when ? ` (${w.when})` : ''}`).join(' → ')}</div>
                        )}
                        {lift.cues && <div><b>Claves:</b> {lift.cues}</div>}
                        {lift.liftNote && <div><b>Notas:</b> {lift.liftNote}</div>}
                    </div>
                );
            })}

            {total3 > 0 && (
                <div style={{ marginBottom: 10, fontWeight: 700 }}>
                    Total plan: {fmtKg(total3)} kg
                    {bw ? ` · GL ${glPoints(total3, bw, meta.sex) ?? '—'} · DOTS ${dotsPoints(total3, bw, meta.sex) ?? '—'} (a ${bw} kg)` : ''}
                </div>
            )}

            <div style={{ display: 'flex', gap: 16, pageBreakInside: 'avoid' }}>
                {plan.timeline.some(t => t.label) && (
                    <div style={{ flex: 1 }}>
                        <div style={{ fontWeight: 700, borderBottom: '1px solid #000', marginBottom: 3 }}>Cronograma</div>
                        {plan.timeline.filter(t => t.label).map((t, i) => <div key={i}><b>{t.time || '··:··'}</b> {t.label}</div>)}
                    </div>
                )}
                {plan.checklist.length > 0 && (
                    <div style={{ flex: 1 }}>
                        <div style={{ fontWeight: 700, borderBottom: '1px solid #000', marginBottom: 3 }}>Checklist</div>
                        {plan.checklist.map((c, i) => <div key={i}>{c.done ? '☑' : '☐'} {c.label}</div>)}
                    </div>
                )}
            </div>

            {plan.peaking.length > 0 && (
                <div style={{ marginTop: 10, pageBreakInside: 'avoid' }}>
                    <div style={{ fontWeight: 700, borderBottom: '1px solid #000', marginBottom: 3 }}>Peaking (single más pesado)</div>
                    <table style={{ width: '100%', borderCollapse: 'collapse' }}>
                        <tbody>
                            {plan.peaking.map((w, i) => (
                                <tr key={i}>
                                    <td style={{ ...cell, fontWeight: 700 }}>{w.label}</td><td style={cell}>{w.focus}</td>
                                    <td style={cell}>SQ {w.squat}</td><td style={cell}>BP {w.bench}</td><td style={cell}>DL {w.deadlift}</td>
                                    <td style={cell}>{w.notes}</td>
                                </tr>
                            ))}
                        </tbody>
                    </table>
                </div>
            )}

            {[['Nutrición', plan.nutrition], ['Mentalidad', plan.mental], ['Notas', notes]].filter(([, v]) => v).map(([t, v]) => (
                <div key={t} style={{ marginTop: 8 }}>
                    <b>{t}:</b> <span style={{ whiteSpace: 'pre-wrap' }}>{v}</span>
                </div>
            ))}
        </div>
    );
}
