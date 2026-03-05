/**
 * formulas.js — Fractal Formula Registry
 * 
 * Contains built-in fractal iteration formulas and a dynamic registration system.
 * 
 * Each formula follows the signature:
 *   (zRe, zIm, cRe, cIm, params) => [newZRe, newZIm]
 * 
 * Where params = { d, p, prevZRe, prevZIm, ... }
 * 
 * The formula registry allows adding new formulas at runtime via addFormula(),
 * enabling experimentation without modifying the core renderer.
 */

// ─── Built-in Fractal Formulas ───────────────────────────────

const fractalFormulas = {};

// Formula metadata for UI display
const formulaInfo = {};

/**
 * Multibrot Set: z(n+1) = z(n)^d + c
 * 
 * Generalization of the Mandelbrot set to arbitrary exponents.
 * d=2 gives the classic Mandelbrot set.
 * Higher d values create d-fold symmetric fractals.
 */
fractalFormulas.multibrot = function (zr, zi, cr, ci, params) {
    const d = params.d || 2;

    if (d === 2) {
        // Fast path: z² + c
        return [zr * zr - zi * zi + cr, 2 * zr * zi + ci];
    }
    if (d === 3) {
        // Fast path: z³ + c
        const zr2 = zr * zr;
        const zi2 = zi * zi;
        return [
            zr * zr2 - 3 * zr * zi2 + cr,
            3 * zr2 * zi - zi * zi2 + ci
        ];
    }

    // General case: z^d + c via polar coordinates
    const r = Math.sqrt(zr * zr + zi * zi);
    if (r === 0) return [cr, ci];
    const theta = Math.atan2(zi, zr);
    const rn = Math.pow(r, d);
    const nTheta = d * theta;
    return [rn * Math.cos(nTheta) + cr, rn * Math.sin(nTheta) + ci];
};

formulaInfo.multibrot = {
    name: 'Multibrot',
    description: 'z^d + c — Generalized Mandelbrot',
    usesD: true,
    usesP: false,
    defaultMode: 'mandelbrot',
    defaultCenter: [-0.5, 0],
    defaultZoom: 0.3
};

/**
 * Julia Set: z(n+1) = z(n)² + c
 * 
 * Uses a fixed c parameter and varies the initial z value (pixel coordinate).
 * Produces infinitely varied shapes depending on c.
 */
fractalFormulas.julia = function (zr, zi, cr, ci, params) {
    return [zr * zr - zi * zi + cr, 2 * zr * zi + ci];
};

formulaInfo.julia = {
    name: 'Julia Set',
    description: 'z² + c — Classic Julia set',
    usesD: false,
    usesP: false,
    defaultMode: 'julia',
    defaultCenter: [0, 0],
    defaultZoom: 0.35,
    defaultC: [-0.7269, 0.1889]
};

/**
 * Burning Ship: z(n+1) = (|Re(z)| + i|Im(z)|)² + c
 * 
 * Takes absolute values of real and imaginary parts before squaring.
 * Creates a fractal resembling a burning ship, discovered in 1992.
 */
fractalFormulas.burningShip = function (zr, zi, cr, ci, params) {
    const azr = Math.abs(zr);
    const azi = Math.abs(zi);
    return [azr * azr - azi * azi + cr, 2 * azr * azi + ci];
};

formulaInfo.burningShip = {
    name: 'Burning Ship',
    description: '(|Re(z)| + i|Im(z)|)² + c',
    usesD: false,
    usesP: false,
    defaultMode: 'mandelbrot',
    defaultCenter: [-0.4, -0.5],
    defaultZoom: 0.25
};

/**
 * Phoenix Fractal: z(n+1) = z(n)² + c + p·z(n−1)
 * 
 * A fractal that uses the previous iteration value, creating
 * feathery, phoenix-like patterns. Discovered by Shigehiro Ushiki.
 */
fractalFormulas.phoenix = function (zr, zi, cr, ci, params) {
    const p = params.p || 0;
    const prevZr = params.prevZRe || 0;
    const prevZi = params.prevZIm || 0;
    return [
        zr * zr - zi * zi + cr + p * prevZr,
        2 * zr * zi + ci + p * prevZi
    ];
};

formulaInfo.phoenix = {
    name: 'Phoenix',
    description: 'z² + c + p·z(n−1)',
    usesD: false,
    usesP: true,
    defaultMode: 'julia',
    defaultCenter: [0, 0],
    defaultZoom: 0.35,
    defaultC: [0.5667, 0],
    defaultP: -0.5
};

/**
 * Tricorn (Mandelbar): z(n+1) = conj(z(n))² + c
 * 
 * Uses the complex conjugate before squaring.
 * Creates a three-cornered fractal.
 */
fractalFormulas.tricorn = function (zr, zi, cr, ci, params) {
    // conj(z) = (zr, -zi), then square
    return [zr * zr - zi * zi + cr, -2 * zr * zi + ci];
};

formulaInfo.tricorn = {
    name: 'Tricorn',
    description: 'conj(z)² + c — Mandelbar set',
    usesD: false,
    usesP: false,
    defaultMode: 'mandelbrot',
    defaultCenter: [0, 0],
    defaultZoom: 0.3
};

/**
 * Celtic Mandelbrot: z(n+1) = |Re(z²)| + i·Im(z²) + c
 * 
 * Takes the absolute value of only the real part after squaring.
 */
fractalFormulas.celtic = function (zr, zi, cr, ci, params) {
    return [
        Math.abs(zr * zr - zi * zi) + cr,
        2 * zr * zi + ci
    ];
};

formulaInfo.celtic = {
    name: 'Celtic',
    description: '|Re(z²)| + i·Im(z²) + c',
    usesD: false,
    usesP: false,
    defaultMode: 'mandelbrot',
    defaultCenter: [0, 0],
    defaultZoom: 0.3
};


// ─── Registry API ────────────────────────────────────────────

/**
 * Register a new fractal formula at runtime.
 * @param {string} name — unique identifier
 * @param {Function} fn — iteration function (zr, zi, cr, ci, params) => [newZr, newZi]
 * @param {Object} info — optional metadata { name, description, usesD, usesP, defaultMode }
 */
export function addFormula(name, fn, info = {}) {
    const key = name.toLowerCase().replace(/\s+/g, '_');
    fractalFormulas[key] = fn;
    formulaInfo[key] = {
        name: info.name || name,
        description: info.description || 'Custom formula',
        usesD: info.usesD || false,
        usesP: info.usesP || false,
        defaultMode: info.defaultMode || 'julia',
        defaultCenter: info.defaultCenter || [0, 0],
        defaultZoom: info.defaultZoom || 0.35,
        ...(info.defaultC && { defaultC: info.defaultC }),
        ...(info.defaultP !== undefined && { defaultP: info.defaultP })
    };
    return key;
}

/**
 * Get a formula function by name.
 */
export function getFormula(name) {
    return fractalFormulas[name];
}

/**
 * Get all registered formula names.
 */
export function getFormulaNames() {
    return Object.keys(fractalFormulas);
}

/**
 * Get metadata for a formula.
 */
export function getFormulaInfo(name) {
    return formulaInfo[name] || null;
}

/**
 * Remove a formula from the registry.
 */
export function removeFormula(name) {
    delete fractalFormulas[name];
    delete formulaInfo[name];
}
