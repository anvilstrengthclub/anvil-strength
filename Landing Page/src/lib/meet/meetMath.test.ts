import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
    parseKg, roundTo, generateAttempts, generateWarmups, plateLoad, plateText,
    glPoints, dotsPoints, suggestNext, classLimit, defaultTimeline, peakingTemplate, weekStart,
} from './meetMath.ts';

test('parseKg lee comas, rangos y vacíos', () => {
    assert.equal(parseKg('232,5'), 232.5);
    assert.equal(parseKg('232.5-235'), 232.5);
    assert.equal(parseKg(''), null);
    assert.equal(parseKg('abc'), null);
    assert.equal(parseKg(0), null);
});

test('roundTo respeta el modo y el escalón', () => {
    assert.equal(roundTo(201.2, 2.5), 200);
    assert.equal(roundTo(201.3, 2.5), 202.5);
    assert.equal(roundTo(204.9, 2.5, 'down'), 202.5);
    assert.equal(roundTo(205, 2.5, 'down'), 205);
    assert.equal(roundTo(200.1, 2.5, 'up'), 202.5);
    assert.equal(roundTo(200.3, 0.5), 200.5);
});

test('generateAttempts: crecientes, múltiplos de 2.5 y alternativas coherentes', () => {
    for (const s of ['conservadora', 'estandar', 'agresiva'] as const) {
        const g = generateAttempts(250, s)!;
        assert.ok(g.kg[0] < g.kg[1] && g.kg[1] < g.kg[2], s);
        for (const k of g.kg) assert.equal(k % 2.5, 0);
        assert.ok(g.alt1.down < g.kg[0] && g.alt1.up > g.kg[0]);
        assert.ok(g.alt2.down > g.kg[0] && g.alt2.up > g.kg[1]);
        assert.ok(g.alt3.down > g.kg[1] && g.alt3.up > g.kg[2]);
    }
    const std = generateAttempts(250, 'estandar')!;
    assert.deepEqual(std.kg, [227.5, 240, 252.5]);
    assert.equal(generateAttempts(0, 'estandar'), null);
});

test('generateWarmups: escalera creciente por debajo del opener', () => {
    const w = generateWarmups('squat', 230);
    assert.equal(w[0].kg, 20);
    for (let i = 1; i < w.length; i++) assert.ok(w[i].kg > w[i - 1].kg);
    assert.ok(w[w.length - 1].kg < 230);
    assert.ok(w[w.length - 1].kg >= 230 * 0.88);
    assert.equal(w[w.length - 1].when, "-6'");
    const dl = generateWarmups('deadlift', 280);
    assert.ok(dl[0].kg > 20, 'el peso muerto no arranca con barra vacía');
    assert.deepEqual(generateWarmups('bench', 15), []);
});

test('plateLoad: 250 con barra y cierres IPF', () => {
    const l = plateLoad(250)!;
    assert.equal(l.remainder, 0);
    assert.equal(plateText(l), '4×25 + 10 + 2.5');
    assert.equal(plateText(plateLoad(25)), 'Barra + cierres');
    assert.equal(plateText(plateLoad(103.5)), '25 + 10 + 2.5 + 1.25 + 0.5'); // récord a 0.5
    assert.equal(plateLoad(102.75)!.remainder, 0.25); // no cuadra: se avisa
});

test('GL y DOTS dan valores del orden esperado', () => {
    const gl = glPoints(700, 93, 'male')!;
    assert.ok(gl > 90 && gl < 100, String(gl));
    const dots = dotsPoints(700, 93, 'male')!;
    assert.ok(dots > 440 && dots < 470, String(dots));
    const glW = glPoints(450, 63, 'female')!;
    assert.ok(glW > 90 && glW < 105, String(glW));
    assert.equal(glPoints(0, 93, 'male'), null);
});

test('suggestNext según el resultado del intento anterior', () => {
    const planned = { main: 240, up: 245, down: 235 };
    assert.equal(suggestNext(227.5, 'nogood', undefined, planned), 227.5);
    assert.equal(suggestNext(227.5, 'good', 'easy', planned), 245);
    assert.equal(suggestNext(227.5, 'good', 'ok', planned), 240);
    assert.equal(suggestNext(227.5, 'good', 'hard', planned), 235);
    // Nunca proponer bajar tras un válido.
    assert.equal(suggestNext(240, 'good', 'hard', { main: 240, up: null, down: 235 }), 242.5);
});

test('classLimit y cronograma', () => {
    assert.equal(classLimit('-93'), 93);
    assert.equal(classLimit('-93kg'), 93);
    assert.equal(classLimit('+120'), null);
    const t = defaultTimeline('08:00', '10:00');
    assert.equal(t.find(x => x.label.startsWith('Pesaje'))!.time, '08:00');
    assert.equal(t.find(x => x.label.startsWith('Inicio'))!.time, '10:00');
    const t2 = defaultTimeline('', '10:00');
    assert.equal(t2.find(x => x.label.startsWith('Pesaje'))!.time, '08:00');
});

test('peakingTemplate y semanas', () => {
    const p = peakingTemplate({ squat: 220, bench: 140, deadlift: 260 }, { squat: 232.5, bench: 147.5, deadlift: 275 });
    assert.equal(p.length, 5);
    assert.equal(p[2].squat, '220');
    assert.equal(p[1].deadlift, '275');
    const monday = weekStart('2026-12-12', 0)!; // sábado
    assert.equal(monday.getDay(), 1);
    assert.equal(monday.getDate(), 7);
});
