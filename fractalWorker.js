/**
 * fractalWorker.js — Web Worker for CPU Fractal Rendering
 * 
 * Runs in a separate thread to avoid blocking the main thread.
 * Each worker renders a tile (sub-rectangle) of the fractal.
 * 
 * Uses optimized inner loops with local variables and zero allocations.
 */

// ─── Complex Math (Inlined for Worker Isolation) ─────────────

function csquare_r(zr, zi) { return zr * zr - zi * zi; }
function csquare_i(zr, zi) { return 2 * zr * zi; }

function cpow(zr, zi, n) {
    if (n === 2) return [zr * zr - zi * zi, 2 * zr * zi];
    if (n === 3) {
        const zr2 = zr * zr, zi2 = zi * zi;
        return [zr * zr2 - 3 * zr * zi2, 3 * zr2 * zi - zi * zi2];
    }
    const r = Math.sqrt(zr * zr + zi * zi);
    if (r === 0) return [0, 0];
    const theta = Math.atan2(zi, zr);
    const rn = Math.pow(r, n);
    const nt = n * theta;
    return [rn * Math.cos(nt), rn * Math.sin(nt)];
}

// ─── Mandelbrot Interior Detection ───────────────────────────

function inMainCardioid(cr, ci) {
    const q = (cr - 0.25) * (cr - 0.25) + ci * ci;
    return q * (q + (cr - 0.25)) <= 0.25 * ci * ci;
}

function inPeriod2Bulb(cr, ci) {
    const t = cr + 1;
    return t * t + ci * ci <= 0.0625;
}

// ─── HSL to RGB ──────────────────────────────────────────────

function hslToRgb(h, s, l) {
    h = ((h % 360) + 360) % 360;
    s /= 100; l /= 100;
    const c = (1 - Math.abs(2 * l - 1)) * s;
    const x = c * (1 - Math.abs((h / 60) % 2 - 1));
    const m = l - c / 2;
    let r, g, b;
    if (h < 60)       { r = c; g = x; b = 0; }
    else if (h < 120) { r = x; g = c; b = 0; }
    else if (h < 180) { r = 0; g = c; b = x; }
    else if (h < 240) { r = 0; g = x; b = c; }
    else if (h < 300) { r = x; g = 0; b = c; }
    else              { r = c; g = 0; b = x; }
    return [(r + m) * 255 | 0, (g + m) * 255 | 0, (b + m) * 255 | 0];
}

// ─── Color Palettes ──────────────────────────────────────────

const palettes = {
    ocean(t, s) {
        t = (t + s) % 1;
        return hslToRgb(210 + t * 120, 80 + 20 * Math.sin(t * 6.283), 10 + 50 * t);
    },
    inferno(t, s) {
        t = (t + s) % 1;
        return [Math.min(255, t * 765 | 0), Math.max(0, Math.min(255, (t * 3 - 1) * 255 | 0)), Math.max(0, Math.min(255, (t * 3 - 2) * 255 | 0))];
    },
    neon(t, s) {
        t = (t + s) % 1;
        const pi2t = t * 6.283185;
        return [128 + 127 * Math.sin(pi2t) | 0, 128 + 127 * Math.sin(pi2t + 2.094) | 0, 128 + 127 * Math.sin(pi2t + 4.189) | 0];
    },
    cosmic(t, s) {
        t = (t + s) % 1;
        return hslToRgb(270 + t * 90, 70 + 30 * Math.sin(t * 3.14159), 15 + 60 * t);
    },
    rainbow(t, s) {
        t = (t + s) % 1;
        return hslToRgb(t * 360, 85, 55);
    },
    ice(t, s) {
        t = (t + s) % 1;
        return hslToRgb(190 + t * 40, 60 + 40 * (1 - t), 30 + 65 * t);
    },
    mono(t, s) {
        t = (t + s) % 1;
        const v = t * 255 | 0;
        return [v, v, v];
    }
};

// ─── Formula Functions ───────────────────────────────────────
// Each returns [newZr, newZi]. Optimized with local vars.

