/**
 * complexMath.js — High-performance complex number operations
 * 
 * Complex numbers are represented as [re, im] arrays for maximum performance.
 * This avoids object allocation overhead in tight iteration loops.
 * 
 * Mathematical background:
 *   A complex number z = a + bi where i² = -1
 *   Operations follow standard complex arithmetic rules.
 */

// ─── Arithmetic ──────────────────────────────────────────────

/** Addition: (a + bi) + (c + di) = (a+c) + (b+d)i */
export function cAdd(a, b) {
    return [a[0] + b[0], a[1] + b[1]];
}

/** Subtraction: (a + bi) - (c + di) = (a-c) + (b-d)i */
export function cSub(a, b) {
    return [a[0] - b[0], a[1] - b[1]];
}

/** Multiplication: (a+bi)(c+di) = (ac-bd) + (ad+bc)i */
export function cMul(a, b) {
    return [
        a[0] * b[0] - a[1] * b[1],
        a[0] * b[1] + a[1] * b[0]
    ];
}

/** Division: (a+bi)/(c+di) = [(ac+bd) + (bc-ad)i] / (c²+d²) */
export function cDiv(a, b) {
    const denom = b[0] * b[0] + b[1] * b[1];
    if (denom === 0) return [Infinity, Infinity];
    return [
        (a[0] * b[0] + a[1] * b[1]) / denom,
        (a[1] * b[0] - a[0] * b[1]) / denom
    ];
}

// ─── Magnitude ───────────────────────────────────────────────

/** |z|² = re² + im²  (avoids sqrt, useful for escape-radius checks) */
export function cAbs2(z) {
    return z[0] * z[0] + z[1] * z[1];
}

/** |z| = sqrt(re² + im²) */
export function cAbs(z) {
    return Math.sqrt(z[0] * z[0] + z[1] * z[1]);
}

// ─── Conjugate ───────────────────────────────────────────────

/** Conjugate: conj(a + bi) = a - bi */
export function cConj(z) {
    return [z[0], -z[1]];
}

// ─── Power ───────────────────────────────────────────────────

/**
 * Complex power z^n using polar form.
 * z = r·e^(iθ)  ⟹  z^n = r^n · e^(i·n·θ)
 * 
 * For integer n = 2, we use the fast algebraic form:
 *   z² = (re² - im²) + 2·re·im·i
 */
export function cPow(z, n) {
    // Fast path for common exponents
    if (n === 2) {
        return [
            z[0] * z[0] - z[1] * z[1],
            2 * z[0] * z[1]
        ];
    }
    if (n === 1) return [z[0], z[1]];
    if (n === 0) return [1, 0];
    if (n === 3) {
        // z³ = z · z²
        const z2r = z[0] * z[0] - z[1] * z[1];
        const z2i = 2 * z[0] * z[1];
        return [
            z2r * z[0] - z2i * z[1],
            z2r * z[1] + z2i * z[0]
        ];
    }

    // General case via polar form
    const r = Math.sqrt(z[0] * z[0] + z[1] * z[1]);
    if (r === 0) return [0, 0];
    const theta = Math.atan2(z[1], z[0]);
    const rn = Math.pow(r, n);
    const nTheta = n * theta;
    return [rn * Math.cos(nTheta), rn * Math.sin(nTheta)];
}

/**
 * Complex power z^w where w is also complex.
 * z^w = e^(w · ln(z))
 */
export function cPowComplex(z, w) {
    const r = Math.sqrt(z[0] * z[0] + z[1] * z[1]);
    if (r === 0) return [0, 0];
    const theta = Math.atan2(z[1], z[0]);
    const lnR = Math.log(r);

    // w · ln(z) = (wr + wi·i)(lnR + θi) 
    const realPart = w[0] * lnR - w[1] * theta;
    const imagPart = w[1] * lnR + w[0] * theta;

    // e^(a + bi) = e^a · (cos(b) + i·sin(b))
    const eReal = Math.exp(realPart);
    return [eReal * Math.cos(imagPart), eReal * Math.sin(imagPart)];
}

// ─── Transcendental Functions ────────────────────────────────

/**
 * Complex exponential: e^(a+bi) = e^a · (cos(b) + i·sin(b))
 */
export function cExp(z) {
    const ea = Math.exp(z[0]);
    return [ea * Math.cos(z[1]), ea * Math.sin(z[1])];
}

/**
 * Complex sine: sin(a+bi) = sin(a)cosh(b) + i·cos(a)sinh(b)
 */
export function cSin(z) {
    return [
        Math.sin(z[0]) * Math.cosh(z[1]),
        Math.cos(z[0]) * Math.sinh(z[1])
    ];
}

/**
 * Complex cosine: cos(a+bi) = cos(a)cosh(b) - i·sin(a)sinh(b)
 */
export function cCos(z) {
    return [
        Math.cos(z[0]) * Math.cosh(z[1]),
        -Math.sin(z[0]) * Math.sinh(z[1])
    ];
}

/**
 * Complex natural logarithm: ln(z) = ln|z| + i·arg(z)
 */
export function cLog(z) {
    const r = Math.sqrt(z[0] * z[0] + z[1] * z[1]);
    return [Math.log(r), Math.atan2(z[1], z[0])];
}

/**
 * Complex absolute value (returns complex with real = |z|)
 * Useful in Burning Ship: takes |Re| and |Im| separately
 */
export function cAbsComponents(z) {
    return [Math.abs(z[0]), Math.abs(z[1])];
}

// ─── Utility ─────────────────────────────────────────────────

/** Create complex number from real and imaginary parts */
export function complex(re, im = 0) {
    return [re, im];
}

/** Scale a complex number by a real scalar */
export function cScale(z, s) {
    return [z[0] * s, z[1] * s];
}

/** Negate a complex number */
export function cNeg(z) {
    return [-z[0], -z[1]];
}
