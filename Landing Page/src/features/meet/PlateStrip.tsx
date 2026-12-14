import { plateLoad, plateText, type PlateLoad } from '../../lib/meet/meetMath';

/**
 * Los discos de UN lado de la barra, en sus colores IPF, del más pesado
 * (pegado al collarín interior) al más ligero. Para el handler y los
 * cargadores: se lee de un vistazo si la carga pedida es la correcta.
 */
export function PlateStrip({ kg, bar = 20, collars = 5, compact = false }: {
    kg: number | null;
    bar?: number;
    collars?: number;
    compact?: boolean;
}) {
    if (!kg) return null;
    const load: PlateLoad | null = plateLoad(kg, bar, collars);
    if (!load) return null;
    const h = (p: number) => {
        const base = compact ? 14 : 22;
        if (p >= 15) return base + (compact ? 8 : 14);
        if (p >= 5) return base + (compact ? 3 : 6);
        if (p >= 2.5) return base;
        return base - (compact ? 4 : 7);
    };
    return (
        <div className="flex items-center gap-2 min-w-0" title={`${plateText(load)} por lado`}>
            <div className="flex items-center shrink-0" aria-hidden>
                <span className="block h-1 w-3 rounded-l bg-ink-subtle/60" />
                {load.perSide.map((p, i) => (
                    <span
                        key={i}
                        className="block rounded-[2px] border border-black/30"
                        style={{ background: p.color, width: compact ? 5 : 7, height: h(p.kg) }}
                    />
                ))}
                <span className="block h-1.5 w-1.5 bg-ink-subtle" />
            </div>
            <span className="truncate text-t-2xs text-ink-subtle tabular-nums">
                {plateText(load)}
                {load.remainder > 0 && <span className="text-warning"> · no cuadra ({load.remainder} kg)</span>}
            </span>
        </div>
    );
}