const formulas = {
    multibrot(zr, zi, cr, ci, d) {
        if (d === 2) return [zr * zr - zi * zi + cr, 2 * zr * zi + ci];
        if (d === 3) {
            const zr2 = zr * zr, zi2 = zi * zi;
            return [zr * zr2 - 3 * zr * zi2 + cr, 3 * zr2 * zi - zi * zi2 + ci];
        }
        const [pr, pi] = cpow(zr, zi, d);
        return [pr + cr, pi + ci];
    },
    julia(zr, zi, cr, ci) {
        return [zr * zr - zi * zi + cr, 2 * zr * zi + ci];
    },
    burningShip(zr, zi, cr, ci) {
        const azr = Math.abs(zr), azi = Math.abs(zi);
        return [azr * azr - azi * azi + cr, 2 * azr * azi + ci];
    },
    phoenix(zr, zi, cr, ci, d, p, prevZr, prevZi) {
        return [zr * zr - zi * zi + cr + p * prevZr, 2 * zr * zi + ci + p * prevZi];
    },
    tricorn(zr, zi, cr, ci) {
        return [zr * zr - zi * zi + cr, -2 * zr * zi + ci];
    },
    celtic(zr, zi, cr, ci) {
        return [Math.abs(zr * zr - zi * zi) + cr, 2 * zr * zi + ci];
    }
};

// ─── Tile Rendering ──────────────────────────────────────────

self.onmessage = function(e) {
    const {
        tileX, tileY, tileW, tileH,
        canvasW, canvasH,
        centerX, centerY, zoom,
        formulaName, mode,
        maxIter, escapeRadius,
        juliaRe, juliaIm,
        d, p, paletteShift, paletteName,
        tileId
    } = e.data;

    const escR2 = escapeRadius * escapeRadius;
    const log2 = Math.log(2);
    const aspect = canvasW / canvasH;
    const scale = 1 / (zoom * Math.min(canvasW, canvasH));
    const xScale = scale * (aspect > 1 ? 1 : aspect);
    const yScale = scale * (aspect > 1 ? 1 / aspect : 1);
    const halfW = canvasW / 2;
    const halfH = canvasH / 2;
    const isJulia = mode === 'julia';
    const isPhoenix = formulaName === 'phoenix';
    const formula = formulas[formulaName] || formulas.multibrot;
    const palette = palettes[paletteName] || palettes.ocean;
    const isMandelbrot = !isJulia && formulaName === 'multibrot' && d === 2;

    // Output buffer (RGBA)
    const buf = new Uint8ClampedArray(tileW * tileH * 4);

    for (let ty = 0; ty < tileH; ty++) {
        const py = tileY + ty;
        for (let tx = 0; tx < tileW; tx++) {
            const px = tileX + tx;

            const x0 = centerX + (px - halfW) * xScale;
            const y0 = centerY + (py - halfH) * yScale;

            let zr, zi, cr, ci;
            if (isJulia) {
                zr = x0; zi = y0; cr = juliaRe; ci = juliaIm;
            } else {
                zr = 0; zi = 0; cr = x0; ci = y0;
            }

            // Interior detection for standard Mandelbrot
            if (isMandelbrot && (inMainCardioid(cr, ci) || inPeriod2Bulb(cr, ci))) {
                const idx = (ty * tileW + tx) * 4;
                buf[idx] = 0; buf[idx + 1] = 0; buf[idx + 2] = 0; buf[idx + 3] = 255;
                continue;
            }

            let n = 0;
            let prevZr = 0, prevZi = 0;

            for (; n < maxIter; n++) {
                if (zr * zr + zi * zi > escR2) break;

                let newR, newI;
                if (isPhoenix) {
                    const result = formula(zr, zi, cr, ci, d, p, prevZr, prevZi);
                    prevZr = zr; prevZi = zi;
                    newR = result[0]; newI = result[1];
                } else if (formulaName === 'multibrot') {
                    const result = formula(zr, zi, cr, ci, d);
                    newR = result[0]; newI = result[1];
                } else {
                    const result = formula(zr, zi, cr, ci);
                    newR = result[0]; newI = result[1];
                }
                zr = newR; zi = newI;
            }

            const idx = (ty * tileW + tx) * 4;
            if (n >= maxIter) {
                buf[idx] = 0; buf[idx + 1] = 0; buf[idx + 2] = 0; buf[idx + 3] = 255;
            } else {
                const absZ = Math.sqrt(zr * zr + zi * zi);
                const smooth_n = n + 1 - Math.log(Math.log(absZ)) / log2;
                const t = (smooth_n / maxIter * 4) % 1;
                const [r, g, b] = palette(t, paletteShift);
                buf[idx] = r; buf[idx + 1] = g; buf[idx + 2] = b; buf[idx + 3] = 255;
            }
        }
    }

    // Transfer buffer back to main thread
    self.postMessage({
        tileId, tileX, tileY, tileW, tileH, buf
    }, [buf.buffer]);
};
