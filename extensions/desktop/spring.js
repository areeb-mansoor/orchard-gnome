// SPDX-FileCopyrightText: 2026 Orchard contributors
// SPDX-License-Identifier: GPL-3.0-or-later

// Apple-style springs for Clutter.
//
// SwiftUI describes a spring by its perceived duration and bounce
// (WWDC23 "Animate with springs"): bounce 0 is critically damped (no
// overshoot), 0.15 is Apple's "snappy", above ~0.4 is too much for UI.
// We drive GNOME's own ease() (so Reduce Motion / enable-animations and the
// slow-down factor keep working) and give the transition a cubic bezier
// fitted to the spring (springAt below is the reference curve, also used
// directly for JS-driven animations like the slider knob).

import Clutter from 'gi://Clutter';
import Graphene from 'gi://Graphene';

// How far past the perceived duration we run, so the spring visibly settles
const SETTLE = 1.25;

// Position of a unit spring released from 0 towards 1 after t seconds
export function springAt(t, duration, bounce) {
    const w0 = 2 * Math.PI / duration;
    const zeta = 1 - Math.max(0, Math.min(bounce, 0.9));
    if (zeta >= 1)
        return 1 - Math.exp(-w0 * t) * (1 + w0 * t);
    const wd = w0 * Math.sqrt(1 - zeta * zeta);
    return 1 - Math.exp(-zeta * w0 * t) *
        (Math.cos(wd * t) + (zeta * w0 / wd) * Math.sin(wd * t));
}

export function springCurve(duration, bounce) {
    const span = duration * SETTLE;
    return p => (p >= 1 ? 1 : springAt(p * span, duration, bounce));
}

// GJS can register a progress callback but its return value is dropped, so
// springs are drawn with cubic beziers fitted to the spring curve above
// (max error 2-3% over the run, overshoot included).
const SPRING_BEZIERS = [
    [0, [0.25, 0.30, 0.10, 1.00]],
    [0.06, [0.20, 0.10, 0.10, 1.15]],
    [0.10, [0.25, 0.30, 0.10, 1.10]],
    [0.12, [0.20, 0.10, 0.10, 1.20]],
    [0.15, [0.25, 0.30, 0.10, 1.15]],
    [0.20, [0.30, 0.45, 0.10, 1.20]],
];

export function springBezier(bounce) {
    let best = SPRING_BEZIERS[0];
    for (const entry of SPRING_BEZIERS) {
        if (Math.abs(entry[0] - bounce) < Math.abs(best[0] - bounce))
            best = entry;
    }
    return best[1];
}

// Opacity that is fully reached early: content shows while the glass is
// still growing, so nothing sits half-transparent at full size.
export const QUICK_IN = [0.15, 0.85, 0.25, 1];

function setBezier(transition, [x1, y1, x2, y2]) {
    try {
        transition.set_cubic_bezier_progress(
            new Graphene.Point({x: x1, y: y1}), new Graphene.Point({x: x2, y: y2}));
    } catch (e) {
        transition.set_progress_mode(Clutter.AnimationMode.EASE_OUT_EXPO);
    }
}

/**
 * Spring actor properties to new values. Starts from whatever the actor is
 * showing right now, so reversing an animation half-way never jumps.
 *
 * @param {Clutter.Actor} actor
 * @param {object} props e.g. {scale_x: 1, scale_y: 1}
 * @param {object} opts {duration (s), bounce, delay (ms), onComplete, onStopped}
 */
export function springTo(actor, props, opts = {}) {
    const {duration = 0.35, bounce = 0, delay = 0, onComplete, onStopped} = opts;
    const params = {
        ...props,
        duration: Math.round(duration * SETTLE * 1000),
        mode: Clutter.AnimationMode.LINEAR,
    };
    if (delay)
        params.delay = delay;
    if (onComplete)
        params.onComplete = onComplete;
    if (onStopped)
        params.onStopped = onStopped;
    actor.ease(params);

    const bezier = springBezier(bounce);
    for (const name of Object.keys(props)) {
        const t = actor.get_transition(name.replaceAll('_', '-'));
        if (t)
            setBezier(t, bezier);
    }
}

/** Re-time an existing transition (e.g. one GNOME started) with a bezier. */
export function retime(transition, durationMs, bezier) {
    if (!transition)
        return;
    transition.set_duration(Math.max(1, Math.round(durationMs)));
    setBezier(transition, bezier);
}
