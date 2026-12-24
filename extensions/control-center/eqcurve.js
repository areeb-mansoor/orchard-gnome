// SPDX-FileCopyrightText: 2026 Orchard contributors
// SPDX-License-Identifier: GPL-3.0-or-later

// The equalizer's numbers: bands, presets, and what a setting does to the sound.
// No GNOME imports, so it can be tested outside the shell.
// Bands, Q and control names match extras/equalizer/orchard-equalizer.conf.

export const BANDS = [32, 64, 125, 250, 500, 1000, 2000, 4000, 8000, 16000];
export const BAND_LABELS = ['32', '64', '125', '250', '500', '1K', '2K', '4K', '8K', '16K'];
export const MAX_GAIN = 12;     // dB, up or down
const Q = 1.41;                 // one octave wide
const RATE = 48000;

export const PRESETS = {
    flat: {name: 'Flat', gains: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0]},
    bass: {name: 'Bass', gains: [6, 5, 4, 2, 0, 0, 0, 0, 0, 0]},
    vocal: {name: 'Vocal', gains: [-3, -2, -1, 0, 2, 4, 4, 3, 1, 0]},
    treble: {name: 'Treble', gains: [0, 0, 0, 0, 0, 0, 1, 3, 5, 6]},
    loudness: {name: 'Loud', gains: [6, 4, 1, 0, -1, -1, 0, 1, 4, 5]},
};

/// Ten finite numbers within the limits, whatever was stored.
export function cleanGains(gains) {
    return BANDS.map((_f, i) => {
        const g = Number(gains?.[i]);
        return Number.isFinite(g) ? Math.max(-MAX_GAIN, Math.min(MAX_GAIN, g)) : 0;
    });
}

/// The preset with exactly these gains, or 'custom'.
export function presetOf(gains) {
    return Object.keys(PRESETS).find(id =>
        PRESETS[id].gains.every((g, i) => Math.abs(g - gains[i]) < 0.05)) ?? 'custom';
}

// Loudness change of one band at frequency f, in dB (the standard peaking filter
// PipeWire's bq_peaking uses)
function bandAt(freq, gain, f) {
    if (!gain)
        return 0;
    const a = 10 ** (gain / 40);
    const w0 = 2 * Math.PI * freq / RATE, w = 2 * Math.PI * f / RATE;
    const alpha = Math.sin(w0) / (2 * Q), c0 = -2 * Math.cos(w0);
    const power = (b0, b1, b2) => {
        const re = b0 + b1 * Math.cos(w) + b2 * Math.cos(2 * w);
        const im = b1 * Math.sin(w) + b2 * Math.sin(2 * w);
        return re * re + im * im;
    };
    return 10 * Math.log10(power(1 + alpha * a, c0, 1 - alpha * a) / power(1 + alpha / a, c0, 1 - alpha / a));
}

export function responseAt(gains, f) {
    return BANDS.reduce((sum, freq, i) => sum + bandAt(freq, gains[i], f), 0);
}

/// How far everything has to be turned down so that no frequency ends up louder
/// than it came in. Neighbouring bands overlap, so this is the top of the whole
/// curve, not just the largest slider.
export function headroom(gains) {
    let top = Math.max(0, ...BANDS.map(f => responseAt(gains, f)));     // the peaks are sharp near 16 kHz
    for (let f = 20; f <= 20000; f *= 2 ** (1 / 12))
        top = Math.max(top, responseAt(gains, f));
    return top > 0 ? top + 0.1 : 0;     // the search steps past the exact peak by up to 0.08 dB
}

/// The controls as pw-cli wants them: pw-cli set-param <node> Props <this>
export function controls(gains, on) {
    const g = on ? cleanGains(gains) : PRESETS.flat.gains;
    const mult = 10 ** (-headroom(g) / 20);
    const list = [`"pre:Mult" ${mult.toFixed(5)}`, ...g.map((v, i) => `"band_${i + 1}:Gain" ${v.toFixed(2)}`)];
    return `{ params = [ ${list.join(' ')} ] }`;
}
